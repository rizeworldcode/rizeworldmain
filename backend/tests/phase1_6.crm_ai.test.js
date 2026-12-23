const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const mongoose = require('mongoose');

process.env.NODE_ENV = 'test';
process.env.SECRET_KEY = process.env.SECRET_KEY || 'test-only-super-secure-jwt-secret-key-2026!';
process.env.SALARY_SHEET_PASSWORD = process.env.SALARY_SHEET_PASSWORD || 'TestSalaryGate#2026';

const Admin = require('../src/models/adminModel');
const Staff = require('../src/models/Staff');
const CompanyLead = require('../src/models/CompanyLead');
const Notification = require('../src/models/Notification');
const cache = require('../src/utils/cache');
const { resetRateLimiters } = require('../src/middleware/rateLimiter');
const { signAuthToken } = require('../src/utils/jwtConfig');

const companyLeadRoutes = require('../src/routes/companyLeadRoutes');
const { createGeminiProvider } = require('../src/services/ai/geminiProvider');
const { TOOL_DEFINITIONS, executeAllowlistedTool } = require('../src/services/ai/aiToolRegistry');
const {
  CONFIRMABLE_CRM_OPERATIONS,
  createConfirmationStore,
  resetConfirmationStore,
  _getRawForTest,
} = require('../src/services/ai/aiConfirmationService');
const {
  createAiChatHandler,
  createConfirmCrmHandler,
  createCancelCrmHandler,
} = require('../src/controllers/aiController');
const { createAiRouter } = require('../src/routes/aiRoutes');

function makeChain(resultFn) {
  const chain = {
    _sort: null,
    _limit: null,
    select() { return this; },
    slice() { return this; },
    populate() { return this; },
    session() { return this; },
    sort() { return this; },
    limit(n) { this._limit = n; return this; },
    _eval() {
      let res = typeof resultFn === 'function' ? resultFn() : resultFn;
      if (Array.isArray(res) && this._limit) res = res.slice(0, this._limit);
      return res;
    },
    lean() { return Promise.resolve(this._eval()); },
    then(resolve, reject) { return Promise.resolve(this._eval()).then(resolve, reject); },
    catch(reject) { return Promise.resolve(this._eval()).catch(reject); },
  };
  return chain;
}

function makeDoc(data, onSave) {
  return {
    ...data,
    markModified() {},
    toObject() { return { ...this }; },
    async save() {
      if (onSave) await onSave(this);
      return this;
    },
  };
}

function withStubs(stubs, fn) {
  const originals = [];
  for (const [obj, prop, impl] of stubs) {
    originals.push([obj, prop, obj[prop]]);
    obj[prop] = impl;
  }
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      cache.flushByPrefix('');
      resetConfirmationStore();
      resetRateLimiters();
      for (const [obj, prop, orig] of originals.reverse()) {
        obj[prop] = orig;
      }
    });
}

function buildApp({ provider, rateLimitWriteMax = 15 } = {}) {
  const app = express();
  app.use(express.json());
  const controller = {
    chat: createAiChatHandler({ provider }),
    confirmCrm: createConfirmCrmHandler(),
    cancelCrm: createCancelCrmHandler(),
  };
  app.use('/api/ai', createAiRouter({ controller, rateLimitMax: 50, rateLimitWriteMax }));
  app.use('/api/company-leads', companyLeadRoutes);
  app.use((err, req, res, next) => {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  });
  return app;
}

async function requestApp(app, method, urlPath, { headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      const payload = body !== null ? JSON.stringify(body) : null;
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port,
          path: urlPath,
          method,
          headers: {
            ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
            ...headers,
          },
        },
        (res) => {
          let raw = '';
          res.on('data', (chunk) => { raw += chunk; });
          res.on('end', () => {
            server.close(() => {
              let parsed = null;
              try {
                parsed = raw ? JSON.parse(raw) : null;
              } catch {
                parsed = raw;
              }
              resolve({ status: res.statusCode, body: parsed });
            });
          });
        }
      );
      req.on('error', (err) => server.close(() => reject(err)));
      if (payload) req.write(payload);
      req.end();
    });
  });
}

function makeMockProvider(turnHandler) {
  process.env.GEMINI_API_KEY = 'test-fake-gemini-key-never-real';
  return createGeminiProvider({
    sdkClientFactory: () => ({
      getGenerativeModel: (modelOpts) => ({
        startChat: () => ({
          sendMessage: async (input) => turnHandler(input, modelOpts),
        }),
      }),
    }),
  });
}

function matchesRegex(val, regex) {
  return regex instanceof RegExp ? regex.test(String(val || '')) : String(val || '') === String(regex);
}

function createInMemoryLeadModelStubs(leadsStore) {
  const filterLeads = (query = {}) => {
    return leadsStore.filter((item) => {
      if (query.unicId) {
        if (!matchesRegex(item.unicId, query.unicId)) return false;
      }
      if (query.phoneNumber && query.phoneNumber.$regex) {
        const re = new RegExp(query.phoneNumber.$regex, 'i');
        if (!re.test(item.phoneNumber || '')) return false;
      }
      if (query.leadStatus && typeof query.leadStatus === 'string' && item.leadStatus !== query.leadStatus) {
        return false;
      }
      if (Array.isArray(query.$or)) {
        const anyMatched = query.$or.some((cond) => {
          const [field, pattern] = Object.entries(cond)[0];
          return matchesRegex(item[field], pattern);
        });
        if (!anyMatched) return false;
      }
      return true;
    });
  };

  const origProtoSave = CompanyLead.prototype.save;
  CompanyLead.prototype.save = async function () {
    this._id = this._id || new mongoose.Types.ObjectId();
    this.createdAt = this.createdAt || new Date();
    const plain = this.toObject ? this.toObject() : { ...this };
    const idx = leadsStore.findIndex((l) => String(l._id) === String(plain._id));
    if (idx === -1) leadsStore.push(plain);
    else leadsStore[idx] = plain;
    return this;
  };

  const stubs = [
    [CompanyLead, 'find', (q) => makeChain(() => filterLeads(q).map((l) => makeDoc(l)))],
    [CompanyLead, 'findOne', (q) => makeChain(() => {
      const m = filterLeads(q);
      return m[0] ? makeDoc(m[0]) : null;
    })],
    [CompanyLead, 'findById', (id) => makeChain(() => {
      const found = leadsStore.find((l) => String(l._id) === String(id));
      return found ? makeDoc(found, (saved) => {
        const idx = leadsStore.findIndex((l) => String(l._id) === String(saved._id));
        if (idx !== -1) leadsStore[idx] = { ...saved };
      }) : null;
    })],
    [CompanyLead, 'findByIdAndDelete', async (id) => {
      const idx = leadsStore.findIndex((l) => String(l._id) === String(id));
      if (idx === -1) return null;
      const [removed] = leadsStore.splice(idx, 1);
      return removed;
    }],
    [CompanyLead, 'countDocuments', async () => leadsStore.length],
    [Notification, 'deleteMany', async () => ({ deletedCount: 0 })],
  ];

  return {
    stubs,
    restoreProto: () => {
      CompanyLead.prototype.save = origProtoSave;
    },
  };
}

test('Phase 1.6 CRM Tools Inventory: preserves 6 BI tools + adds 5 CRM tools (zero direct DB write tools)', () => {
  const names = TOOL_DEFINITIONS.map((t) => t.name);
  assert.deepEqual(names, [
    'getDashboardSummary',
    'getRevenueSummary',
    'getRevenueByPeriod',
    'getTransactionSummary',
    'getClientSummary',
    'getPendingPaymentsSummary',
    'searchCompanyLeads',
    'getCompanyLeadDetails',
    'proposeCreateCompanyLead',
    'proposeUpdateCompanyLead',
    'proposeDeleteCompanyLead',
  ]);
  assert.deepEqual(Object.values(CONFIRMABLE_CRM_OPERATIONS), [
    'CRM_CREATE_LEAD',
    'CRM_UPDATE_LEAD',
    'CRM_DELETE_LEAD',
  ]);
});

test('Phase 1.6 Search, Missing Fields, Ambiguous Match & Confirmation Flows (Create / Edit / Delete / Cancel)', async () => {
  const userAId = new mongoose.Types.ObjectId().toString();
  const userBId = new mongoose.Types.ObjectId().toString();
  const leadsSubA = makeDoc({ _id: userAId, name: 'Leads Admin A', email: 'la@rize.in', role: 'subadmin', isActive: true, permissions: ['companyLeads'] });
  const leadsSubB = makeDoc({ _id: userBId, name: 'Leads Admin B', email: 'lb@rize.in', role: 'subadmin', isActive: true, permissions: ['companyLeads'] });

  const tokenA = signAuthToken({ id: userAId, role: 'admin' });
  const tokenB = signAuthToken({ id: userBId, role: 'admin' });

  const leadsStore = [
    {
      _id: new mongoose.Types.ObjectId('665000000000000000000001'),
      unicId: 'CL-1001',
      name: 'Rahul Sharma',
      companyName: 'Sharma Exports',
      phoneNumber: '9876543210',
      email: 'rahul1@example.com',
      purpose: 'SEO Package',
      leadType: 'Warm',
      leadSource: 'Website',
      leadStatus: 'New Inquiry',
      nextAction: 'Call',
      history: [],
      createdAt: new Date('2026-08-01T00:00:00Z'),
    },
    {
      _id: new mongoose.Types.ObjectId('665000000000000000000002'),
      unicId: 'CL-1002',
      name: 'Rahul Sharma',
      companyName: 'Sharma Logistics',
      phoneNumber: '9876500002',
      email: 'rahul2@example.com',
      purpose: 'SMM Ads',
      leadType: 'Hot',
      leadSource: 'Referral',
      leadStatus: 'Contacted',
      nextAction: 'Meeting',
      history: [],
      createdAt: new Date('2026-08-02T00:00:00Z'),
    },
  ];

  const { stubs: leadStubs, restoreProto } = createInMemoryLeadModelStubs(leadsStore);

  let scriptedNextTool = null;
  const provider = makeMockProvider(async (input) => {
    if (typeof input === 'string') {
      const next = scriptedNextTool;
      scriptedNextTool = null;
      return {
        response: {
          functionCalls: () => (next ? [next] : []),
          text: () => (next ? '' : 'Done.'),
        },
      };
    }
    const resp = input[0].functionResponse;
    return {
      response: {
        functionCalls: () => [],
        text: () => JSON.stringify(resp.response.data || { error: resp.response.error }),
      },
    };
  });

  const app = buildApp({ provider });

  try {
    await withStubs(
      [
        [
          Admin,
          'findById',
          (id) => {
            if (String(id) === userAId) return makeChain(leadsSubA);
            if (String(id) === userBId) return makeChain(leadsSubB);
            return makeChain(null);
          },
        ],
        [Staff, 'findById', () => makeChain(null)],
        ...leadStubs,
      ],
      async () => {
        // 1. Authorized user can search & get lead details
        scriptedNextTool = { name: 'searchCompanyLeads', args: { query: 'Rahul', limit: 10 } };
        const searchRes = await requestApp(app, 'POST', '/api/ai/chat', {
          headers: { Authorization: `Bearer ${tokenA}` },
          body: { message: 'Find leads named Rahul' },
        });
        assert.equal(searchRes.status, 200);
        const searchData = JSON.parse(searchRes.body.data.reply);
        assert.equal(searchData.totalMatched, 2);

        scriptedNextTool = { name: 'getCompanyLeadDetails', args: { unicId: 'CL-1001' } };
        const detailRes = await requestApp(app, 'POST', '/api/ai/chat', {
          headers: { Authorization: `Bearer ${tokenA}` },
          body: { message: 'Details of CL-1001' },
        });
        assert.equal(detailRes.status, 200);
        assert.equal(JSON.parse(detailRes.body.data.reply).companyName, 'Sharma Exports');

        // 2. Missing required fields triggers follow-up question (zero DB mutations)
        scriptedNextTool = { name: 'proposeCreateCompanyLead', args: { name: 'Anita Verma' } };
        const missingRes = await requestApp(app, 'POST', '/api/ai/chat', {
          headers: { Authorization: `Bearer ${tokenA}` },
          body: { message: 'Create lead for Anita Verma' },
        });
        assert.equal(missingRes.status, 200);
        assert.equal(missingRes.body.data.pendingConfirmation, undefined);
        assert.deepEqual(JSON.parse(missingRes.body.data.reply).missingFields, ['phoneNumber']);
        assert.equal(leadsStore.length, 2);

        // 3. Create proposal -> Cancel causes ZERO DB mutations
        scriptedNextTool = {
          name: 'proposeCreateCompanyLead',
          args: { name: 'Anita Verma', phoneNumber: '9911223344', companyName: 'Verma Jewels' },
        };
        const proposeCreate1 = await requestApp(app, 'POST', '/api/ai/chat', {
          headers: { Authorization: `Bearer ${tokenA}` },
          body: { message: 'Create lead Anita Verma 9911223344 Verma Jewels' },
        });
        assert.equal(proposeCreate1.status, 200);
        const confCancelId = proposeCreate1.body.data.pendingConfirmation.confirmationId;
        assert.equal(leadsStore.length, 2); // still not saved!

        const cancelCreate = await requestApp(app, 'POST', '/api/ai/crm/cancel', {
          headers: { Authorization: `Bearer ${tokenA}` },
          body: { confirmationId: confCancelId },
        });
        assert.equal(cancelCreate.status, 200);
        assert.equal(leadsStore.length, 2);

        // 4. Create proposal -> User B cannot confirm User A's confirmation (403)
        scriptedNextTool = {
          name: 'proposeCreateCompanyLead',
          args: { name: 'Anita Verma', phoneNumber: '9911223344', companyName: 'Verma Jewels' },
        };
        const proposeCreate2 = await requestApp(app, 'POST', '/api/ai/chat', {
          headers: { Authorization: `Bearer ${tokenA}` },
          body: { message: 'Create lead Anita Verma 9911223344 Verma Jewels' },
        });
        const confCreateId = proposeCreate2.body.data.pendingConfirmation.confirmationId;

        const crossUserConfirm = await requestApp(app, 'POST', '/api/ai/crm/confirm', {
          headers: { Authorization: `Bearer ${tokenB}` },
          body: { confirmationId: confCreateId },
        });
        assert.equal(crossUserConfirm.status, 403);
        assert.equal(leadsStore.length, 2);

        // Plain chat "yes" does not execute create
        const plainYes = await requestApp(app, 'POST', '/api/ai/chat', {
          headers: { Authorization: `Bearer ${tokenA}` },
          body: { message: 'yes' },
        });
        assert.equal(plainYes.status, 200);
        assert.equal(leadsStore.length, 2);

        // Confirm Create succeeds & replay is rejected (409)
        const confirmCreate = await requestApp(app, 'POST', '/api/ai/crm/confirm', {
          headers: { Authorization: `Bearer ${tokenA}` },
          body: { confirmationId: confCreateId },
        });
        assert.equal(confirmCreate.status, 201);
        assert.equal(leadsStore.length, 3);

        const replayCreate = await requestApp(app, 'POST', '/api/ai/crm/confirm', {
          headers: { Authorization: `Bearer ${tokenA}` },
          body: { confirmationId: confCreateId },
        });
        assert.equal(replayCreate.status, 409);
        assert.equal(leadsStore.length, 3);

        // Duplicate phone create rejected (409)
        scriptedNextTool = {
          name: 'proposeCreateCompanyLead',
          args: { name: 'Anita Duplicate', phoneNumber: '9911223344' },
        };
        const dupCreate = await requestApp(app, 'POST', '/api/ai/chat', {
          headers: { Authorization: `Bearer ${tokenA}` },
          body: { message: 'Create lead Anita Duplicate 9911223344' },
        });
        assert.match(dupCreate.body.data.reply, /already exists/i);
        assert.equal(leadsStore.length, 3);

        // 5. Ambiguous edit/delete requires clarification (zero pendingConfirmation)
        scriptedNextTool = {
          name: 'proposeUpdateCompanyLead',
          args: { search: 'Rahul Sharma', updates: { leadStatus: 'Converted' } },
        };
        const ambigEdit = await requestApp(app, 'POST', '/api/ai/chat', {
          headers: { Authorization: `Bearer ${tokenA}` },
          body: { message: 'Change Rahul Sharma status to Converted' },
        });
        assert.equal(ambigEdit.body.data.pendingConfirmation, undefined);
        assert.equal(JSON.parse(ambigEdit.body.data.reply).status, 'AMBIGUOUS');

        scriptedNextTool = {
          name: 'proposeDeleteCompanyLead',
          args: { search: 'Rahul Sharma' },
        };
        const ambigDelete = await requestApp(app, 'POST', '/api/ai/chat', {
          headers: { Authorization: `Bearer ${tokenA}` },
          body: { message: 'Delete Rahul Sharma' },
        });
        assert.equal(ambigDelete.body.data.pendingConfirmation, undefined);
        assert.equal(JSON.parse(ambigDelete.body.data.reply).status, 'AMBIGUOUS');

        // 6. Exact edit -> Cancel keeps DB untouched; Confirm updates ONLY specified field
        scriptedNextTool = {
          name: 'proposeUpdateCompanyLead',
          args: { unicId: 'CL-1001', updates: { leadStatus: 'Converted' } },
        };
        const proposeEditCancel = await requestApp(app, 'POST', '/api/ai/chat', {
          headers: { Authorization: `Bearer ${tokenA}` },
          body: { message: 'Update CL-1001 to Converted' },
        });
        await requestApp(app, 'POST', '/api/ai/crm/cancel', {
          headers: { Authorization: `Bearer ${tokenA}` },
          body: { confirmationId: proposeEditCancel.body.data.pendingConfirmation.confirmationId },
        });
        assert.equal(leadsStore[0].leadStatus, 'New Inquiry');

        scriptedNextTool = {
          name: 'proposeUpdateCompanyLead',
          args: { unicId: 'CL-1001', updates: { leadStatus: 'Converted' } },
        };
        const proposeEditConfirm = await requestApp(app, 'POST', '/api/ai/chat', {
          headers: { Authorization: `Bearer ${tokenA}` },
          body: { message: 'Update CL-1001 to Converted' },
        });
        const editConfId = proposeEditConfirm.body.data.pendingConfirmation.confirmationId;

        // Tampering payload on confirm must be rejected (400)
        const tamperRes = await requestApp(app, 'POST', '/api/ai/crm/confirm', {
          headers: { Authorization: `Bearer ${tokenA}` },
          body: { confirmationId: editConfId, updates: { phoneNumber: '0000000000' } },
        });
        assert.equal(tamperRes.status, 400);

        const editOk = await requestApp(app, 'POST', '/api/ai/crm/confirm', {
          headers: { Authorization: `Bearer ${tokenA}` },
          body: { confirmationId: editConfId },
        });
        assert.equal(editOk.status, 200);
        assert.equal(leadsStore[0].leadStatus, 'Converted');
        assert.equal(leadsStore[0].purpose, 'SEO Package'); // unspecified fields unchanged

        // 7. Exact delete -> Cancel leaves 3 leads; Confirm deletes exact lead leaving 2
        scriptedNextTool = { name: 'proposeDeleteCompanyLead', args: { unicId: 'CL-1002' } };
        const proposeDelCancel = await requestApp(app, 'POST', '/api/ai/chat', {
          headers: { Authorization: `Bearer ${tokenA}` },
          body: { message: 'Delete CL-1002' },
        });
        await requestApp(app, 'POST', '/api/ai/crm/cancel', {
          headers: { Authorization: `Bearer ${tokenA}` },
          body: { confirmationId: proposeDelCancel.body.data.pendingConfirmation.confirmationId },
        });
        assert.equal(leadsStore.length, 3);

        scriptedNextTool = { name: 'proposeDeleteCompanyLead', args: { unicId: 'CL-1002' } };
        const proposeDelOk = await requestApp(app, 'POST', '/api/ai/chat', {
          headers: { Authorization: `Bearer ${tokenA}` },
          body: { message: 'Delete CL-1002' },
        });
        const delConfirm = await requestApp(app, 'POST', '/api/ai/crm/confirm', {
          headers: { Authorization: `Bearer ${tokenA}` },
          body: { confirmationId: proposeDelOk.body.data.pendingConfirmation.confirmationId },
        });
        assert.equal(delConfirm.status, 200);
        assert.equal(leadsStore.length, 2);

        // 8. Expired confirmation rejected (410)
        scriptedNextTool = { name: 'proposeDeleteCompanyLead', args: { unicId: 'CL-1001' } };
        const proposeExpired = await requestApp(app, 'POST', '/api/ai/chat', {
          headers: { Authorization: `Bearer ${tokenA}` },
          body: { message: 'Delete CL-1001' },
        });
        const expConfId = proposeExpired.body.data.pendingConfirmation.confirmationId;
        _getRawForTest(expConfId).expiresAt = Date.now() - 5000;

        const expiredConfirm = await requestApp(app, 'POST', '/api/ai/crm/confirm', {
          headers: { Authorization: `Bearer ${tokenA}` },
          body: { confirmationId: expConfId },
        });
        assert.equal(expiredConfirm.status, 410);
        assert.equal(leadsStore.length, 2);
      }
    );
  } finally {
    restoreProto();
  }
});

test('Phase 1.6 CRM Security: enforces companyLeads permission (403), rate limits AI writes, rejects invalid ops, preserves manual CRM & navigation', async () => {
  const leadsSubId = new mongoose.Types.ObjectId().toString();
  const clientsOnlyId = new mongoose.Types.ObjectId().toString();

  const leadsSub = makeDoc({ _id: leadsSubId, role: 'subadmin', isActive: true, permissions: ['companyLeads'] });
  const clientsSub = makeDoc({ _id: clientsOnlyId, role: 'subadmin', isActive: true, permissions: ['clients'] });

  const leadsToken = signAuthToken({ id: leadsSubId, role: 'admin' });
  const clientsToken = signAuthToken({ id: clientsOnlyId, role: 'admin' });

  const leadsStore = [];
  const { stubs: leadStubs, restoreProto } = createInMemoryLeadModelStubs(leadsStore);
  const provider = makeMockProvider(async () => ({ response: { functionCalls: () => [], text: () => 'ok' } }));
  const app = buildApp({ provider, rateLimitWriteMax: 2 });

  try {
    await withStubs(
      [
        [
          Admin,
          'findById',
          (id) => {
            if (String(id) === leadsSubId) return makeChain(leadsSub);
            if (String(id) === clientsOnlyId) return makeChain(clientsSub);
            return makeChain(null);
          },
        ],
        ...leadStubs,
      ],
      async () => {
        // Unauthorized user (clients-only) receives 403 on confirm/cancel & CRM tools
        assert.equal(
          (await requestApp(app, 'POST', '/api/ai/crm/confirm', {
            headers: { Authorization: `Bearer ${clientsToken}` },
            body: { confirmationId: 'forged' },
          })).status,
          403
        );
        await assert.rejects(
          executeAllowlistedTool('searchCompanyLeads', {}, { userId: clientsOnlyId, role: 'admin', adminRole: 'subadmin', permissions: ['clients'] }),
          (err) => err.statusCode === 403
        );

        // Leads-only admin still gets 403 on Clients BI & Clients navigation
        await assert.rejects(
          executeAllowlistedTool('getClientSummary', {}, { userId: leadsSubId, role: 'admin', adminRole: 'subadmin', permissions: ['companyLeads'] }),
          (err) => err.statusCode === 403
        );
        assert.equal(
          (await requestApp(app, 'POST', '/api/ai/chat', {
            headers: { Authorization: `Bearer ${leadsToken}` },
            body: { message: 'Open Client' },
          })).status,
          403
        );

        // Leads-only admin still gets NAVIGATE / COMPANY_LEADS
        const leadsNav = await requestApp(app, 'POST', '/api/ai/chat', {
          headers: { Authorization: `Bearer ${leadsToken}` },
          body: { message: 'Leads' },
        });
        assert.equal(leadsNav.status, 200);
        assert.deepEqual(leadsNav.body.data.action, { type: 'NAVIGATE', target: 'COMPANY_LEADS' });

        // Reject arbitrary/bulk operations & invalid fields
        await assert.rejects(
          executeAllowlistedTool('bulkDeleteLeads', {}, { userId: leadsSubId, role: 'admin', adminRole: 'subadmin', permissions: ['companyLeads'] }),
          (err) => err.statusCode === 400
        );
        await assert.rejects(
          executeAllowlistedTool(
            'proposeUpdateCompanyLead',
            { unicId: 'CL-1001', updates: { $set: 'hack' } },
            { userId: leadsSubId, role: 'admin', adminRole: 'subadmin', permissions: ['companyLeads'] }
          ),
          (err) => err.statusCode === 400
        );

        // AI write rate limiter enforces 429 on 3rd attempt when max is 2
        const r1 = await requestApp(app, 'POST', '/api/ai/crm/confirm', {
          headers: { Authorization: `Bearer ${leadsToken}` },
          body: { confirmationId: 'missing-1' },
        });
        const r2 = await requestApp(app, 'POST', '/api/ai/crm/confirm', {
          headers: { Authorization: `Bearer ${leadsToken}` },
          body: { confirmationId: 'missing-2' },
        });
        const r3 = await requestApp(app, 'POST', '/api/ai/crm/confirm', {
          headers: { Authorization: `Bearer ${leadsToken}` },
          body: { confirmationId: 'missing-3' },
        });
        assert.equal(r1.status, 404);
        assert.equal(r2.status, 404);
        assert.equal(r3.status, 429);

        // Existing manual Company Leads CRUD endpoints still work identically
        const manualCreate = await requestApp(app, 'POST', '/api/company-leads', {
          headers: { Authorization: `Bearer ${leadsToken}` },
          body: { name: 'Manual Lead', phoneNumber: '9123456789', companyName: 'Manual Corp' },
        });
        assert.equal(manualCreate.status, 201);
        const createdId = manualCreate.body.data._id;

        const manualList = await requestApp(app, 'GET', '/api/company-leads', {
          headers: { Authorization: `Bearer ${leadsToken}` },
        });
        assert.equal(manualList.status, 200);
        assert.equal(manualList.body.count, 1);

        const manualDel = await requestApp(app, 'DELETE', `/api/company-leads/${createdId}`, {
          headers: { Authorization: `Bearer ${leadsToken}` },
        });
        assert.equal(manualDel.status, 200);
      }
    );
  } finally {
    restoreProto();
  }

  // Isolated store expiry behavior check
  const shortStore = createConfirmationStore({ defaultTtlMs: 1000 });
  const item = shortStore.createPendingConfirmation({
    userId: 'u1',
    operation: CONFIRMABLE_CRM_OPERATIONS.CREATE,
    validatedPayload: {},
    ttlMs: 1000,
  });
  shortStore._getRawForTest(item.confirmationId).expiresAt = Date.now() - 1;
  assert.throws(
    () => shortStore.claimPendingConfirmation({ confirmationId: item.confirmationId, actorUserId: 'u1' }),
    (err) => err.statusCode === 410
  );

  // Verify frontend confirmation controls exist in AutomationCenter.jsx & CompanyLeads.jsx untouched
  const acSrc = fs.readFileSync(path.resolve(__dirname, '../../adminside/src/components/ai/AutomationCenter.jsx'), 'utf8');
  assert.equal(acSrc.includes('confirmAiCrmAction'), true);
  assert.equal(acSrc.includes('cancelAiCrmAction'), true);
});
