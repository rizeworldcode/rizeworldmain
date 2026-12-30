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
const CompanyLead = require('../src/models/CompanyLead');
const OldClient = require('../src/models/OldClient');
const Transaction = require('../src/models/Transaction');
const cache = require('../src/utils/cache');
const { resetRateLimiters } = require('../src/middleware/rateLimiter');
const { signAuthToken } = require('../src/utils/jwtConfig');

const { createGeminiProvider } = require('../src/services/ai/geminiProvider');
const {
  TOOL_DEFINITIONS,
  getAllowedFunctionDeclarations,
  executeAllowlistedTool,
} = require('../src/services/ai/aiToolRegistry');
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

test('Phase 1.5 Intent Allowlist: preserves CLIENTS and adds English/Hindi/Hinglish COMPANY_LEADS commands while rejecting writes', () => {
  assert.deepEqual(Object.keys(ALLOWED_NAVIGATION_TARGETS), ['CLIENTS', 'COMPANY_LEADS']);
  const toolNames = TOOL_DEFINITIONS.map((t) => t.name);
  for (const biTool of [
    'getDashboardSummary',
    'getRevenueSummary',
    'getRevenueByPeriod',
    'getTransactionSummary',
    'getClientSummary',
    'getPendingPaymentsSummary',
  ]) {
    assert.ok(toolNames.includes(biTool), `Expected BI tool ${biTool} to remain registered`);
  }

  // CLIENTS still matches
  for (const cmd of ['Client', 'Open Client', 'Client Management', 'Mujhe clients dikhao', 'Client page kholo']) {
    const res = detectNavigationIntent(cmd);
    assert.ok(res, `Expected CLIENTS intent for ${cmd}`);
    assert.equal(res.target, 'CLIENTS');
  }

  // COMPANY_LEADS matches required English, Hindi, and Hinglish commands
  for (const cmd of [
    'Leads',
    'Open Leads',
    'Show Leads',
    'Company Leads',
    'CRM',
    'Mujhe leads dikhao',
    'Leads page kholo',
    'Company Leads open karo',
    'लीड्स दिखाओ',
    'कंपनी लीड्स खोलो',
  ]) {
    const res = detectNavigationIntent(cmd);
    assert.ok(res, `Expected COMPANY_LEADS intent for: ${cmd}`);
    assert.equal(res.target, 'COMPANY_LEADS');
  }

  // Write commands & analytical queries must never map to navigation
  for (const blocked of [
    'Create new lead',
    'Delete lead',
    'Edit lead status',
    'Update company lead',
    'Show revenue summary',
    'Kitne leads hain total?',
  ]) {
    assert.equal(detectNavigationIntent(blocked), null, `Unexpected navigation match for: ${blocked}`);
  }
});

test('Phase 1.5 Server RBAC: enforces companyLeads permission, preserves superadmin/all, blocks unknown targets & URLs', async () => {
  const superId = new mongoose.Types.ObjectId().toString();
  const leadsOnlySubId = new mongoose.Types.ObjectId().toString();
  const clientsOnlySubId = new mongoose.Types.ObjectId().toString();

  const superAdmin = makeDoc({ _id: superId, email: 'owner@rize.in', role: 'superadmin', isActive: true, permissions: [] });
  const leadsOnlySub = makeDoc({
    _id: leadsOnlySubId,
    email: 'leads-sub@rize.in',
    role: 'subadmin',
    isActive: true,
    permissions: ['companyLeads'],
  });
  const clientsOnlySub = makeDoc({
    _id: clientsOnlySubId,
    email: 'clients-sub@rize.in',
    role: 'subadmin',
    isActive: true,
    permissions: ['clients'],
  });

  const superToken = signAuthToken({ id: superId, role: 'admin' });
  const leadsToken = signAuthToken({ id: leadsOnlySubId, role: 'admin' });
  const clientsToken = signAuthToken({ id: clientsOnlySubId, role: 'admin' });

  let leadMutated = false;
  let geminiCalls = 0;
  const provider = makeMockProvider(async () => {
    geminiCalls += 1;
    return {
      response: { functionCalls: () => [], text: () => 'BI summary ready.' },
    };
  });

  const app = buildTestApp({ provider });

  await withStubs(
    [
      [
        Admin,
        'findById',
        (id) => {
          if (String(id) === superId) return mockQuery(superAdmin);
          if (String(id) === leadsOnlySubId) return mockQuery(leadsOnlySub);
          if (String(id) === clientsOnlySubId) return mockQuery(clientsOnlySub);
          return mockQuery(null);
        },
      ],
      [CompanyLead, 'create', async () => { leadMutated = true; return null; }],
      [CompanyLead, 'findByIdAndDelete', async () => { leadMutated = true; return null; }],
      [Client, 'find', () => mockQuery([])],
      [OldClient, 'find', () => mockQuery([])],
      [Transaction, 'find', () => mockQuery([])],
    ],
    async () => {
      // 1. Subadmin with ONLY companyLeads CAN access /api/ai/chat for COMPANY_LEADS navigation
      for (const cmd of ['Leads', 'Open Leads', 'CRM', 'Mujhe leads dikhao', 'Company Leads open karo']) {
        const res = await requestApp(app, 'POST', '/api/ai/chat', {
          headers: { Authorization: `Bearer ${leadsToken}` },
          body: { message: cmd },
        });
        assert.equal(res.status, 200);
        assert.deepEqual(res.body.data.action, { type: 'NAVIGATE', target: 'COMPANY_LEADS' });
        assert.equal(res.body.data.readOnly, true);
      }

      // 2. Same companyLeads-only subadmin CANNOT open CLIENTS (403) and CANNOT run BI queries (403)
      const leadsAskingClients = await requestApp(app, 'POST', '/api/ai/chat', {
        headers: { Authorization: `Bearer ${leadsToken}` },
        body: { message: 'Open Client' },
      });
      assert.equal(leadsAskingClients.status, 403);

      const leadsAllowedTools = getAllowedFunctionDeclarations({
        role: 'admin',
        adminRole: 'subadmin',
        permissions: ['companyLeads'],
      }).map((d) => d.name);
      assert.equal(leadsAllowedTools.includes('getRevenueSummary'), false);
      assert.equal(leadsAllowedTools.includes('getDashboardSummary'), false);
      assert.equal(leadsAllowedTools.includes('getClientSummary'), false);
      await assert.rejects(
        executeAllowlistedTool('getRevenueSummary', {}, { role: 'admin', adminRole: 'subadmin', permissions: ['companyLeads'] }),
        (err) => err.statusCode === 403
      );
      assert.equal(geminiCalls, 0);

      // 3. Subadmin without companyLeads (only clients) receives 403 when asking for Leads
      const clientsAskingLeads = await requestApp(app, 'POST', '/api/ai/chat', {
        headers: { Authorization: `Bearer ${clientsToken}` },
        body: { message: 'Open Leads' },
      });
      assert.equal(clientsAskingLeads.status, 403);
      assert.equal(clientsAskingLeads.body.data, undefined);

      // 4. Clients-only subadmin still navigates to CLIENTS without regression
      const clientsNav = await requestApp(app, 'POST', '/api/ai/chat', {
        headers: { Authorization: `Bearer ${clientsToken}` },
        body: { message: 'Client' },
      });
      assert.equal(clientsNav.status, 200);
      assert.deepEqual(clientsNav.body.data.action, { type: 'NAVIGATE', target: 'CLIENTS' });

      // 5. Superadmin can navigate to both CLIENTS & COMPANY_LEADS and run BI queries
      const superLeads = await requestApp(app, 'POST', '/api/ai/chat', {
        headers: { Authorization: `Bearer ${superToken}` },
        body: { message: 'Leads page kholo' },
      });
      assert.equal(superLeads.status, 200);
      assert.deepEqual(superLeads.body.data.action, { type: 'NAVIGATE', target: 'COMPANY_LEADS' });

      const superBi = await requestApp(app, 'POST', '/api/ai/chat', {
        headers: { Authorization: `Bearer ${superToken}` },
        body: { message: 'Show revenue summary' },
      });
      assert.equal(superBi.status, 200);
      assert.equal(geminiCalls, 1);
      assert.equal(leadMutated, false);

      // 6. Direct unknown navigation target & arbitrary URL rejection
      assert.throws(
        () => resolveSafeNavigationAction('UNKNOWN_TAB', { role: 'admin', adminRole: 'superadmin', permissions: [] }),
        (err) => err.statusCode === 400 && err.code === 'UNKNOWN_NAVIGATION_TARGET'
      );
      assert.throws(
        () => resolveSafeNavigationAction('https://evil.example', { role: 'admin', adminRole: 'superadmin', permissions: [] }),
        (err) => err.statusCode === 400 && err.code === 'UNKNOWN_NAVIGATION_TARGET'
      );
    }
  );
});

test('Phase 1.5 Frontend Allowlist, Restricted Routes, and Page Preservation', async () => {
  const navModulePath = path.resolve(__dirname, '../../adminside/src/components/ai/automationNavigation.js');
  const nav = await import(pathToFileURL(navModulePath).href);

  assert.deepEqual(nav.AUTOMATION_ROUTE_ALLOWLIST, {
    CLIENTS: '/clients',
    COMPANY_LEADS: '/company-leads',
  });

  // Path guards
  assert.equal(nav.isPathAllowedInAutomationMode('/automation', { canAccessClients: false, canAccessCompanyLeads: false }), true);
  assert.equal(nav.isPathAllowedInAutomationMode('/company-leads', { canAccessClients: false, canAccessCompanyLeads: true }), true);
  assert.equal(nav.isPathAllowedInAutomationMode('/company-leads', { canAccessClients: true, canAccessCompanyLeads: false }), false);
  assert.equal(nav.isPathAllowedInAutomationMode('/clients', { canAccessClients: true, canAccessCompanyLeads: false }), true);
  assert.equal(nav.isPathAllowedInAutomationMode('/clients', { canAccessClients: false, canAccessCompanyLeads: true }), false);

  // Wallet, Salary, Staff, Admin Users, Costs, Tracking remain blocked
  for (const blocked of ['/', '/leads', '/wallet', '/salary-sheet', '/staff', '/costs', '/tracking', '/admin-users', '/settings']) {
    assert.equal(nav.isPathAllowedInAutomationMode(blocked, { canAccessClients: true, canAccessCompanyLeads: true }), false);
  }

  // Action resolution checks
  assert.deepEqual(
    nav.resolveNavigationTargetRoute(
      { type: 'NAVIGATE', target: 'COMPANY_LEADS' },
      { isAuthenticated: true, canAccessClients: false, canAccessCompanyLeads: true }
    ),
    { allowed: true, route: '/company-leads' }
  );
  assert.equal(
    nav.resolveNavigationTargetRoute(
      { type: 'NAVIGATE', target: 'COMPANY_LEADS' },
      { isAuthenticated: true, canAccessClients: true, canAccessCompanyLeads: false }
    ).allowed,
    false
  );
  assert.equal(
    nav.resolveNavigationTargetRoute(
      { type: 'NAVIGATE', target: '/wallet' },
      { isAuthenticated: true, canAccessClients: true, canAccessCompanyLeads: true }
    ).allowed,
    false
  );

  // Verify App.jsx preserves Automation shell without Wallet/Salary/Sidebar/Header/Overview
  const appSource = fs.readFileSync(path.resolve(__dirname, '../../adminside/src/App.jsx'), 'utf8');
  assert.equal(appSource.includes('./pages/CompanyLeads'), true);
  assert.equal(appSource.includes('path="/company-leads"'), true);
  assert.equal(appSource.includes('./components/layout/Sidebar'), false);
  assert.equal(appSource.includes('./components/layout/Header'), false);
  assert.equal(appSource.includes('./pages/Wallet'), false);
  assert.equal(appSource.includes('./pages/SalarySheet'), false);
  assert.equal(appSource.includes('./pages/Overview'), false);
});
