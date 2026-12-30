const { GoogleGenerativeAI } = require('@google/generative-ai');
const {
  createProviderError,
  normalizeHistoryEntries,
  normalizeProviderResponse,
} = require('../engine/providerInterface');

const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
const DEFAULT_TIMEOUT_MS = 25000;
const MIN_TIMEOUT_MS = 3000;
const MAX_TIMEOUT_MS = 60000;
const DEFAULT_MAX_OUTPUT_TOKENS = 1024;
const MIN_OUTPUT_TOKENS = 128;
const MAX_OUTPUT_TOKENS = 4096;
const MAX_TOOL_ROUNDS = 4;
const MAX_TOOL_CALLS_PER_TURN = 6;
const MAX_HISTORY_MESSAGES = 16;
const MAX_HISTORY_TEXT_LENGTH = 2000;

function getGeminiConfig() {
  const apiKey = String(process.env.GEMINI_API_KEY || '').trim();
  const model = String(process.env.GEMINI_MODEL || DEFAULT_MODEL).trim() || DEFAULT_MODEL;

  const rawTimeout = Number(process.env.AI_REQUEST_TIMEOUT_MS);
  const timeoutMs = Number.isFinite(rawTimeout)
    ? Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, Math.round(rawTimeout)))
    : DEFAULT_TIMEOUT_MS;

  const rawMaxTokens = Number(process.env.AI_MAX_OUTPUT_TOKENS);
  const maxOutputTokens = Number.isFinite(rawMaxTokens)
    ? Math.min(MAX_OUTPUT_TOKENS, Math.max(MIN_OUTPUT_TOKENS, Math.round(rawMaxTokens)))
    : DEFAULT_MAX_OUTPUT_TOKENS;

  return {
    apiKey,
    model,
    timeoutMs,
    maxOutputTokens,
  };
}

/**
 * Sanitize bounded chat history to clean Gemini Content entries ('user' | 'model').
 */
function sanitizeHistory(history = []) {
  const normalized = normalizeHistoryEntries(history, {
    maxMessages: MAX_HISTORY_MESSAGES,
    maxTextLength: MAX_HISTORY_TEXT_LENGTH,
  });

  const sanitized = normalized.map((entry) => ({
    role: entry.role,
    parts: [{ text: entry.text }],
  }));

  // Gemini chat history requires alternating turns starting with 'user' if non-empty
  while (sanitized.length > 0 && sanitized[0].role !== 'user') {
    sanitized.shift();
  }
  const alternating = [];
  for (const entry of sanitized) {
    if (alternating.length === 0 || alternating[alternating.length - 1].role !== entry.role) {
      alternating.push(entry);
    }
  }
  if (alternating.length > 0 && alternating[alternating.length - 1].role === 'user') {
    alternating.pop();
  }
  return alternating;
}

function mapProviderError(err) {
  if (err && err.statusCode && err.code) {
    return err;
  }

  const rawStatus = Number(err?.status || err?.statusCode || err?.response?.status);
  const msgLower = String(err?.message || '').toLowerCase();

  if (err?.name === 'AbortError' || msgLower.includes('timed out') || msgLower.includes('timeout')) {
    return createProviderError(504, 'AI assistant timed out while preparing the response. Please try again.', 'AI_TIMEOUT');
  }

  if (
    rawStatus === 429 ||
    msgLower.includes('429') ||
    msgLower.includes('quota') ||
    msgLower.includes('rate limit') ||
    msgLower.includes('resource_exhausted')
  ) {
    return createProviderError(429, 'AI service is temporarily busy due to rate limits. Please wait a moment and try again.', 'AI_RATE_LIMIT');
  }

  if (rawStatus === 401 || rawStatus === 403 || msgLower.includes('api key')) {
    return createProviderError(503, 'AI provider configuration error. Please contact the system administrator.', 'AI_CONFIG_ERROR');
  }

  if (
    rawStatus === 404 ||
    msgLower.includes('404 not found') ||
    msgLower.includes('no longer available') ||
    msgLower.includes('is not found for api version')
  ) {
    return createProviderError(
      503,
      'Configured AI model is unavailable. Please verify GEMINI_MODEL on the server.',
      'AI_MODEL_UNAVAILABLE'
    );
  }

  return createProviderError(502, 'Unable to reach AI assistant right now. Please try again later.', 'AI_UPSTREAM_ERROR');
}

function withTimeout(promise, timeoutMs) {
  let timer = null;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(createProviderError(504, 'AI assistant timed out while preparing the response. Please try again.', 'AI_TIMEOUT'));
    }, timeoutMs);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function createDefaultSdkClient(apiKey) {
  return new GoogleGenerativeAI(apiKey);
}

/**
 * Create a Gemini adapter implementing the RizeWorld AI Engine provider interface.
 * Supports dependency injection (`sdkClientFactory`) for isolated offline automated tests.
 */
function createGeminiAdapter({ sdkClientFactory = createDefaultSdkClient } = {}) {
  async function generateResponse({
    systemInstruction = '',
    message,
    history = [],
    functionDeclarations = [],
    onExecuteTool,
    timeoutMs: overrideTimeoutMs,
    maxOutputTokens: overrideMaxOutputTokens,
  }) {
    const config = getGeminiConfig();
    if (!config.apiKey) {
      throw createProviderError(503, 'AI assistant is not configured on this server.', 'AI_NOT_CONFIGURED');
    }

    const effectiveTimeoutMs = Number.isFinite(Number(overrideTimeoutMs))
      ? Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, Math.round(Number(overrideTimeoutMs))))
      : config.timeoutMs;

    const effectiveMaxOutputTokens = Number.isFinite(Number(overrideMaxOutputTokens))
      ? Math.min(MAX_OUTPUT_TOKENS, Math.max(MIN_OUTPUT_TOKENS, Math.round(Number(overrideMaxOutputTokens))))
      : config.maxOutputTokens;

    const sdk = sdkClientFactory(config.apiKey);
    const model = sdk.getGenerativeModel({
      model: config.model,
      systemInstruction,
      generationConfig: {
        temperature: 0.35,
        maxOutputTokens: effectiveMaxOutputTokens,
      },
      tools: functionDeclarations.length > 0 ? [{ functionDeclarations }] : undefined,
      toolConfig:
        functionDeclarations.length > 0
          ? { functionCallingConfig: { mode: 'AUTO' } }
          : undefined,
    });

    const sanitizedHistory = sanitizeHistory(history);
    const useExplicitGenerateContent = typeof model.generateContent === 'function';
    const chat = useExplicitGenerateContent ? null : model.startChat({ history: sanitizedHistory });
    const contents = useExplicitGenerateContent
      ? [...sanitizedHistory, { role: 'user', parts: [{ text: message }] }]
      : null;

    const toolsUsed = [];
    let totalCalls = 0;
    let pendingConfirmation = null;
    let clarificationNeeded = false;

    const runToolCalls = async (calls) => {
      const functionResponses = [];
      for (const call of calls) {
        totalCalls += 1;
        const toolName = String(call?.name || '').trim() || 'unknown';
        const callId =
          call?.id !== undefined && call?.id !== null && String(call.id) !== ''
            ? String(call.id)
            : undefined;

        if (totalCalls > MAX_TOOL_CALLS_PER_TURN) {
          const limitResp = {
            name: toolName,
            response: { ok: false, error: 'Tool call limit reached for a single message.' },
          };
          if (callId !== undefined) limitResp.id = callId;
          functionResponses.push({ functionResponse: limitResp });
          continue;
        }

        if (typeof onExecuteTool !== 'function') {
          const unavailableResp = {
            name: toolName,
            response: { ok: false, error: 'Tool execution is not enabled for this request.' },
          };
          if (callId !== undefined) unavailableResp.id = callId;
          functionResponses.push({ functionResponse: unavailableResp });
          continue;
        }

        const toolArgs = call?.args && typeof call.args === 'object' ? call.args : {};

        let toolResultPayload;
        try {
          const output = await onExecuteTool(toolName, toolArgs);
          toolsUsed.push({ name: toolName, status: 'ok' });
          if (output && typeof output === 'object' && (output.status === 'MISSING_FIELDS' || output.status === 'AMBIGUOUS')) {
            clarificationNeeded = true;
          }
          if (output && typeof output === 'object' && output.__pendingConfirmation) {
            const { __pendingConfirmation, ...modelSafeOutput } = output;
            pendingConfirmation = __pendingConfirmation;
            toolResultPayload = { ok: true, data: modelSafeOutput };
          } else {
            toolResultPayload = { ok: true, data: output };
          }
        } catch (toolErr) {
          toolsUsed.push({ name: toolName, status: 'rejected' });
          toolResultPayload = {
            ok: false,
            error: toolErr?.publicMessage || toolErr?.message || 'Tool execution is not permitted.',
          };
        }

        const fnResp = {
          name: toolName,
          response: toolResultPayload,
        };
        if (callId !== undefined) {
          fnResp.id = callId;
        }
        functionResponses.push({ functionResponse: fnResp });
      }
      return functionResponses;
    };

    try {
      let result = useExplicitGenerateContent
        ? await withTimeout(model.generateContent({ contents }), effectiveTimeoutMs)
        : await withTimeout(chat.sendMessage(message), effectiveTimeoutMs);

      for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
        const response = result?.response;
        const calls = typeof response?.functionCalls === 'function' ? response.functionCalls() : [];
        if (!Array.isArray(calls) || calls.length === 0) {
          const replyText = typeof response?.text === 'function' ? String(response.text() || '').trim() : '';
          return normalizeProviderResponse(
            {
              reply: replyText || 'I could not generate a response for that question. Please rephrase and try again.',
              toolsUsed,
              pendingConfirmation,
              clarificationNeeded,
              model: config.model,
              provider: 'gemini',
            },
            'gemini'
          );
        }

        const functionResponses = await runToolCalls(calls);

        if (useExplicitGenerateContent) {
          const candidateContent = response?.candidates?.[0]?.content;
          if (candidateContent && Array.isArray(candidateContent.parts) && candidateContent.parts.length > 0) {
            contents.push(candidateContent);
          } else {
            contents.push({
              role: 'model',
              parts: calls.map((c) => ({ functionCall: c })),
            });
          }
          contents.push({
            role: 'user',
            parts: functionResponses,
          });
          result = await withTimeout(model.generateContent({ contents }), effectiveTimeoutMs);
        } else {
          result = await withTimeout(chat.sendMessage(functionResponses), effectiveTimeoutMs);
        }
      }

      const finalResponse = result?.response;
      const finalCalls = typeof finalResponse?.functionCalls === 'function' ? finalResponse.functionCalls() : [];
      const finalText =
        (!Array.isArray(finalCalls) || finalCalls.length === 0) && typeof finalResponse?.text === 'function'
          ? String(finalResponse.text() || '').trim()
          : '';

      return normalizeProviderResponse(
        {
          reply: finalText || 'Requested business summary exceeded tool-call depth. Please ask a more specific question.',
          toolsUsed,
          pendingConfirmation,
          clarificationNeeded,
          model: config.model,
          provider: 'gemini',
        },
        'gemini'
      );
    } catch (err) {
      throw mapProviderError(err);
    }
  }

  async function generateAudioResponse({
    systemInstruction = '',
    audioBuffer,
    audioMimeType,
    languageHint = '',
    history = [],
    functionDeclarations = [],
    onExecuteTool,
    timeoutMs: overrideTimeoutMs,
    maxOutputTokens: overrideMaxOutputTokens,
  }) {
    if (!Buffer.isBuffer(audioBuffer) || audioBuffer.length === 0) {
      throw createProviderError(400, 'Audio recording buffer is required.', 'INVALID_AUDIO_INPUT');
    }
    if (!audioMimeType || typeof audioMimeType !== 'string') {
      throw createProviderError(400, 'Audio MIME type is required.', 'INVALID_AUDIO_INPUT');
    }

    const config = getGeminiConfig();
    if (!config.apiKey) {
      throw createProviderError(503, 'AI assistant is not configured on this server.', 'AI_NOT_CONFIGURED');
    }

    const effectiveTimeoutMs = Number.isFinite(Number(overrideTimeoutMs))
      ? Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, Math.round(Number(overrideTimeoutMs))))
      : config.timeoutMs;

    const effectiveMaxOutputTokens = Number.isFinite(Number(overrideMaxOutputTokens))
      ? Math.min(MAX_OUTPUT_TOKENS, Math.max(MIN_OUTPUT_TOKENS, Math.round(Number(overrideMaxOutputTokens))))
      : config.maxOutputTokens;

    const sdk = sdkClientFactory(config.apiKey);
    const model = sdk.getGenerativeModel({
      model: config.model,
      systemInstruction,
      generationConfig: {
        temperature: 0.35,
        maxOutputTokens: effectiveMaxOutputTokens,
      },
      tools: functionDeclarations.length > 0 ? [{ functionDeclarations }] : undefined,
      toolConfig:
        functionDeclarations.length > 0
          ? { functionCallingConfig: { mode: 'AUTO' } }
          : undefined,
    });

    if (typeof model.generateContent !== 'function') {
      throw createProviderError(503, 'Configured AI model does not support multimodal audio input.', 'AI_AUDIO_NOT_SUPPORTED');
    }

    const sanitizedHistory = sanitizeHistory(history);
    const base64Audio = audioBuffer.toString('base64');
    const audioPrompt = [
      'Listen carefully to the attached Indian admin voice recording. The speaker naturally mixes Hindi, Hinglish (Hindi words in Roman/Devanagari + English business terms), and Indian English.',
      'Common business vocabulary you may hear: RizeWorld, clients, company leads, salary sheet, staff/employees, attendance, clock in, clock out, advance, pending payments, revenue, wallet, transactions, today assigned work, delay work, hearings, costs, reels, posts, shoots, confirm, cancel.',
      'Examples of Hinglish phrasing: "aaj ka revenue batao", "Teeva ka pending kitna hai", "Vikash ki salary update karo", "salary sheet kholo", "haan confirm karo", "nahi cancel karo".',
      'Understand the full intent accurately—do not misinterpret Hindi words like "mera", "aaj", "kitna", "kholo", "dikhao", "karo" as unrelated English words.',
      languageHint ? `Preferred language hint: ${String(languageHint).slice(0, 20)}.` : '',
      'Respond concisely and directly to the request (calling the appropriate tools when needed). If the audio is genuinely silent or completely unintelligible, politely ask the admin to repeat their request.',
    ]
      .filter(Boolean)
      .join(' ');

    const contents = [
      ...sanitizedHistory,
      {
        role: 'user',
        parts: [
          {
            inlineData: {
              mimeType: audioMimeType,
              data: base64Audio,
            },
          },
          { text: audioPrompt },
        ],
      },
    ];

    const toolsUsed = [];
    let totalCalls = 0;
    let pendingConfirmation = null;
    let clarificationNeeded = false;

    const runToolCalls = async (calls) => {
      const functionResponses = [];
      for (const call of calls) {
        totalCalls += 1;
        const toolName = String(call?.name || '').trim() || 'unknown';
        const callId =
          call?.id !== undefined && call?.id !== null && String(call.id) !== ''
            ? String(call.id)
            : undefined;

        if (totalCalls > MAX_TOOL_CALLS_PER_TURN) {
          const limitResp = {
            name: toolName,
            response: { ok: false, error: 'Tool call limit reached for a single message.' },
          };
          if (callId !== undefined) limitResp.id = callId;
          functionResponses.push({ functionResponse: limitResp });
          continue;
        }

        if (typeof onExecuteTool !== 'function') {
          const unavailableResp = {
            name: toolName,
            response: { ok: false, error: 'Tool execution is not enabled for this request.' },
          };
          if (callId !== undefined) unavailableResp.id = callId;
          functionResponses.push({ functionResponse: unavailableResp });
          continue;
        }

        const toolArgs = call?.args && typeof call.args === 'object' ? call.args : {};

        let toolResultPayload;
        try {
          const output = await onExecuteTool(toolName, toolArgs);
          toolsUsed.push({ name: toolName, status: 'ok' });
          if (output && typeof output === 'object' && (output.status === 'MISSING_FIELDS' || output.status === 'AMBIGUOUS')) {
            clarificationNeeded = true;
          }
          if (output && typeof output === 'object' && output.__pendingConfirmation) {
            const { __pendingConfirmation, ...modelSafeOutput } = output;
            pendingConfirmation = __pendingConfirmation;
            toolResultPayload = { ok: true, data: modelSafeOutput };
          } else {
            toolResultPayload = { ok: true, data: output };
          }
        } catch (toolErr) {
          toolsUsed.push({ name: toolName, status: 'rejected' });
          toolResultPayload = {
            ok: false,
            error: toolErr?.publicMessage || toolErr?.message || 'Tool execution is not permitted.',
          };
        }

        const fnResp = {
          name: toolName,
          response: toolResultPayload,
        };
        if (callId !== undefined) {
          fnResp.id = callId;
        }
        functionResponses.push({ functionResponse: fnResp });
      }
      return functionResponses;
    };

    try {
      let result = await withTimeout(model.generateContent({ contents }), effectiveTimeoutMs);

      for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
        const response = result?.response;
        const calls = typeof response?.functionCalls === 'function' ? response.functionCalls() : [];
        if (!Array.isArray(calls) || calls.length === 0) {
          const replyText = typeof response?.text === 'function' ? String(response.text() || '').trim() : '';
          return normalizeProviderResponse(
            {
              reply: replyText || 'I could not hear a clear request in that recording. Please try again.',
              toolsUsed,
              pendingConfirmation,
              clarificationNeeded,
              detectedLanguage: languageHint || null,
              model: config.model,
              provider: 'gemini',
            },
            'gemini'
          );
        }

        const functionResponses = await runToolCalls(calls);
        const candidateContent = response?.candidates?.[0]?.content;
        if (candidateContent && Array.isArray(candidateContent.parts) && candidateContent.parts.length > 0) {
          contents.push(candidateContent);
        } else {
          contents.push({
            role: 'model',
            parts: calls.map((c) => ({ functionCall: c })),
          });
        }
        contents.push({
          role: 'user',
          parts: functionResponses,
        });
        result = await withTimeout(model.generateContent({ contents }), effectiveTimeoutMs);
      }

      const finalResponse = result?.response;
      const finalCalls = typeof finalResponse?.functionCalls === 'function' ? finalResponse.functionCalls() : [];
      const finalText =
        (!Array.isArray(finalCalls) || finalCalls.length === 0) && typeof finalResponse?.text === 'function'
          ? String(finalResponse.text() || '').trim()
          : '';

      return normalizeProviderResponse(
        {
          reply: finalText || 'Requested voice summary exceeded tool-call depth. Please ask a more specific question.',
          toolsUsed,
          pendingConfirmation,
          clarificationNeeded,
          detectedLanguage: languageHint || null,
          model: config.model,
          provider: 'gemini',
        },
        'gemini'
      );
    } catch (err) {
      throw mapProviderError(err);
    }
  }

  return {
    name: 'gemini',
    generateResponse,
    generateAudioResponse,
    getConfig: getGeminiConfig,
  };
}

const defaultGeminiAdapter = createGeminiAdapter();

module.exports = {
  MAX_TOOL_ROUNDS,
  MAX_TOOL_CALLS_PER_TURN,
  MAX_HISTORY_MESSAGES,
  getGeminiConfig,
  sanitizeHistory,
  mapProviderError,
  withTimeout,
  createGeminiAdapter,
  defaultGeminiAdapter,
};
