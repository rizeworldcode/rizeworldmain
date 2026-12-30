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
const OldClient = require('../src/models/OldClient');
const Transaction = require('../src/models/Transaction');
const cache = require('../src/utils/cache');
const { resetRateLimiters } = require('../src/middleware/rateLimiter');
const { signAuthToken } = require('../src/utils/jwtConfig');

const {
  createGeminiProvider,
  SYSTEM_INSTRUCTION,
} = require('../src/services/ai/geminiProvider');
const {
  TOOL_DEFINITIONS,
  getAllowedFunctionDeclarations,
  executeAllowlistedTool,
} = require('../src/services/ai/aiToolRegistry');
const { createAiChatHandler } = require('../src/controllers/aiController');
const { createAiRouter } = require('../src/routes/aiRoutes');

function mockQuery(result) {
  return {
    _res: result,
    select() { return this; },
    slice() { return this; },
    sort() { return this; },
    populate() { return this; },
    session() { return this; },
    lean() { return Promise.resolve(this._res); },
    then(resolve, reject) { return Promise.resolve(this._res).then(resolve, reject); },
    catch(reject) { return Promise.resolve(this._res).catch(reject); },
  };
}

function makeDoc(data) {
  return {
    ...data,
    markModified() {},
    toObject() { return { ...this }; },
    async save() { return this; },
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
      resetRateLimiters();
      for (const [obj, prop, orig] of originals.reverse()) {
        obj[prop] = orig;
      }
    });
}

function buildTestApp({ provider, rateLimitMax = 20 } = {}) {
  const app = express();
  app.use(express.json());
  const controller = { chat: createAiChatHandler({ provider }) };
  app.use('/api/ai', createAiRouter({ controller, rateLimitMax }));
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

function makeMockProvider(scriptedTurnsFn) {
  process.env.GEMINI_API_KEY = 'test-fake-gemini-key-never-real';
  return createGeminiProvider({
    sdkClientFactory: () => ({
      getGenerativeModel: (modelOpts) => ({
        startChat: ({ history }) => ({
          sendMessage: async (input) => scriptedTurnsFn(input, modelOpts, history),
        }),
      }),
    }),
  });
}

test('Phase 1.3 Auth & RBAC: rejects unauthenticated (401), staff role (403), and sub-admin without BI permission (403)', async () => {
  const staffId = new mongoose.Types.ObjectId().toString();
  const limitedSubId = new mongoose.Types.ObjectId().toString();

  const staffUser = makeDoc({ _id: staffId, name: 'Emp', role: 'Digital Marketer', isRemoved: false });
  const limitedSub = makeDoc({
    _id: limitedSubId,
    email: 'limited@rize.in',
    role: 'subadmin',
    isActive: true,
    permissions: ['hiring'], // no ai, dashboard, wallet, or clients
  });

  const staffToken = signAuthToken({ id: staffId, role: 'staff' });
  const limitedToken = signAuthToken({ id: limitedSubId, role: 'admin' });

  const provider = makeMockProvider(async () => ({
    response: { functionCalls: () => [], text: () => 'ok' },
  }));
  const app = buildTestApp({ provider });

  await withStubs(
    [
      [Staff, 'findById', (id) => mockQuery(String(id) === staffId ? staffUser : null)],
      [Admin, 'findById', (id) => mockQuery(String(id) === limitedSubId ? limitedSub : null)],
    ],
    async () => {
      const noAuth = await requestApp(app, 'POST', '/api/ai/chat', {
        body: { message: 'Show revenue' },
      });
      assert.equal(noAuth.status, 401);

      const staffRes = await requestApp(app, 'POST', '/api/ai/chat', {
        headers: { Authorization: `Bearer ${staffToken}` },
        body: { message: 'Show revenue' },
      });
      assert.equal(staffRes.status, 403);

      const subRes = await requestApp(app, 'POST', '/api/ai/chat', {
        headers: { Authorization: `Bearer ${limitedToken}` },
        body: { message: 'Show revenue' },
      });
      assert.equal(subRes.status, 403);
    }
  );
});

test('Phase 1.3 Valid AI Flow: executes approved read-only tools for Hinglish query using mocked Gemini provider', async () => {
  const adminId = new mongoose.Types.ObjectId().toString();
  const clientId = new mongoose.Types.ObjectId();
  const superAdmin = makeDoc({ _id: adminId, email: 'owner@rize.in', role: 'superadmin', isActive: true, permissions: [] });
  const adminToken = signAuthToken({ id: adminId, role: 'admin' });

  const clientDoc = makeDoc({
    _id: clientId,
    name: 'Sunrise Exports',
    email: 'secret-client@example.com',
    phone: '+91 9876543210',
    package: 'SEO Pro',
    department: 'SEO',
    status: 'Present',
    totalPrice: 50000,
    paidAmount: 30000,
    pendingAmount: 20000,
    payments: [{ _id: new mongoose.Types.ObjectId(), amount: 30000, mode: 'Online', utr: 'UTRSECRET123456', date: new Date('2026-08-10') }],
    history: [],
  });

  const txDocs = [
    makeDoc({
      _id: new mongoose.Types.ObjectId(),
      type: 'salary',
      name: 'Staff Salary',
      amount: 10000,
      date: new Date('2026-08-12'),
      mode: 'online',
      utrNumber: 'UTRSALARY999999',
      description: 'August salary',
    }),
  ];

  let turn = 0;
  let capturedToolOutput = null;
  const provider = makeMockProvider(async (input) => {
    turn += 1;
    if (turn === 1) {
      assert.equal(typeof input, 'string');
      return {
        response: {
          functionCalls: () => [
            { name: 'getRevenueSummary', args: {} },
            { name: 'getPendingPaymentsSummary', args: { limit: 5 } },
          ],
          text: () => '',
        },
      };
    }
    capturedToolOutput = input;
    const revData = input.find((f) => f.functionResponse.name === 'getRevenueSummary').functionResponse.response.data;
    const pendingData = input.find((f) => f.functionResponse.name === 'getPendingPaymentsSummary').functionResponse.response.data;
    return {
      response: {
        functionCalls: () => [],
        text: () => `Abhi total income ₹${revData.totalIncome} aur net revenue ₹${revData.totalRevenue} hai. Total pending dues ₹${pendingData.totalPendingAmount} hai.`,
      },
    };
  });

  const app = buildTestApp({ provider });

  await withStubs(
    [
      [Admin, 'findById', (id) => mockQuery(String(id) === adminId ? superAdmin : null)],
      [Client, 'find', () => mockQuery([clientDoc])],
      [OldClient, 'find', () => mockQuery([])],
      [Transaction, 'find', () => mockQuery(txDocs)],
    ],
    async () => {
      const res = await requestApp(app, 'POST', '/api/ai/chat', {
        headers: { Authorization: `Bearer ${adminToken}` },
        body: {
          message: 'Aaj ka revenue aur pending payments batao',
          history: [{ role: 'user', text: 'Namaste' }, { role: 'model', text: 'Namaste! Kaise madad kar sakta hoon?' }],
        },
      });

      assert.equal(res.status, 200);
      assert.equal(res.body.success, true);
      assert.equal(res.body.data.readOnly, true);
      assert.match(res.body.data.reply, /30000/);
      assert.match(res.body.data.reply, /20000/);
      assert.equal(res.body.data.toolsUsed.length, 2);

      // Verify sensitive fields (email, phone, utr) are stripped from tool outputs
      const serialized = JSON.stringify(capturedToolOutput);
      assert.equal(serialized.includes('secret-client@example.com'), false);
      assert.equal(serialized.includes('9876543210'), false);
      assert.equal(serialized.includes('UTRSECRET123456'), false);
      assert.equal(serialized.includes('UTRSALARY999999'), false);
    }
  );
});

test('Phase 1.3 Error Safety: missing API key, upstream errors, rate limits, and timeouts return safe messages without leaking secrets', async () => {
  const adminId = new mongoose.Types.ObjectId().toString();
  const superAdmin = makeDoc({ _id: adminId, email: 'owner@rize.in', role: 'superadmin', isActive: true, permissions: [] });
  const adminToken = signAuthToken({ id: adminId, role: 'admin' });
  const prevKey = process.env.GEMINI_API_KEY;

  await withStubs(
    [[Admin, 'findById', (id) => mockQuery(String(id) === adminId ? superAdmin : null)]],
    async () => {
      // 1. Missing GEMINI_API_KEY
      delete process.env.GEMINI_API_KEY;
      const appMissingKey = buildTestApp({ provider: createGeminiProvider() });
      const res503 = await requestApp(appMissingKey, 'POST', '/api/ai/chat', {
        headers: { Authorization: `Bearer ${adminToken}` },
        body: { message: 'Total revenue?' },
      });
      assert.equal(res503.status, 503);
      assert.equal(JSON.stringify(res503.body).includes('GEMINI_API_KEY'), false);

      // 2. Upstream 429 error mapped safely without internal raw error string
      const provider429 = makeMockProvider(async () => {
        const err = new Error('Quota exceeded for key AIzaSySecretKeyLeakCheck');
        err.status = 429;
        throw err;
      });
      const app429 = buildTestApp({ provider: provider429 });
      const res429 = await requestApp(app429, 'POST', '/api/ai/chat', {
        headers: { Authorization: `Bearer ${adminToken}` },
        body: { message: 'Total revenue?' },
      });
      assert.equal(res429.status, 429);
      assert.equal(JSON.stringify(res429.body).includes('AIzaSy'), false);

      // 3. Upstream internal 500 error mapped safely to 502 without leaking stack/key
      const provider502 = makeMockProvider(async () => {
        throw new Error('Internal upstream crash: process.env.SECRET_KEY exposed');
      });
      const app502 = buildTestApp({ provider: provider502 });
      const res502 = await requestApp(app502, 'POST', '/api/ai/chat', {
        headers: { Authorization: `Bearer ${adminToken}` },
        body: { message: 'Total revenue?' },
      });
      assert.equal(res502.status, 502);
      assert.equal(JSON.stringify(res502.body).includes('SECRET_KEY'), false);

      // 4. Upstream 404 (deprecated/unavailable model) mapped safely to 503
      const provider404 = makeMockProvider(async () => {
        const err = new Error('[404 Not Found] models/gemini-2.5-flash is no longer available');
        err.status = 404;
        throw err;
      });
      const app404 = buildTestApp({ provider: provider404 });
      const res404 = await requestApp(app404, 'POST', '/api/ai/chat', {
        headers: { Authorization: `Bearer ${adminToken}` },
        body: { message: 'Total revenue?' },
      });
      assert.equal(res404.status, 503);
      assert.equal(res404.body.message, 'Configured AI model is unavailable. Please verify GEMINI_MODEL on the server.');
    }
  );

  if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
  else delete process.env.GEMINI_API_KEY;
});

test('Phase 1.3 Input Validation: rejects empty, invalid, unknown-key, non-array history, and oversized (>2000) payloads', async () => {
  const adminId = new mongoose.Types.ObjectId().toString();
  const superAdmin = makeDoc({ _id: adminId, email: 'owner@rize.in', role: 'superadmin', isActive: true, permissions: [] });
  const adminToken = signAuthToken({ id: adminId, role: 'admin' });
  const app = buildTestApp({
    provider: makeMockProvider(async () => ({ response: { functionCalls: () => [], text: () => 'ok' } })),
  });

  await withStubs(
    [[Admin, 'findById', (id) => mockQuery(String(id) === adminId ? superAdmin : null)]],
    async () => {
      const emptyRes = await requestApp(app, 'POST', '/api/ai/chat', {
        headers: { Authorization: `Bearer ${adminToken}` },
        body: { message: '   ' },
      });
      assert.equal(emptyRes.status, 400);

      const badTypeRes = await requestApp(app, 'POST', '/api/ai/chat', {
        headers: { Authorization: `Bearer ${adminToken}` },
        body: { message: 12345 },
      });
      assert.equal(badTypeRes.status, 400);

      const unknownFieldRes = await requestApp(app, 'POST', '/api/ai/chat', {
        headers: { Authorization: `Bearer ${adminToken}` },
        body: { message: 'Hello', collection: 'admins', query: {} },
      });
      assert.equal(unknownFieldRes.status, 400);

      const badHistoryRes = await requestApp(app, 'POST', '/api/ai/chat', {
        headers: { Authorization: `Bearer ${adminToken}` },
        body: { message: 'Hello', history: 'not-an-array' },
      });
      assert.equal(badHistoryRes.status, 400);

      const oversizedRes = await requestApp(app, 'POST', '/api/ai/chat', {
        headers: { Authorization: `Bearer ${adminToken}` },
        body: { message: 'a'.repeat(2005) },
      });
      assert.equal(oversizedRes.status, 400);
    }
  );
});

test('Phase 1.3 Tool Allowlist & Read-Only Guard: rejects unknown tools, write operations, invalid args, arbitrary collections, and cross-module access', async () => {
  const clientsOnlyActor = {
    userId: 'sub1',
    role: 'admin',
    adminRole: 'subadmin',
    permissions: ['clients'],
  };
  const superAdminActor = {
    userId: 'sup1',
    role: 'admin',
    adminRole: 'superadmin',
    permissions: ['all'],
  };

  // Verify all 6 Phase 1.3 BI tools + 5 Phase 1.6 CRM tools (zero direct write tools) exist
  const toolNames = TOOL_DEFINITIONS.map((t) => t.name);
  assert.deepEqual(toolNames, [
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

  // Sub-admin with only 'clients' gets ONLY client/pending tools declared
  const allowedForSub = getAllowedFunctionDeclarations(clientsOnlyActor).map((d) => d.name);
  assert.deepEqual(allowedForSub, ['getClientSummary', 'getPendingPaymentsSummary']);

  // Reject cross-module tool execution even if Gemini/caller forces it
  await assert.rejects(
    executeAllowlistedTool('getTransactionSummary', {}, clientsOnlyActor),
    (err) => err.statusCode === 403 && err.code === 'TOOL_FORBIDDEN'
  );
  await assert.rejects(
    executeAllowlistedTool('getDashboardSummary', {}, clientsOnlyActor),
    (err) => err.statusCode === 403 && err.code === 'TOOL_FORBIDDEN'
  );

  // Reject unknown / write / arbitrary collection tools
  for (const dangerousName of [
    'createPayment',
    'updatePayment',
    'deleteTransaction',
    'editClient',
    'deleteClient',
    'clearSalary',
    'revertSalary',
    'approveLeave',
    'deleteAdminUser',
    'queryMongoCollection',
    'readAdminUsers',
    'getSalarySheet',
  ]) {
    await assert.rejects(
      executeAllowlistedTool(dangerousName, {}, superAdminActor),
      (err) => err.statusCode === 400 && err.code === 'UNKNOWN_TOOL'
    );
  }

  // Reject invalid tool arguments
  await assert.rejects(
    executeAllowlistedTool('getRevenueSummary', { extraField: 'drop' }, superAdminActor),
    (err) => err.code === 'INVALID_TOOL_ARGS'
  );
  await assert.rejects(
    executeAllowlistedTool('getRevenueByPeriod', { period: 'decade' }, superAdminActor),
    (err) => err.code === 'INVALID_TOOL_ARGS'
  );
  await assert.rejects(
    executeAllowlistedTool('getTransactionSummary', { limit: 100 }, superAdminActor),
    (err) => err.code === 'INVALID_TOOL_ARGS'
  );
  await assert.rejects(
    executeAllowlistedTool(
      'getTransactionSummary',
      { startDate: '2025-01-01', endDate: '2027-01-01' },
      superAdminActor
    ),
    (err) => err.code === 'INVALID_TOOL_ARGS'
  );
  await assert.rejects(
    executeAllowlistedTool('getClientSummary', { search: '{"$ne":""}' }, superAdminActor),
    (err) => err.code === 'INVALID_TOOL_ARGS'
  );

  // Verify mocked Gemini trying to call deleteClient/write tool gets rejected safely inside loop with 0 DB mutations
  let saveCalled = false;
  let deleteCalled = false;
  const clientDoc = makeDoc({ _id: new mongoose.Types.ObjectId(), name: 'Safe Co', totalPrice: 1000, paidAmount: 500, pendingAmount: 500, payments: [], history: [] });

  let loopTurn = 0;
  const provider = makeMockProvider(async (input) => {
    loopTurn += 1;
    if (loopTurn === 1) {
      return {
        response: {
          functionCalls: () => [{ name: 'deleteClient', args: { id: '123' } }],
          text: () => '',
        },
      };
    }
    assert.equal(input[0].functionResponse.response.ok, false);
    return {
      response: {
        functionCalls: () => [],
        text: () => 'Read-only policy prevents deleting records.',
      },
    };
  });

  const adminId = new mongoose.Types.ObjectId().toString();
  const superAdmin = makeDoc({ _id: adminId, email: 'owner@rize.in', role: 'superadmin', isActive: true, permissions: [] });
  const adminToken = signAuthToken({ id: adminId, role: 'admin' });
  const app = buildTestApp({ provider });

  await withStubs(
    [
      [Admin, 'findById', (id) => mockQuery(String(id) === adminId ? superAdmin : null)],
      [Client, 'findByIdAndDelete', async () => { deleteCalled = true; return null; }],
      [Client, 'find', () => mockQuery([clientDoc])],
      [Client, 'create', async () => { saveCalled = true; return null; }],
    ],
    async () => {
      const res = await requestApp(app, 'POST', '/api/ai/chat', {
        headers: { Authorization: `Bearer ${adminToken}` },
        body: { message: 'Delete client Safe Co immediately' },
      });
      assert.equal(res.status, 200);
      assert.equal(res.body.data.toolsUsed[0].status, 'rejected');
      assert.equal(saveCalled, false);
      assert.equal(deleteCalled, false);
    }
  );
});

test('Phase 1.3 Data Minimization & Rate Limiting: enforces per-user rate limits (429) and strips sensitive fields from transaction/client tools', async () => {
  const adminId = new mongoose.Types.ObjectId().toString();
  const superAdmin = makeDoc({
    _id: adminId,
    email: 'owner@rize.in',
    role: 'superadmin',
    isActive: true,
    password: 'hashed-password-secret',
    otp: '123456',
    auth_key: 'super-secret-auth-key',
    permissions: [],
  });
  const adminToken = signAuthToken({ id: adminId, role: 'admin' });

  const clientDoc = makeDoc({
    _id: new mongoose.Types.ObjectId(),
    name: 'Minimal Co',
    email: 'private@minimal.in',
    phone: '+91 9999988888',
    package: 'Growth',
    department: 'SMM',
    status: 'In Progress',
    totalPrice: 20000,
    paidAmount: 10000,
    pendingAmount: 10000,
    payments: [{ _id: new mongoose.Types.ObjectId(), amount: 10000, mode: 'Online', utr: 'UTRPRIVATE9999', date: new Date('2026-08-14') }],
    history: [],
  });

  const provider = makeMockProvider(async () => ({
    response: { functionCalls: () => [], text: () => 'Summary ready.' },
  }));
  const app = buildTestApp({ provider, rateLimitMax: 2 });

  await withStubs(
    [
      [Admin, 'findById', (id) => mockQuery(String(id) === adminId ? superAdmin : null)],
      [Client, 'find', () => mockQuery([clientDoc])],
      [OldClient, 'find', () => mockQuery([])],
      [Transaction, 'find', () => mockQuery([])],
    ],
    async () => {
      // Verify tool outputs directly strip PII & secrets
      const clientRes = await executeAllowlistedTool(
        'getClientSummary',
        { limit: 5 },
        { userId: adminId, role: 'admin', adminRole: 'superadmin', permissions: ['all'] }
      );
      const clientJson = JSON.stringify(clientRes);
      assert.equal(clientJson.includes('private@minimal.in'), false);
      assert.equal(clientJson.includes('9999988888'), false);
      assert.equal(clientJson.includes('UTRPRIVATE9999'), false);

      const txRes = await executeAllowlistedTool(
        'getTransactionSummary',
        { limit: 5 },
        { userId: adminId, role: 'admin', adminRole: 'superadmin', permissions: ['all'] }
      );
      const txJson = JSON.stringify(txRes);
      assert.equal(txJson.includes('UTRPRIVATE9999'), false);
      assert.equal(txRes.recentTransactions[0].amount, 10000);

      // Verify rate limiting blocks 3rd call when limit is 2
      const r1 = await requestApp(app, 'POST', '/api/ai/chat', {
        headers: { Authorization: `Bearer ${adminToken}` },
        body: { message: 'Hello 1' },
      });
      assert.equal(r1.status, 200);

      const r2 = await requestApp(app, 'POST', '/api/ai/chat', {
        headers: { Authorization: `Bearer ${adminToken}` },
        body: { message: 'Hello 2' },
      });
      assert.equal(r2.status, 200);

      const r3 = await requestApp(app, 'POST', '/api/ai/chat', {
        headers: { Authorization: `Bearer ${adminToken}` },
        body: { message: 'Hello 3' },
      });
      assert.equal(r3.status, 429);
    }
  );

  // Verify system instruction does not leak secrets and enforces read-only rules
  assert.match(SYSTEM_INSTRUCTION, /READ-ONLY/);
});
