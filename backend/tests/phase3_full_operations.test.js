const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const mongoose = require('mongoose');

process.env.NODE_ENV = 'test';
process.env.SECRET_KEY = process.env.SECRET_KEY || 'test-only-super-secure-jwt-secret-key-2026!';
process.env.SALARY_SHEET_PASSWORD = process.env.SALARY_SHEET_PASSWORD || 'TestSalaryGate#2026';

const Admin = require('../src/models/adminModel');
const Staff = require('../src/models/Staff');
const Client = require('../src/models/Client');
const cache = require('../src/utils/cache');
const { resetRateLimiters } = require('../src/middleware/rateLimiter');
const { signAuthToken } = require('../src/utils/jwtConfig');
const { executeAllowlistedTool } = require('../src/services/ai/aiToolRegistry');
const { createConfirmationStore, CONFIRMABLE_OPERATIONS } = require('../src/services/ai/aiConfirmationService');
const { createAiChatHandler, createConfirmOperationHandler, createCancelOperationHandler } = require('../src/controllers/aiController');
const { createAiRouter } = require('../src/routes/aiRoutes');
const { createAiEngine } = require('../src/services/ai/engine/aiEngine');

function makeChain(val) {
  return {
    select() { return this; },
    sort() { return this; },
    limit() { return this; },
    lean: async () => (typeof val === 'function' ? val() : val),
    then(r, e) { return Promise.resolve(typeof val === 'function' ? val() : val).then(r, e); },
  };
}

function sendJson(port, path, token, body) {
  const rawBody = JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path,
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(rawBody),
        },
      },
      (res) => {
        let out = '';
        res.on('data', (c) => { out += c; });
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, json: JSON.parse(out) });
          } catch {
            resolve({ status: res.statusCode, text: out });
          }
        });
      }
    );
    req.on('error', reject);
    req.write(rawBody);
    req.end();
  });
}

test('Phase 3 Full Operations: RBAC, Salary/Client Confirmation, Replay/Expiry, Cross-Admin, Revoked Permission & Concurrent Edit Guards', async () => {
  cache.clear();
  resetRateLimiters();

  const adminAId = new mongoose.Types.ObjectId();
  const adminBId = new mongoose.Types.ObjectId();
  const staffUserId = new mongoose.Types.ObjectId();
  const deveshId = new mongoose.Types.ObjectId();

  let adminAPermissions = ['staffDetail', 'salarySheet', 'clients', 'wallet'];
  const staffStore = [
    {
      _id: deveshId,
      employeeId: 'RW-1001',
      name: 'Devesh',
      email: 'devesh@rize.in',
      phone: '9999988888',
      department: 'Engineering',
      role: 'Developer',
      jobType: 'Permanent',
      monthlySalary: 45000,
      salaryStatus: 'Pending',
      salaryRevisions: [],
      advances: [],
      isRemoved: false,
      updatedAt: new Date('2026-12-15T10:00:00.000Z'),
      async save() {
        this.updatedAt = new Date();
        return this;
      },
    },
  ];
  const clientStore = [];

  const origAdminFindById = Admin.findById;
  const origStaffFindById = Staff.findById;
  const origStaffFind = Staff.find;
  const origStaffFindOne = Staff.findOne;
  const origStaffCount = Staff.countDocuments;
  const origClientFind = Client.find;
  const origClientFindOne = Client.findOne;
  const origClientSave = Client.prototype.save;

  Admin.findById = (id) => {
    const sid = String(id);
    if (sid === String(adminAId)) {
      return makeChain({ _id: adminAId, name: 'Admin A', email: 'a@rize.in', role: 'subadmin', permissions: adminAPermissions, isActive: true });
    }
    if (sid === String(adminBId)) {
      return makeChain({ _id: adminBId, name: 'Admin B', email: 'b@rize.in', role: 'subadmin', permissions: ['blogs'], isActive: true });
    }
    return makeChain(null);
  };

  Staff.findById = (id) => {
    if (String(id) === String(staffUserId)) {
      return makeChain({ _id: staffUserId, name: 'Staff User', employeeId: 'EMP-9', role: 'staff', isRemoved: false });
    }
    return makeChain(null);
  };
  Staff.find = () => makeChain(() => staffStore.filter((s) => !s.isRemoved));
  Staff.findOne = (q) => makeChain(() => {
    if (q?._id) return staffStore.find((s) => String(s._id) === String(q._id) && !s.isRemoved) || null;
    if (q?.email) return staffStore.find((s) => s.email === q.email) || null;
    if (q?.$or) return staffStore[0];
    return null;
  });
  Staff.countDocuments = async () => staffStore.length;

  Client.find = () => makeChain(() => clientStore);
  Client.findOne = (q) => makeChain(() => clientStore.find((c) => c.email === q?.email) || null);
  Client.prototype.save = async function () {
    const doc = { ...this.toObject(), _id: this._id || new mongoose.Types.ObjectId(), updatedAt: new Date() };
    clientStore.push(doc);
    return doc;
  };

  const tokenA = signAuthToken({ id: adminAId, role: 'admin' });
  const tokenB = signAuthToken({ id: adminBId, role: 'admin' });
  const tokenStaff = signAuthToken({ id: staffUserId, role: 'student' });

  const actorA = { userId: String(adminAId), role: 'admin', adminRole: 'subadmin', permissions: adminAPermissions };
  const actorB = { userId: String(adminBId), role: 'admin', adminRole: 'subadmin', permissions: ['blogs'] };

  // Scripted Gemini adapter for testing end-to-end tool calls via /api/ai/chat
  let scriptedTool = null;
  const mockAdapter = {
    name: 'gemini',
    async generateResponse({ message, onExecuteTool }) {
      if (scriptedTool) {
        const out = await onExecuteTool(scriptedTool.name, scriptedTool.args);
        scriptedTool = null;
        return {
          reply: 'Please confirm this operation.',
          toolsUsed: [{ name: 'propose', status: 'ok' }],
          pendingConfirmation: out.__pendingConfirmation || null,
        };
      }
      return { reply: `Echo: ${message}`, toolsUsed: [] };
    },
  };
  const engine = createAiEngine({ providers: { gemini: mockAdapter } });
  const router = createAiRouter({
    controller: {
      chat: createAiChatHandler({ engine }),
      confirmOperation: createConfirmOperationHandler(),
      cancelOperation: createCancelOperationHandler(),
    },
    rateLimitMax: 50,
    rateLimitWriteMax: 50,
  });

  const app = express();
  app.use(express.json());
  app.use('/api/ai', router);
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    // 1. Authorized read works; unauthorized read rejected (403)
    const empSearch = await executeAllowlistedTool('searchEmployees', { query: 'Devesh' }, actorA);
    assert.equal(empSearch.count, 1);
    assert.equal(empSearch.employees[0].monthlySalary, 45000);

    await assert.rejects(
      () => executeAllowlistedTool('searchEmployees', { query: 'Devesh' }, actorB),
      (err) => err.statusCode === 403
    );

    // Non-admin staff rejected at HTTP boundary (403)
    const rStaff = await sendJson(port, '/api/ai/chat', tokenStaff, { message: 'Hi' });
    assert.equal(rStaff.status, 403);

    // 2. Salary validation rejects <= 0
    await assert.rejects(
      () => executeAllowlistedTool('proposeUpdateEmployeeSalary', { search: 'Devesh', newSalary: -500 }, actorA),
      (err) => err.statusCode === 400
    );

    // 3. Propose salary update (45,000 -> 60,000) does NOT mutate DB before confirm
    scriptedTool = { name: 'proposeUpdateEmployeeSalary', args: { search: 'Devesh', newSalary: 60000 } };
    const rPreviewSal = await sendJson(port, '/api/ai/chat', tokenA, { message: 'Devesh ki salary 60,000 kar do' });
    assert.equal(rPreviewSal.status, 200);
    assert.equal(rPreviewSal.json.data.readOnly, false);
    const salConfId = rPreviewSal.json.data.pendingConfirmation.confirmationId;
    assert.equal(staffStore[0].monthlySalary, 45000); // Still 45,000!

    // Spoken "yes" / "haan" in chat NEVER executes pending write
    const rVoiceYes = await sendJson(port, '/api/ai/chat', tokenA, { message: 'haan kar do' });
    assert.equal(rVoiceYes.status, 200);
    assert.equal(staffStore[0].monthlySalary, 45000); // Still 45,000!

    // 4. Cross-admin misuse rejected (403)
    const rCrossAdmin = await sendJson(port, '/api/ai/operations/confirm', tokenB, { confirmationId: salConfId });
    assert.equal(rCrossAdmin.status, 403);
    assert.equal(staffStore[0].monthlySalary, 45000);

    // 5. Permission revoked between preview and execution -> rejected (403)
    adminAPermissions = ['clients']; // Revoke staffDetail & salarySheet!
    cache.clear();
    const rRevoked = await sendJson(port, '/api/ai/operations/confirm', tokenA, { confirmationId: salConfId });
    assert.equal(rRevoked.status, 403);
    assert.equal(staffStore[0].monthlySalary, 45000);

    // Restore permissions & test confirm succeeds
    adminAPermissions = ['staffDetail', 'salarySheet', 'clients', 'wallet'];
    cache.clear();
    const rConfirmSal = await sendJson(port, '/api/ai/operations/confirm', tokenA, { confirmationId: salConfId });
    assert.equal(rConfirmSal.status, 200);
    assert.equal(staffStore[0].monthlySalary, 60000);
    assert.equal(staffStore[0].salaryRevisions.length, 2);

    // 6. Replay of same token rejected (409)
    const rReplay = await sendJson(port, '/api/ai/operations/confirm', tokenA, { confirmationId: salConfId });
    assert.equal(rReplay.status, 409);

    // 7. Concurrent record modification between preview and confirm -> rejected (409)
    scriptedTool = { name: 'proposeUpdateEmployeeSalary', args: { search: 'Devesh', newSalary: 70000 } };
    const rPreviewConc = await sendJson(port, '/api/ai/chat', tokenA, { message: 'Update Devesh salary to 70000' });
    const concConfId = rPreviewConc.json.data.pendingConfirmation.confirmationId;
    // Simulate concurrent edit by another admin
    staffStore[0].updatedAt = new Date('2026-12-15T12:00:00.000Z');
    const rConcConfirm = await sendJson(port, '/api/ai/operations/confirm', tokenA, { confirmationId: concConfId });
    assert.equal(rConcConfirm.status, 409);
    assert.equal(staffStore[0].monthlySalary, 60000); // Unchanged!

    // 8. Create Client directly in Clients module + Cancel behavior
    scriptedTool = {
      name: 'proposeCreateClient',
      args: { name: 'Aman', email: 'aman@client.in', phone: '9876543210', department: 'SEO', totalAmount: 25000 },
    };
    const rPreviewClient = await sendJson(port, '/api/ai/chat', tokenA, { message: 'Aman ko client ke roop mein add karo' });
    const clientConfId = rPreviewClient.json.data.pendingConfirmation.confirmationId;
    const rConfirmClient = await sendJson(port, '/api/ai/operations/confirm', tokenA, { confirmationId: clientConfId });
    assert.equal(rConfirmClient.status, 201);
    assert.equal(clientStore.length, 1);
    assert.equal(clientStore[0].name, 'Aman');

    // Cancel discards pending operation
    scriptedTool = {
      name: 'proposeCreateTransaction',
      args: { type: 'other_expenses', name: 'Office Chai', amount: 500, mode: 'cash', method: 'cash' },
    };
    const rPreviewTx = await sendJson(port, '/api/ai/chat', tokenA, { message: 'Add expense 500' });
    const txConfId = rPreviewTx.json.data.pendingConfirmation.confirmationId;
    const rCancelTx = await sendJson(port, '/api/ai/operations/cancel', tokenA, { confirmationId: txConfId });
    assert.equal(rCancelTx.status, 200);
    const rAfterCancel = await sendJson(port, '/api/ai/operations/confirm', tokenA, { confirmationId: txConfId });
    assert.equal(rAfterCancel.status, 404);

    // 9. Expired token rejected (410)
    const shortStore = createConfirmationStore({ defaultTtlMs: 1000 });
    const expConf = shortStore.createPendingConfirmation({
      userId: 'u1',
      operation: CONFIRMABLE_OPERATIONS.EMP_UPDATE_SALARY,
      validatedPayload: {},
      preview: {},
      ttlMs: 1000,
    });
    const origDateNow = Date.now;
    Date.now = () => origDateNow() + 5000;
    try {
      assert.throws(
        () => shortStore.claimPendingConfirmation({ confirmationId: expConf.confirmationId, actorUserId: 'u1', actorRole: 'admin' }),
        (err) => err.statusCode === 410
      );
    } finally {
      Date.now = origDateNow;
    }
  } finally {
    server.close();
    Admin.findById = origAdminFindById;
    Staff.findById = origStaffFindById;
    Staff.find = origStaffFind;
    Staff.findOne = origStaffFindOne;
    Staff.countDocuments = origStaffCount;
    Client.find = origClientFind;
    Client.findOne = origClientFindOne;
    Client.prototype.save = origClientSave;
  }
});
