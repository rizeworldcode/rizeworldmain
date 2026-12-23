const test = require('node:test');
const assert = require('node:assert/strict');
const Client = require('../src/models/Client');
const OldClient = require('../src/models/OldClient');
const { executeAllowlistedTool, getAllowedFunctionDeclarations } = require('../src/services/ai/aiToolRegistry');
const { createGeminiProvider } = require('../src/services/ai/geminiProvider');

function makeChain(val) {
  return {
    select() { return this; },
    lean: async () => val,
    then(r, e) { return Promise.resolve(val).then(r, e); },
  };
}

test('Phase 1.7.1 Explicit generateContent Flow: preserves candidates[0].content (thoughtSignature, id) and sends functionResponse as role=user', async () => {
  process.env.GEMINI_API_KEY = 'test-explicit-generate-content-key';

  const origClientFind = Client.find;
  const origOldClientFind = OldClient.find;
  Client.find = () => makeChain([]);
  OldClient.find = () => makeChain([]);

  try {
    const capturedRequests = [];
    let startChatCalled = false;

    const provider = createGeminiProvider({
      sdkClientFactory: () => ({
        getGenerativeModel: () => ({
          startChat() {
            startChatCalled = true;
            throw new Error('startChat must not be called when generateContent is supported');
          },
          async generateContent({ contents }) {
            // Deep clone snapshot to verify turn-by-turn payloads
            capturedRequests.push(JSON.parse(JSON.stringify(contents)));

            if (capturedRequests.length === 1) {
              const callObj = {
                name: 'getClientSummary',
                args: { limit: 10 },
                id: 'call_sig_9001',
              };
              const candidateContent = {
                role: 'model',
                parts: [
                  {
                    functionCall: callObj,
                    thoughtSignature: 'EqQBC_mock_thought_signature_12345',
                  },
                ],
              };
              return {
                response: {
                  candidates: [{ content: candidateContent, finishReason: 'STOP' }],
                  functionCalls: () => [callObj],
                  text: () => '',
                },
              };
            }

            return {
              response: {
                candidates: [{ content: { role: 'model', parts: [{ text: 'Currently there are 0 clients in your admin panel.' }] } }],
                functionCalls: () => [],
                text: () => 'Currently there are 0 clients in your admin panel.',
              },
            };
          },
        }),
      }),
    });

    const actor = { userId: 'u1', role: 'admin', adminRole: 'superadmin', permissions: ['all'] };
    const decls = getAllowedFunctionDeclarations(actor);

    const res = await provider.generateBusinessReply({
      message: 'Admin Panel mein kitne clients hain?',
      history: [
        { role: 'user', text: 'Hello' },
        { role: 'model', text: 'Hi! How can I help?' },
      ],
      functionDeclarations: decls,
      onExecuteTool: (name, args) => executeAllowlistedTool(name, args, actor),
    });

    assert.equal(startChatCalled, false);
    assert.equal(capturedRequests.length, 2);

    // Turn 1 contents: sanitized history + current user message
    assert.equal(capturedRequests[0].length, 3);
    assert.deepEqual(capturedRequests[0][2], {
      role: 'user',
      parts: [{ text: 'Admin Panel mein kitne clients hain?' }],
    });

    // Turn 2 contents: includes verbatim model candidate content (with thoughtSignature & id) + role='user' functionResponse
    const turn2 = capturedRequests[1];
    assert.equal(turn2.length, 5);
    assert.equal(turn2[3].role, 'model');
    assert.equal(turn2[3].parts[0].thoughtSignature, 'EqQBC_mock_thought_signature_12345');
    assert.equal(turn2[3].parts[0].functionCall.id, 'call_sig_9001');

    assert.equal(turn2[4].role, 'user');
    assert.notEqual(turn2[4].role, 'function');
    assert.equal(turn2[4].parts[0].functionResponse.name, 'getClientSummary');
    assert.equal(turn2[4].parts[0].functionResponse.id, 'call_sig_9001');
    assert.deepEqual(turn2[4].parts[0].functionResponse.response, {
      ok: true,
      data: {
        matchedCount: 0,
        aggregateTotalAmount: 0,
        aggregateNetPaid: 0,
        aggregatePendingAmount: 0,
        clients: [],
      },
    });

    assert.equal(res.reply, 'Currently there are 0 clients in your admin panel.');
    assert.deepEqual(res.toolsUsed, [{ name: 'getClientSummary', status: 'ok' }]);
  } finally {
    Client.find = origClientFind;
    OldClient.find = origOldClientFind;
  }
});

test('Phase 1.7.1 Multi-Round Tool Loop & Confirmation Secret Stripping on generateContent path', async () => {
  process.env.GEMINI_API_KEY = 'test-explicit-generate-content-key';
  let roundCounter = 0;
  const seenRoles = [];

  const provider = createGeminiProvider({
    sdkClientFactory: () => ({
      getGenerativeModel: () => ({
        async generateContent({ contents }) {
          roundCounter += 1;
          for (const c of contents) seenRoles.push(c.role);

          if (roundCounter === 1) {
            const c1 = { name: 'getClientSummary', args: {}, id: 'call_r1' };
            return {
              response: {
                candidates: [{ content: { role: 'model', parts: [{ functionCall: c1, thoughtSignature: 'sig1' }] } }],
                functionCalls: () => [c1],
              },
            };
          }
          if (roundCounter === 2) {
            const c2 = { name: 'proposeCreateCompanyLead', args: { name: 'Test', phoneNumber: '9999999999' }, id: 'call_r2' };
            return {
              response: {
                candidates: [{ content: { role: 'model', parts: [{ functionCall: c2, thoughtSignature: 'sig2' }] } }],
                functionCalls: () => [c2],
              },
            };
          }

          // Verify __pendingConfirmation was stripped before reaching Gemini
          const lastUserParts = contents[contents.length - 1].parts;
          const payloadSentToGemini = lastUserParts[0].functionResponse.response;
          assert.equal('__pendingConfirmation' in (payloadSentToGemini.data || {}), false);

          return {
            response: {
              functionCalls: () => [],
              text: () => 'Please review the preview card to confirm.',
            },
          };
        },
      }),
    }),
  });

  const result = await provider.generateBusinessReply({
    message: 'Check clients and preview lead',
    history: [],
    functionDeclarations: [],
    onExecuteTool: async (name) => {
      if (name === 'getClientSummary') return { matchedCount: 0, clients: [] };
      return {
        status: 'PENDING_CONFIRMATION',
        __pendingConfirmation: { confirmationId: 'secret-conf-id-123', operation: 'CRM_CREATE_LEAD' },
      };
    },
  });

  assert.equal(roundCounter, 3);
  assert.equal(seenRoles.includes('function'), false);
  assert.equal(result.pendingConfirmation?.confirmationId, 'secret-conf-id-123');
  assert.equal(result.reply, 'Please review the preview card to confirm.');
});
