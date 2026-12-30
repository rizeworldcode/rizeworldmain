const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const express = require('express');
const mongoose = require('mongoose');

process.env.NODE_ENV = 'test';
process.env.SECRET_KEY = process.env.SECRET_KEY || 'test-only-super-secure-jwt-secret-key-2026!';
process.env.SALARY_SHEET_PASSWORD = process.env.SALARY_SHEET_PASSWORD || 'TestSalaryGate#2026';

const Admin = require('../src/models/adminModel');
const Client = require('../src/models/Client');
const OldClient = require('../src/models/OldClient');
const Transaction = require('../src/models/Transaction');
const cache = require('../src/utils/cache');
const { resetRateLimiters } = require('../src/middleware/rateLimiter');
const { signAuthToken } = require('../src/utils/jwtConfig');

const { createGeminiProvider } = require('../src/services/ai/geminiProvider');
const {
  ALLOWED_NAVIGATION_TARGETS,
  detectNavigationIntent,
  resolveSafeNavigationAction,
} = require('../src/services/ai/aiNavigationIntent');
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

function buildTestApp({ provider } = {}) {
  const app = express();
  app.use(express.json());
  const controller = { chat: createAiChatHandler({ provider }) };
  app.use('/api/ai', createAiRouter({ controller, rateLimitMax: 50 }));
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

function makeMockProvider(handler) {
  process.env.GEMINI_API_KEY = 'test-fake-gemini-key-never-real';
  return createGeminiProvider({
    sdkClientFactory: () => ({
      getGenerativeModel: () => ({
        startChat: () => ({
          sendMessage: async (input) => handler(input),
        }),
      }),
    }),
  });
}

test('Phase 1.4 Navigation Intent: recognizes English, Hindi, and Hinglish Client navigation commands and isolates BI/write queries', () => {
  assert.equal(ALLOWED_NAVIGATION_TARGETS.CLIENTS, 'CLIENTS');

  for (const cmd of [
    'Client',
    'Open Client',
    'Show Clients',
    'Client Management',
    'Open Client Management',
    'Mujhe clients dikhao',
    'Client page kholo',
    'Client management open karo',
    'क्लाइंट दिखाओ',
    'क्लाइंट पेज खोलो',
  ]) {
    const intent = detectNavigationIntent(cmd);
    assert.ok(intent, `Expected navigation intent for: ${cmd}`);
    assert.equal(intent.target, 'CLIENTS');
  }

  // Must NOT hijack BI metric questions or destructive commands
  for (const nonNav of [
    'Kitne clients pending hain?',
    'Client summary batao',
    'Pending payments of clients',
    'Delete client Acme',
    'Create new client',
    'Show revenue breakdown',
  ]) {
    assert.equal(detectNavigationIntent(nonNav), null, `Did not expect navigation intent for: ${nonNav}`);
  }
});

test('Phase 1.4 Navigation Security: rejects unknown targets, arbitrary URLs, and unauthorized subadmin permission on server', () => {
  const superAdmin = { userId: '1', role: 'admin', adminRole: 'superadmin', permissions: [] };
  const clientSub = { userId: '2', role: 'admin', adminRole: 'subadmin', permissions: ['clients'] };
  const noClientSub = { userId: '3', role: 'admin', adminRole: 'subadmin', permissions: ['dashboard', 'wallet'] };

  assert.deepEqual(resolveSafeNavigationAction('CLIENTS', superAdmin), { type: 'NAVIGATE', target: 'CLIENTS' });
  assert.deepEqual(resolveSafeNavigationAction('CLIENTS', clientSub), { type: 'NAVIGATE', target: 'CLIENTS' });

  // Unauthorized sub-admin blocked with 403
  assert.throws(
    () => resolveSafeNavigationAction('CLIENTS', noClientSub),
    (err) => err.statusCode === 403 && err.code === 'NAVIGATION_FORBIDDEN'
  );

  // Unknown targets, arbitrary URLs, and non-NAVIGATE actions rejected with 400
  for (const badTarget of ['UNKNOWN_TAB', 'SETTINGS_HACK', 'SALARY', '/wallet', 'https://evil.example', 'javascript:alert(1)']) {
    assert.throws(
      () => resolveSafeNavigationAction(badTarget, superAdmin),
      (err) => err.statusCode === 400 && err.code === 'UNKNOWN_NAVIGATION_TARGET'
    );
  }

  assert.throws(
    () => resolveSafeNavigationAction({ type: 'EXEC_JS', target: 'CLIENTS' }, superAdmin),
    (err) => err.statusCode === 400 && err.code === 'INVALID_NAVIGATION_ACTION'
  );
});

test('Phase 1.4 HTTP Endpoint: returns NAVIGATE CLIENTS for allowed admin, blocks unauthorized subadmin (403), and keeps BI queries working', async () => {
  const superAdminId = new mongoose.Types.ObjectId().toString();
  const dashboardOnlyId = new mongoose.Types.ObjectId().toString();
  const superAdmin = makeDoc({ _id: superAdminId, email: 'owner@rize.in', role: 'superadmin', isActive: true, permissions: [] });
  const dashboardOnlySub = makeDoc({
    _id: dashboardOnlyId,
    email: 'dash@rize.in',
    role: 'subadmin',
    isActive: true,
    permissions: ['dashboard'],
  });

  const superToken = signAuthToken({ id: superAdminId, role: 'admin' });
  const dashToken = signAuthToken({ id: dashboardOnlyId, role: 'admin' });

  let dbWriteAttempted = false;
  let geminiCalls = 0;
  const provider = makeMockProvider(async () => {
    geminiCalls += 1;
    return {
      response: {
        functionCalls: () => [],
        text: () => 'Read-only BI answer ready.',
      },
    };
  });

  const app = buildTestApp({ provider });

  await withStubs(
    [
      [
        Admin,
        'findById',
        (id) => {
          if (String(id) === superAdminId) return mockQuery(superAdmin);
          if (String(id) === dashboardOnlyId) return mockQuery(dashboardOnlySub);
          return mockQuery(null);
        },
      ],
      [Client, 'create', async () => { dbWriteAttempted = true; return null; }],
      [Client, 'findByIdAndDelete', async () => { dbWriteAttempted = true; return null; }],
      [Client, 'find', () => mockQuery([])],
      [OldClient, 'find', () => mockQuery([])],
      [Transaction, 'find', () => mockQuery([])],
    ],
    async () => {
      // 1. Supported navigation prompts return exact structured CLIENTS action for permitted admin
      for (const promptText of [
        'Client',
        'Open Client Management',
        'Mujhe clients dikhao',
        'Client page kholo',
        'Client management open karo',
      ]) {
        const res = await requestApp(app, 'POST', '/api/ai/chat', {
          headers: { Authorization: `Bearer ${superToken}` },
          body: { message: promptText },
        });
        assert.equal(res.status, 200);
        assert.equal(res.body.success, true);
        assert.deepEqual(res.body.data.action, { type: 'NAVIGATE', target: 'CLIENTS' });
        assert.equal(res.body.data.readOnly, true);
      }

      // 2. Unauthorized subadmin (missing 'clients') receives 403 and no action
      const forbiddenNav = await requestApp(app, 'POST', '/api/ai/chat', {
        headers: { Authorization: `Bearer ${dashToken}` },
        body: { message: 'Open Client Management' },
      });
      assert.equal(forbiddenNav.status, 403);
      assert.equal(forbiddenNav.body.success, false);
      assert.equal(forbiddenNav.body.data, undefined);

      // 3. Regular BI question proceeds cleanly to Gemini provider
      const biRes = await requestApp(app, 'POST', '/api/ai/chat', {
        headers: { Authorization: `Bearer ${superToken}` },
        body: { message: 'Show revenue summary' },
      });
      assert.equal(biRes.status, 200);
      assert.equal(biRes.body.data.action, undefined);
      assert.equal(geminiCalls, 1);
      assert.equal(dbWriteAttempted, false);
    }
  );
});

test('Phase 1.4 Frontend Route Guards, Allowlist, Minimal Shell, and Zero Secret Exposure', async () => {
  const navModulePath = path.resolve(__dirname, '../../adminside/src/components/ai/automationNavigation.js');
  const nav = await import(pathToFileURL(navModulePath).href);

  // Route allowlist maps CLIENTS -> /clients
  assert.equal(nav.AUTOMATION_ROUTE_ALLOWLIST.CLIENTS, '/clients');

  // Restricted route checks (direct URL / refresh / browser back scenarios)
  assert.equal(nav.isPathAllowedInAutomationMode('/automation', false), true);
  assert.equal(nav.isPathAllowedInAutomationMode('/automation', true), true);
  assert.equal(nav.isPathAllowedInAutomationMode('/clients', true), true);
  assert.equal(nav.isPathAllowedInAutomationMode('/clients/abc123', true), true);

  // Blocked for unauthorized admin without clients permission
  assert.equal(nav.isPathAllowedInAutomationMode('/clients', false), false);
  assert.equal(nav.isPathAllowedInAutomationMode('/clients/abc123', false), false);

  // Legacy admin routes blocked regardless of role
  for (const blockedPath of ['/', '/dashboard', '/wallet', '/salary-sheet', '/admin-users', '/staff', '/company-leads', '/settings']) {
    assert.equal(nav.isPathAllowedInAutomationMode(blockedPath, true), false);
    assert.equal(nav.isPathAllowedInAutomationMode(blockedPath, false), false);
  }

  // Action resolution verification
  assert.deepEqual(
    nav.resolveNavigationTargetRoute({ type: 'NAVIGATE', target: 'CLIENTS' }, { isAuthenticated: true, canAccessClients: true }),
    { allowed: true, route: '/clients' }
  );
  assert.equal(
    nav.resolveNavigationTargetRoute({ type: 'NAVIGATE', target: 'CLIENTS' }, { isAuthenticated: true, canAccessClients: false }).allowed,
    false
  );
  assert.equal(
    nav.resolveNavigationTargetRoute({ type: 'NAVIGATE', target: 'https://evil.com' }, { isAuthenticated: true, canAccessClients: true }).allowed,
    false
  );

  // Static audit on App.jsx & AutomationCenter.jsx: no Sidebar, no Header, no Overview dashboard, no GEMINI_API_KEY
  const appSource = fs.readFileSync(path.resolve(__dirname, '../../adminside/src/App.jsx'), 'utf8');
  const centerSource = fs.readFileSync(path.resolve(__dirname, '../../adminside/src/components/ai/AutomationCenter.jsx'), 'utf8');

  assert.equal(appSource.includes("navigate('/automation'"), true);
  assert.equal(appSource.includes('./components/layout/Sidebar'), false);
  assert.equal(appSource.includes('./components/layout/Header'), false);
  assert.equal(appSource.includes('./pages/Overview'), false);
  assert.equal(appSource.includes('GEMINI_API_KEY'), false);
  assert.equal(centerSource.includes('GEMINI_API_KEY'), false);
});
