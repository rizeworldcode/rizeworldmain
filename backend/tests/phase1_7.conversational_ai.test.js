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
const Client = require('../src/models/Client');
const OldClient = require('../src/models/OldClient');
const Transaction = require('../src/models/Transaction');
const CompanyLead = require('../src/models/CompanyLead');
const cache = require('../src/utils/cache');
const { resetRateLimiters } = require('../src/middleware/rateLimiter');
const { signAuthToken } = require('../src/utils/jwtConfig');

const { AI_INTENTS, classifyMessageIntent } = require('../src/services/ai/aiIntentClassifier');
const { detectNavigationIntent } = require('../src/services/ai/aiNavigationIntent');
const { createGeminiProvider } = require('../src/services/ai/geminiProvider');
const { createAiChatHandler, createConfirmCrmHandler, createCancelCrmHandler } = require('../src/controllers/aiController');
const { createAiRouter } = require('../src/routes/aiRoutes');

function makeChain(resultFn) {
  const chain = {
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

function buildApp({ provider } = {}) {
  const app = express();
  app.use(express.json());
  const controller = {
    chat: createAiChatHandler({ provider }),
    confirmCrm: createConfirmCrmHandler(),
    cancelCrm: createCancelCrmHandler(),
  };
  app.use('/api/ai', createAiRouter({ controller, rateLimitMax: 50 }));
  app.use('/api', (req, res) => res.status(404).json({ success: false, message: 'API endpoint not found.' }));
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
          res.on('data', (c) => (raw += c));
          res.on('end', () => {
            server.close(() => {
              let parsed = null;
              try {
                parsed = JSON.parse(raw);
              } catch {}
              resolve({ status: res.statusCode, headers: res.headers, body: parsed, raw });
            });
          });
        }
      );
      req.on('error', (e) => server.close(() => reject(e)));
      if (payload) req.write(payload);
      req.end();
    });
  });
}

test('Conversational Intent Classifier: separates chat, general Q&A, BI, CRM, and explicit navigation accurately', () => {
  // Greetings & general Q&A must NEVER trigger navigation even when mentioning domain words
  for (const msg of ['Hello', 'Hi, how are you?', 'What can you do?', 'What is pending payment?', 'Explain SEO benefits']) {
    assert.equal(detectNavigationIntent(msg), null, `Should not navigate on: ${msg}`);
  }

  assert.equal(classifyMessageIntent('Hello'), AI_INTENTS.GENERAL_CONVERSATION);
  assert.equal(classifyMessageIntent('How are you?'), AI_INTENTS.GENERAL_CONVERSATION);
  assert.equal(classifyMessageIntent('What can you do?'), AI_INTENTS.GENERAL_CONVERSATION);
  assert.equal(classifyMessageIntent('What is pending payment?'), AI_INTENTS.GENERAL_QUESTION);
  assert.equal(classifyMessageIntent('Explain client retention?'), AI_INTENTS.GENERAL_QUESTION);

  assert.equal(classifyMessageIntent('How much revenue did we generate today?'), AI_INTENTS.BUSINESS_QUESTION);
  assert.equal(classifyMessageIntent('Compare monthly revenue growth trend'), AI_INTENTS.DATA_ANALYSIS);
  assert.equal(classifyMessageIntent('Show me new inquiry leads'), AI_INTENTS.CRM_SEARCH);
  assert.equal(classifyMessageIntent('Create a new lead for Rahul'), AI_INTENTS.CRM_CREATE);
  assert.equal(classifyMessageIntent('Update CL-1001 status to Converted'), AI_INTENTS.CRM_UPDATE);
  assert.equal(classifyMessageIntent('Delete lead CL-1001'), AI_INTENTS.CRM_DELETE);

  const nav = detectNavigationIntent('Open Company Leads');
  assert.equal(nav?.target, 'COMPANY_LEADS');
  assert.equal(classifyMessageIntent('Open Company Leads', { navIntent: nav }), AI_INTENTS.NAVIGATION);
});

test('Conversational Chatbot Flow: greetings, Q&A, multi-turn history, BI tools, CRM search/proposals & RBAC', async () => {
  process.env.GEMINI_API_KEY = 'test-conversational-fake-key';

  const superId = new mongoose.Types.ObjectId().toString();
  const aiOnlyId = new mongoose.Types.ObjectId().toString();
  const attendanceId = new mongoose.Types.ObjectId().toString();
  const staffId = new mongoose.Types.ObjectId().toString();

  const superAdmin = makeDoc({ _id: superId, email: 'super@rize.in', role: 'superadmin', isActive: true, permissions: [] });
  const aiOnlySub = makeDoc({ _id: aiOnlyId, email: 'chat@rize.in', role: 'subadmin', isActive: true, permissions: ['ai'] });
  const attendanceSub = makeDoc({ _id: attendanceId, email: 'att@rize.in', role: 'subadmin', isActive: true, permissions: ['attendance'] });
  const staffUser = makeDoc({ _id: staffId, name: 'Staff', role: 'Editor', isRemoved: false });

  const superToken = signAuthToken({ id: superId, role: 'admin' });
  const aiOnlyToken = signAuthToken({ id: aiOnlyId, role: 'admin' });
  const attendanceToken = signAuthToken({ id: attendanceId, role: 'admin' });
  const staffToken = signAuthToken({ id: staffId, role: 'student' });

  const recordedHistoryCalls = [];
  const recordedToolDeclarations = [];

  const provider = createGeminiProvider({
    sdkClientFactory: () => ({
      getGenerativeModel: ({ tools }) => {
        recordedToolDeclarations.push(Array.isArray(tools) ? tools[0]?.functionDeclarations?.map((d) => d.name) || [] : []);
        return {
          startChat: ({ history }) => {
            recordedHistoryCalls.push(history);
            return {
              sendMessage: async (input) => {
                if (typeof input === 'string') {
                  if (input === 'Hello') {
                    return { response: { functionCalls: () => [], text: () => 'Hello! How can I help you with RizeWorld today?' } };
                  }
                  if (input === 'What is pending payment?') {
                    return {
                      response: {
                        functionCalls: () => [],
                        text: () => 'Pending payment is the remaining client balance after subtracting net payments from total billed amount.',
                      },
                    };
                  }
                  if (input === 'And what about follow-up?') {
                    assert.ok(history.length >= 2, 'Conversation history must be preserved for follow-up questions');
                    return {
                      response: {
                        functionCalls: () => [],
                        text: () => 'Following up on pending payments reminds clients before invoices go overdue.',
                      },
                    };
                  }
                  if (input.includes('generate today')) {
                    return { response: { functionCalls: () => [{ name: 'getRevenueSummary', args: {} }] } };
                  }
                  if (input.includes('new inquiry leads')) {
                    return { response: { functionCalls: () => [{ name: 'searchCompanyLeads', args: { status: 'New Inquiry' } }] } };
                  }
                  if (input.includes('Create a new lead for Aarav')) {
                    return { response: { functionCalls: () => [{ name: 'proposeCreateCompanyLead', args: { name: 'Aarav' } }] } };
                  }
                }
                if (Array.isArray(input)) {
                  const fnName = input[0]?.functionResponse?.name;
                  if (fnName === 'getRevenueSummary') {
                    return { response: { functionCalls: () => [], text: () => 'Total income recorded is ₹50,000.' } };
                  }
                  if (fnName === 'searchCompanyLeads') {
                    return { response: { functionCalls: () => [], text: () => 'Found 1 New Inquiry lead: Rahul (CL-1001).' } };
                  }
                  if (fnName === 'proposeCreateCompanyLead') {
                    return { response: { functionCalls: () => [], text: () => 'Please share the phone number to create Aarav as a lead.' } };
                  }
                }
                return { response: { functionCalls: () => [], text: () => 'Okay, let me know what you need.' } };
              },
            };
          },
        };
      },
    }),
  });

  const app = buildApp({ provider });
  const lead = makeDoc({ _id: '665000000000000000000011', unicId: 'CL-1001', name: 'Rahul', phoneNumber: '9876543210', leadStatus: 'New Inquiry' });

  await withStubs(
    [
      [
        Admin,
        'findById',
        (id) => {
          const s = String(id);
          if (s === superId) return makeChain(superAdmin);
          if (s === aiOnlyId) return makeChain(aiOnlySub);
          if (s === attendanceId) return makeChain(attendanceSub);
          return makeChain(null);
        },
      ],
      [Staff, 'findById', (id) => makeChain(String(id) === staffId ? staffUser : null)],
      [Client, 'find', () => makeChain([{ _id: 'c1', name: 'Client A', status: 'Present', totalPrice: 50000, paidAmount: 50000, pendingAmount: 0, payments: [] }])],
      [OldClient, 'find', () => makeChain([])],
      [Transaction, 'find', () => makeChain([{ _id: 't1', type: 'income', amount: 50000, date: new Date() }])],
      [CompanyLead, 'find', () => makeChain([lead])],
    ],
    async () => {
      // 1. Greeting & Conceptual Q&A return natural replies WITHOUT navigating
      const helloRes = await requestApp(app, 'POST', '/api/ai/chat', {
        headers: { Authorization: `Bearer ${superToken}` },
        body: { message: 'Hello' },
      });
      assert.equal(helloRes.status, 200);
      assert.equal(helloRes.body.data.intent, AI_INTENTS.GENERAL_CONVERSATION);
      assert.equal(helloRes.body.data.action, undefined);

      const qaRes = await requestApp(app, 'POST', '/api/ai/chat', {
        headers: { Authorization: `Bearer ${superToken}` },
        body: { message: 'What is pending payment?' },
      });
      assert.equal(qaRes.status, 200);
      assert.equal(qaRes.body.data.intent, AI_INTENTS.GENERAL_QUESTION);
      assert.equal(qaRes.body.data.action, undefined);

      // 2. Follow-up passes conversation history cleanly
      const followUpRes = await requestApp(app, 'POST', '/api/ai/chat', {
        headers: { Authorization: `Bearer ${superToken}` },
        body: {
          message: 'And what about follow-up?',
          history: [
            { role: 'user', text: 'What is pending payment?' },
            { role: 'model', text: 'Pending payment is the remaining client balance.' },
          ],
        },
      });
      assert.equal(followUpRes.status, 200);
      assert.match(followUpRes.body.data.reply, /overdue/i);

      // 3. BI question fetches live data without forcing navigation
      const biRes = await requestApp(app, 'POST', '/api/ai/chat', {
        headers: { Authorization: `Bearer ${superToken}` },
        body: { message: 'How much revenue did we generate today?' },
      });
      assert.equal(biRes.status, 200);
      assert.equal(biRes.body.data.intent, AI_INTENTS.BUSINESS_QUESTION);
      assert.equal(biRes.body.data.action, undefined);
      assert.equal(biRes.body.data.toolsUsed[0].name, 'getRevenueSummary');

      // 4. CRM Search answers in chat without forcing navigation
      const searchRes = await requestApp(app, 'POST', '/api/ai/chat', {
        headers: { Authorization: `Bearer ${superToken}` },
        body: { message: 'Show me new inquiry leads' },
      });
      assert.equal(searchRes.status, 200);
      assert.equal(searchRes.body.data.intent, AI_INTENTS.CRM_SEARCH);
      assert.equal(searchRes.body.data.action, undefined);

      // 5. Missing fields classify as CLARIFICATION_REQUIRED and do not write
      const missingRes = await requestApp(app, 'POST', '/api/ai/chat', {
        headers: { Authorization: `Bearer ${superToken}` },
        body: { message: 'Create a new lead for Aarav' },
      });
      assert.equal(missingRes.status, 200);
      assert.equal(missingRes.body.data.intent, AI_INTENTS.CLARIFICATION_REQUIRED);
      assert.equal(missingRes.body.data.pendingConfirmation, undefined);

      // 6. Explicit navigation works when asked directly
      const navRes = await requestApp(app, 'POST', '/api/ai/chat', {
        headers: { Authorization: `Bearer ${superToken}` },
        body: { message: 'Open Company Leads' },
      });
      assert.equal(navRes.status, 200);
      assert.equal(navRes.body.data.intent, AI_INTENTS.NAVIGATION);
      assert.deepEqual(navRes.body.data.action, { type: 'NAVIGATE', target: 'COMPANY_LEADS' });

      // 7. RBAC: ai-only subadmin can hold general chat with ZERO tools declared, but gets 403 on business/CRM data & unauthorized navigation
      const aiChatRes = await requestApp(app, 'POST', '/api/ai/chat', {
        headers: { Authorization: `Bearer ${aiOnlyToken}` },
        body: { message: 'Hello' },
      });
      assert.equal(aiChatRes.status, 200);
      assert.deepEqual(recordedToolDeclarations[recordedToolDeclarations.length - 1], []);

      const aiBiDenied = await requestApp(app, 'POST', '/api/ai/chat', {
        headers: { Authorization: `Bearer ${aiOnlyToken}` },
        body: { message: 'How much revenue did we generate today?' },
      });
      assert.equal(aiBiDenied.status, 403);

      const aiNavDenied = await requestApp(app, 'POST', '/api/ai/chat', {
        headers: { Authorization: `Bearer ${aiOnlyToken}` },
        body: { message: 'Open Client Management' },
      });
      assert.equal(aiNavDenied.status, 403);

      // 8. Unauthorized roles (attendance subadmin, staff) rejected with 403
      assert.equal(
        (await requestApp(app, 'POST', '/api/ai/chat', {
          headers: { Authorization: `Bearer ${attendanceToken}` },
          body: { message: 'Hello' },
        })).status,
        403
      );
      assert.equal(
        (await requestApp(app, 'POST', '/api/ai/chat', {
          headers: { Authorization: `Bearer ${staffToken}` },
          body: { message: 'Hello' },
        })).status,
        403
      );

      // 9. Unknown /api routes return structured JSON instead of HTML
      const notFoundRes = await requestApp(app, 'POST', '/api/unknown-route', {
        headers: { Authorization: `Bearer ${superToken}` },
        body: {},
      });
      assert.equal(notFoundRes.status, 404);
      assert.match(String(notFoundRes.headers['content-type']), /application\/json/i);
      assert.equal(notFoundRes.body.success, false);
    }
  );
});

test('Frontend Hygiene: api.ts guards Content-Type before JSON.parse and chatSessionStore avoids localStorage', () => {
  const apiTs = fs.readFileSync(path.resolve(__dirname, '../../adminside/src/api.ts'), 'utf8');
  assert.match(apiTs, /response\.headers\.get\('content-type'\)/);
  assert.match(apiTs, /JSON\.parse\(rawText\)/);
  assert.equal(/window\.location\.hostname === '\[::1\]'/.test(apiTs), true);

  const storeJs = fs.readFileSync(path.resolve(__dirname, '../../adminside/src/components/ai/chatSessionStore.js'), 'utf8');
  assert.equal(/localStorage\.setItem/.test(storeJs), false);
});
