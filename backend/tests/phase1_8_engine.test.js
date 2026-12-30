const test = require('node:test');
const assert = require('node:assert/strict');

const Client = require('../src/models/Client');
const OldClient = require('../src/models/OldClient');
const CompanyLead = require('../src/models/CompanyLead');

const {
  PROVIDER_INTERFACE_VERSION,
  assertValidProviderAdapter,
  normalizeHistoryEntries,
  normalizeProviderResponse,
} = require('../src/services/ai/engine/providerInterface');
const {
  DEFAULT_AI_PROVIDER,
  getConfiguredProviderName,
  createAiEngine,
} = require('../src/services/ai/engine/aiEngine');
const {
  createGeminiAdapter,
  sanitizeHistory,
} = require('../src/services/ai/providers/geminiAdapter');
const {
  createGeminiProvider,
} = require('../src/services/ai/geminiProvider');

function makeChain(val) {
  return {
    select() { return this; },
    lean: async () => val,
    then(r, e) { return Promise.resolve(val).then(r, e); },
  };
}

test('Provider Interface: validates adapter contract and rejects invalid adapters', () => {
  assert.equal(PROVIDER_INTERFACE_VERSION, 1);
  assert.throws(() => assertValidProviderAdapter(null, 'bad'), /not properly initialized/i);
  assert.throws(() => assertValidProviderAdapter({}, 'bad'), /does not implement "generateResponse"/i);

  const geminiAdapter = createGeminiAdapter();
  assert.equal(assertValidProviderAdapter(geminiAdapter, 'gemini'), geminiAdapter);
  assert.equal(geminiAdapter.name, 'gemini');
  assert.equal(typeof geminiAdapter.generateResponse, 'function');

  const normalized = normalizeProviderResponse({ reply: 'Hello', toolsUsed: [{ name: 't1', status: 'ok' }] }, 'gemini');
  assert.deepEqual(normalized, {
    reply: 'Hello',
    toolsUsed: [{ name: 't1', status: 'ok' }],
    pendingConfirmation: null,
    clarificationNeeded: false,
    action: null,
    model: null,
    provider: 'gemini',
  });
});

test('AI Engine: defaults to gemini, delegates to configured provider, and rejects unknown providers safely', async () => {
  const prevProvider = process.env.AI_PROVIDER;
  delete process.env.AI_PROVIDER;

  try {
    assert.equal(getConfiguredProviderName(), DEFAULT_AI_PROVIDER);

    let customCalled = false;
    const customAdapter = {
      name: 'mock-next-gen',
      async generateResponse({ message }) {
        customCalled = true;
        return {
          reply: `Custom adapter reply for: ${message}`,
          toolsUsed: [],
        };
      },
    };

    const engine = createAiEngine({
      providers: { 'mock-next-gen': customAdapter },
    });

    const actor = { userId: 'admin-1', role: 'admin', adminRole: 'superadmin', permissions: ['all'] };

    process.env.AI_PROVIDER = 'mock-next-gen';
    const customRes = await engine.processAdminRequest({
      message: 'Hello JARVIS',
      history: [],
      actor,
    });
    assert.equal(customCalled, true);
    assert.equal(customRes.reply, 'Custom adapter reply for: Hello JARVIS');
    assert.equal(customRes.intent, 'GENERAL_CONVERSATION');
    assert.equal(customRes.readOnly, true);

    process.env.AI_PROVIDER = 'unknown-vendor';
    await assert.rejects(
      () => engine.processAdminRequest({ message: 'Hello', history: [], actor }),
      (err) => err.statusCode === 503 && err.code === 'AI_PROVIDER_NOT_SUPPORTED'
    );
  } finally {
    if (prevProvider === undefined) {
      delete process.env.AI_PROVIDER;
    } else {
      process.env.AI_PROVIDER = prevProvider;
    }
  }
});

test('AI Engine: executes allowlisted tools with RBAC and enforces explicit CRM confirmation', async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-engine-key-secret-value';

  const origClientFind = Client.find;
  const origOldClientFind = OldClient.find;
  const origLeadFindOne = CompanyLead.findOne;
  Client.find = () => makeChain([]);
  OldClient.find = () => makeChain([]);
  CompanyLead.findOne = () => makeChain(null);

  try {
    let round = 0;
    const geminiAdapter = createGeminiAdapter({
      sdkClientFactory: () => ({
        getGenerativeModel: () => ({
          async generateContent({ contents }) {
            round += 1;
            if (round === 1) {
              const callObj = { name: 'getClientSummary', args: { limit: 5 }, id: 'call_1' };
              return {
                response: {
                  candidates: [{ content: { role: 'model', parts: [{ functionCall: callObj }] } }],
                  functionCalls: () => [callObj],
                },
              };
            }
            if (round === 2) {
              const crmCall = {
                name: 'proposeCreateCompanyLead',
                args: { name: 'Rohan Sharma', phoneNumber: '9876543210' },
                id: 'call_2',
              };
              return {
                response: {
                  candidates: [{ content: { role: 'model', parts: [{ functionCall: crmCall }] } }],
                  functionCalls: () => [crmCall],
                },
              };
            }
            // Ensure __pendingConfirmation never leaks into model contents
            const lastParts = contents[contents.length - 1].parts;
            assert.equal('__pendingConfirmation' in (lastParts[0].functionResponse.response.data || {}), false);
            return {
              response: {
                functionCalls: () => [],
                text: () => 'Please click Confirm Create to save Rohan Sharma.',
              },
            };
          },
        }),
      }),
    });

    const engine = createAiEngine({ providers: { gemini: geminiAdapter } });
    const superAdmin = { userId: 'u1', role: 'admin', adminRole: 'superadmin', permissions: ['all'] };

    const res = await engine.processAdminRequest({
      message: 'Check clients and add lead Rohan Sharma 9876543210',
      history: [
        { role: 'user', text: 'Hi' },
        { role: 'model', text: 'Hello!' },
      ],
      actor: superAdmin,
      providerName: 'gemini',
    });

    assert.equal(res.readOnly, false);
    assert.equal(res.intent, 'CRM_CREATE');
    assert.ok(res.pendingConfirmation?.confirmationId);
    assert.equal(res.pendingConfirmation?.operation, 'CRM_CREATE_LEAD');
    assert.deepEqual(res.toolsUsed, [
      { name: 'getClientSummary', status: 'ok' },
      { name: 'proposeCreateCompanyLead', status: 'ok' },
    ]);

    // Sub-admin without permissions is rejected
    const noPermAdmin = { userId: 'u2', role: 'admin', adminRole: 'subadmin', permissions: [] };
    await assert.rejects(
      () => engine.processAdminRequest({ message: 'Hello', history: [], actor: noPermAdmin, providerName: 'gemini' }),
      (err) => err.statusCode === 403
    );
  } finally {
    Client.find = origClientFind;
    OldClient.find = origOldClientFind;
    CompanyLead.findOne = origLeadFindOne;
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevKey;
  }
});

test('Gemini Adapter & Backward Compatibility: masks secrets in errors, preserves generateBusinessReply & history', async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'AIzaSySuperSecretNeverExpose12345';

  try {
    const failingProvider = createGeminiProvider({
      sdkClientFactory: () => ({
        getGenerativeModel: () => ({
          async generateContent() {
            const err = new Error('API key AIzaSySuperSecretNeverExpose12345 is invalid');
            err.status = 403;
            throw err;
          },
        }),
      }),
    });

    await assert.rejects(
      () => failingProvider.generateBusinessReply({ message: 'Hi', history: [] }),
      (err) => {
        assert.equal(err.statusCode, 503);
        assert.equal(err.code, 'AI_CONFIG_ERROR');
        assert.equal(err.message.includes('AIzaSySuperSecretNeverExpose12345'), false);
        return true;
      }
    );

    // History normalization compatibility
    const normalized = normalizeHistoryEntries([
      { role: 'model', text: 'Welcome' },
      { role: 'user', text: 'Show revenue' },
      { role: 'assistant', content: 'Revenue is ₹10,000' },
    ]);
    assert.equal(normalized.length, 3);
    assert.equal(normalized[2].role, 'model');

    const geminiHist = sanitizeHistory([
      { role: 'model', text: 'Leading model turn should be stripped' },
      { role: 'user', text: 'First question' },
      { role: 'model', text: 'First answer' },
      { role: 'user', text: 'Trailing user turn should be stripped' },
    ]);
    assert.deepEqual(geminiHist, [
      { role: 'user', parts: [{ text: 'First question' }] },
      { role: 'model', parts: [{ text: 'First answer' }] },
    ]);
  } finally {
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevKey;
  }
});
