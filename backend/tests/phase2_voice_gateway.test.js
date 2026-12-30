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
const CompanyLead = require('../src/models/CompanyLead');
const cache = require('../src/utils/cache');
const { resetRateLimiters } = require('../src/middleware/rateLimiter');
const { signAuthToken } = require('../src/utils/jwtConfig');

const { createAiEngine } = require('../src/services/ai/engine/aiEngine');
const { createGeminiAdapter } = require('../src/services/ai/providers/geminiAdapter');
const { createVoiceInteractHandler } = require('../src/controllers/voiceController');
const { createVoiceRouter } = require('../src/routes/voiceRoutes');
const { createAiChatHandler } = require('../src/controllers/aiController');
const { createAiRouter } = require('../src/routes/aiRoutes');

function makeChain(val) {
  return {
    select() { return this; },
    lean: async () => val,
    then(r, e) { return Promise.resolve(val).then(r, e); },
  };
}

function makeFakeWebmBuffer(size = 128) {
  const buf = Buffer.alloc(size, 0x42);
  // EBML header for audio/webm
  buf[0] = 0x1a;
  buf[1] = 0x45;
  buf[2] = 0xdf;
  buf[3] = 0xa3;
  return buf;
}

function makeMultipartBody(fieldName, filename, mimeType, fileBuffer, extraFields = {}) {
  const boundary = '----RizeVoiceBoundary123456';
  const parts = [];

  for (const [k, v] of Object.entries(extraFields)) {
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`
      )
    );
  }

  if (fileBuffer !== null) {
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${fieldName}"; filename="${filename}"\r\nContent-Type: ${mimeType}\r\n\r\n`
      )
    );
    parts.push(fileBuffer);
    parts.push(Buffer.from('\r\n'));
  }

  parts.push(Buffer.from(`--${boundary}--\r\n`));
  return {
    boundary,
    body: Buffer.concat(parts),
  };
}

function sendRawRequest(port, path, { method = 'POST', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, path, method, headers }, (res) => {
      let raw = '';
      res.on('data', (chunk) => { raw += chunk; });
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, json: JSON.parse(raw) });
        } catch {
          resolve({ status: res.statusCode, text: raw });
        }
      });
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

function setupMockAuth() {
  const ids = {
    superAdmin: new mongoose.Types.ObjectId(),
    noPermAdmin: new mongoose.Types.ObjectId(),
    staffUser: new mongoose.Types.ObjectId(),
  };

  const origAdminFindById = Admin.findById;
  const origStaffFindById = Staff.findById;

  Admin.findById = (id) => {
    const sid = String(id);
    if (sid === String(ids.superAdmin)) {
      return makeChain({ _id: ids.superAdmin, name: 'Super', email: 'super@rize.in', role: 'superadmin', permissions: ['all'], isActive: true });
    }
    if (sid === String(ids.noPermAdmin)) {
      return makeChain({ _id: ids.noPermAdmin, name: 'Limited', email: 'limited@rize.in', role: 'subadmin', permissions: ['blogs'], isActive: true });
    }
    return makeChain(null);
  };

  Staff.findById = (id) => {
    if (String(id) === String(ids.staffUser)) {
      return makeChain({ _id: ids.staffUser, name: 'Staff', employeeId: 'EMP1', role: 'staff', isRemoved: false });
    }
    return makeChain(null);
  };

  return {
    ids,
    tokens: {
      superAdmin: signAuthToken({ id: ids.superAdmin, role: 'admin' }),
      noPermAdmin: signAuthToken({ id: ids.noPermAdmin, role: 'admin' }),
      staffUser: signAuthToken({ id: ids.staffUser, role: 'student' }),
    },
    restore() {
      Admin.findById = origAdminFindById;
      Staff.findById = origStaffFindById;
    },
  };
}

test('Phase 2 Voice Gateway: Auth, RBAC, Validation, Rate Limiting, Memory-Only Audio, Gemini Audio + CRM Confirmation', async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'AIzaSyPhase2VoiceSecretKey99999';

  cache.clear();
  resetRateLimiters();
  const authMock = setupMockAuth();

  const origClientFind = Client.find;
  const origOldClientFind = OldClient.find;
  const origLeadFindOne = CompanyLead.findOne;
  Client.find = () => makeChain([]);
  OldClient.find = () => makeChain([]);
  CompanyLead.findOne = () => makeChain(null);

  let capturedInlineAudio = null;
  let capturedContentsHistoryLen = 0;

  const geminiAdapter = createGeminiAdapter({
    sdkClientFactory: () => ({
      getGenerativeModel: () => ({
        async generateContent({ contents }) {
          capturedContentsHistoryLen = contents.length;
          const userParts = contents[contents.length - 1]?.parts || [];
          const inlinePart = userParts.find((p) => p.inlineData);
          if (inlinePart) {
            capturedInlineAudio = inlinePart.inlineData;
            // Trigger CRM create proposal tool to verify explicit confirmation still required
            const callObj = {
              name: 'proposeCreateCompanyLead',
              args: { name: 'Voice Lead', phoneNumber: '9876543210' },
              id: 'voice_call_1',
            };
            return {
              response: {
                candidates: [{ content: { role: 'model', parts: [{ functionCall: callObj }] } }],
                functionCalls: () => [callObj],
              },
            };
          }

          // Verify __pendingConfirmation stripped
          const fnResp = userParts[0]?.functionResponse?.response;
          assert.equal('__pendingConfirmation' in (fnResp?.data || {}), false);

          return {
            response: {
              functionCalls: () => [],
              text: () => 'Lead preview ready. Please click Confirm Create.',
            },
          };
        },
      }),
    }),
  });

  const engine = createAiEngine({ providers: { gemini: geminiAdapter } });
  const voiceController = { interact: createVoiceInteractHandler({ engine }) };
  const voiceRouter = createVoiceRouter({ controller: voiceController, rateLimitMax: 20, rateLimitWindowMs: 60000 });
  const aiController = { chat: createAiChatHandler({ engine }) };
  const aiRouter = createAiRouter({ controller: aiController, rateLimitMax: 10, rateLimitWindowMs: 60000 });

  const app = express();
  app.use(express.json());
  app.use('/api/voice', voiceRouter);
  app.use('/api/ai', aiRouter);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    const validAudio = makeFakeWebmBuffer(256);

    // 1. Unauthorized rejected (401)
    const mp1 = makeMultipartBody('audio', 'v.webm', 'audio/webm', validAudio);
    const rUnauth = await sendRawRequest(port, '/api/voice/interact', {
      headers: { 'Content-Type': `multipart/form-data; boundary=${mp1.boundary}`, 'Content-Length': mp1.body.length },
      body: mp1.body,
    });
    assert.equal(rUnauth.status, 401);

    // 2. Non-admin (staff) & unauthorized sub-admin rejected (403)
    const rStaff = await sendRawRequest(port, '/api/voice/interact', {
      headers: {
        Authorization: `Bearer ${authMock.tokens.staffUser}`,
        'Content-Type': `multipart/form-data; boundary=${mp1.boundary}`,
        'Content-Length': mp1.body.length,
      },
      body: mp1.body,
    });
    assert.equal(rStaff.status, 403);

    const rNoPerm = await sendRawRequest(port, '/api/voice/interact', {
      headers: {
        Authorization: `Bearer ${authMock.tokens.noPermAdmin}`,
        'Content-Type': `multipart/form-data; boundary=${mp1.boundary}`,
        'Content-Length': mp1.body.length,
      },
      body: mp1.body,
    });
    assert.equal(rNoPerm.status, 403);

    // 3. Missing audio rejected (400)
    const mpMissing = makeMultipartBody('audio', '', '', null, { languageHint: 'en-IN' });
    const rMissing = await sendRawRequest(port, '/api/voice/interact', {
      headers: {
        Authorization: `Bearer ${authMock.tokens.superAdmin}`,
        'Content-Type': `multipart/form-data; boundary=${mpMissing.boundary}`,
        'Content-Length': mpMissing.body.length,
      },
      body: mpMissing.body,
    });
    assert.equal(rMissing.status, 400);

    // 4. Empty audio rejected (400)
    const mpEmpty = makeMultipartBody('audio', 'empty.webm', 'audio/webm', Buffer.alloc(0));
    const rEmpty = await sendRawRequest(port, '/api/voice/interact', {
      headers: {
        Authorization: `Bearer ${authMock.tokens.superAdmin}`,
        'Content-Type': `multipart/form-data; boundary=${mpEmpty.boundary}`,
        'Content-Length': mpEmpty.body.length,
      },
      body: mpEmpty.body,
    });
    assert.equal(rEmpty.status, 400);

    // 5. Unsupported MIME rejected (400)
    const mpBadMime = makeMultipartBody('audio', 'bad.txt', 'text/plain', Buffer.from('hello world this is text'));
    const rBadMime = await sendRawRequest(port, '/api/voice/interact', {
      headers: {
        Authorization: `Bearer ${authMock.tokens.superAdmin}`,
        'Content-Type': `multipart/form-data; boundary=${mpBadMime.boundary}`,
        'Content-Length': mpBadMime.body.length,
      },
      body: mpBadMime.body,
    });
    assert.equal(rBadMime.status, 400);

    // 6. Malformed audio signature rejected (spoofed audio/webm) (400)
    const mpSpoof = makeMultipartBody('audio', 'spoof.webm', 'audio/webm', Buffer.from('<html>not real webm audio</html>000000000000'));
    const rSpoof = await sendRawRequest(port, '/api/voice/interact', {
      headers: {
        Authorization: `Bearer ${authMock.tokens.superAdmin}`,
        'Content-Type': `multipart/form-data; boundary=${mpSpoof.boundary}`,
        'Content-Length': mpSpoof.body.length,
      },
      body: mpSpoof.body,
    });
    assert.equal(rSpoof.status, 400);

    // 7. Valid audio reaches Gemini adapter with inlineData + preserves CRM confirmation (200)
    const mpValid = makeMultipartBody('audio', 'voice.webm', 'audio/webm;codecs=opus', validAudio, {
      languageHint: 'en-IN',
      history: JSON.stringify([{ role: 'user', text: 'Hi' }, { role: 'model', text: 'Hello!' }]),
    });
    const rValid = await sendRawRequest(port, '/api/voice/interact', {
      headers: {
        Authorization: `Bearer ${authMock.tokens.superAdmin}`,
        'Content-Type': `multipart/form-data; boundary=${mpValid.boundary}`,
        'Content-Length': mpValid.body.length,
      },
      body: mpValid.body,
    });
    assert.equal(rValid.status, 200);
    assert.equal(rValid.json.success, true);
    assert.equal(capturedInlineAudio?.mimeType, 'audio/webm');
    assert.equal(capturedInlineAudio?.data, validAudio.toString('base64'));
    assert.equal(capturedContentsHistoryLen >= 3, true);
    assert.equal(rValid.json.data.readOnly, false);
    assert.ok(rValid.json.data.pendingConfirmation?.confirmationId);

    // 8. Oversized audio (>10 MB) rejected (413)
    const bigAudio = makeFakeWebmBuffer(10 * 1024 * 1024 + 512);
    const mpBig = makeMultipartBody('audio', 'big.webm', 'audio/webm', bigAudio);
    const rBig = await sendRawRequest(port, '/api/voice/interact', {
      headers: {
        Authorization: `Bearer ${authMock.tokens.superAdmin}`,
        'Content-Type': `multipart/form-data; boundary=${mpBig.boundary}`,
        'Content-Length': mpBig.body.length,
      },
      body: mpBig.body,
    });
    assert.equal(rBig.status, 413);

    // 9. Existing text chat /api/ai/chat remains backward-compatible
    const textChatBody = JSON.stringify({ message: 'Open Client Management', history: [] });
    const rTextChat = await sendRawRequest(port, '/api/ai/chat', {
      headers: {
        Authorization: `Bearer ${authMock.tokens.superAdmin}`,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(textChatBody),
      },
      body: textChatBody,
    });
    assert.equal(rTextChat.status, 200);
    assert.equal(rTextChat.json.data.action?.target, 'CLIENTS');
  } finally {
    server.close();
    authMock.restore();
    Client.find = origClientFind;
    OldClient.find = origOldClientFind;
    CompanyLead.findOne = origLeadFindOne;
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevKey;
  }
});

test('Phase 2 Voice Gateway: Rate limiting (429), in-memory buffer release, and safe provider error masking', async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'AIzaSySecretKeyDoNotLeak88888';

  cache.clear();
  resetRateLimiters();
  const authMock = setupMockAuth();

  const failingGeminiAdapter = createGeminiAdapter({
    sdkClientFactory: () => ({
      getGenerativeModel: () => ({
        async generateContent() {
          const err = new Error('Invalid API key AIzaSySecretKeyDoNotLeak88888');
          err.status = 403;
          throw err;
        },
      }),
    }),
  });

  const engine = createAiEngine({ providers: { gemini: failingGeminiAdapter } });
  const voiceHandler = createVoiceInteractHandler({ engine });

  // Verify req.file.buffer is nulled after processing (memory-only)
  const fakeReq = {
    body: {},
    file: { mimetype: 'audio/webm', buffer: makeFakeWebmBuffer(128) },
    user: { _id: authMock.ids.superAdmin },
    role: 'admin',
    adminRole: 'superadmin',
    permissions: ['all'],
  };
  let capturedResStatus = 0;
  let capturedResBody = null;
  const fakeRes = {
    status(s) { capturedResStatus = s; return this; },
    json(b) { capturedResBody = b; return this; },
  };
  await voiceHandler(fakeReq, fakeRes);
  assert.equal(capturedResStatus, 503);
  assert.equal(capturedResBody.success, false);
  assert.equal(capturedResBody.message.includes('AIzaSySecretKeyDoNotLeak88888'), false);
  assert.equal(fakeReq.file.buffer, null);

  // Verify per-admin rate limiting (429)
  const app = express();
  app.use('/api/voice', createVoiceRouter({
    controller: { interact: voiceHandler },
    rateLimitMax: 1,
    rateLimitWindowMs: 60000,
  }));
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    const mp = makeMultipartBody('audio', 'v.webm', 'audio/webm', makeFakeWebmBuffer(128));
    const r1 = await sendRawRequest(port, '/api/voice/interact', {
      headers: {
        Authorization: `Bearer ${authMock.tokens.superAdmin}`,
        'Content-Type': `multipart/form-data; boundary=${mp.boundary}`,
        'Content-Length': mp.body.length,
      },
      body: mp.body,
    });
    assert.equal(r1.status, 503); // Reached handler (provider failed safely)

    const r2 = await sendRawRequest(port, '/api/voice/interact', {
      headers: {
        Authorization: `Bearer ${authMock.tokens.superAdmin}`,
        'Content-Type': `multipart/form-data; boundary=${mp.boundary}`,
        'Content-Length': mp.body.length,
      },
      body: mp.body,
    });
    assert.equal(r2.status, 429);
  } finally {
    server.close();
    authMock.restore();
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevKey;
  }
});
