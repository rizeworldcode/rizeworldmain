const PROVIDER_INTERFACE_VERSION = 1;
const REQUIRED_PROVIDER_METHODS = Object.freeze(['generateResponse']);

const DEFAULT_MAX_HISTORY_MESSAGES = 16;
const DEFAULT_MAX_HISTORY_TEXT_LENGTH = 2000;

function createProviderError(statusCode, message, code = 'AI_PROVIDER_ERROR') {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

/**
 * Validate that a provider adapter implements the minimal RizeWorld AI provider contract.
 * Keeps the engine decoupled from any vendor SDK types.
 */
function assertValidProviderAdapter(adapter, providerName = 'unknown') {
  if (!adapter || typeof adapter !== 'object') {
    throw createProviderError(
      503,
      `AI provider "${String(providerName)}" is not properly initialized.`,
      'AI_PROVIDER_INVALID'
    );
  }

  for (const methodName of REQUIRED_PROVIDER_METHODS) {
    if (typeof adapter[methodName] !== 'function') {
      throw createProviderError(
        503,
        `AI provider "${String(providerName)}" does not implement "${methodName}".`,
        'AI_PROVIDER_INVALID'
      );
    }
  }

  return adapter;
}

/**
 * Normalize bounded conversation history into provider-agnostic entries:
 * [{ role: 'user' | 'model', text: string }]
 */
function normalizeHistoryEntries(
  history = [],
  {
    maxMessages = DEFAULT_MAX_HISTORY_MESSAGES,
    maxTextLength = DEFAULT_MAX_HISTORY_TEXT_LENGTH,
  } = {}
) {
  if (!Array.isArray(history)) return [];
  const trimmed = history.slice(-maxMessages);
  const normalized = [];

  for (const item of trimmed) {
    if (!item || typeof item !== 'object') continue;
    const role = item.role === 'model' || item.role === 'assistant' ? 'model' : 'user';
    const rawText =
      typeof item.text === 'string'
        ? item.text
        : typeof item.content === 'string'
          ? item.content
          : '';
    const text = rawText.trim().slice(0, maxTextLength);
    if (!text) continue;
    normalized.push({ role, text });
  }

  return normalized;
}

/**
 * Normalize a provider adapter response into the standard RizeWorld AI Engine format.
 */
function normalizeProviderResponse(raw = {}, fallbackProvider = 'unknown') {
  const toolsUsed = Array.isArray(raw.toolsUsed)
    ? raw.toolsUsed
        .filter((t) => t && typeof t.name === 'string')
        .map((t) => ({
          name: t.name,
          status: t.status === 'rejected' ? 'rejected' : 'ok',
        }))
    : [];

  const normalized = {
    reply: typeof raw.reply === 'string' ? raw.reply : '',
    toolsUsed,
    pendingConfirmation: raw.pendingConfirmation || null,
    clarificationNeeded: Boolean(raw.clarificationNeeded),
    action: raw.action !== undefined ? raw.action : null,
    model: typeof raw.model === 'string' ? raw.model : null,
    provider: typeof raw.provider === 'string' ? raw.provider : fallbackProvider,
  };

  if (typeof raw.detectedLanguage === 'string' && raw.detectedLanguage.trim()) {
    normalized.detectedLanguage = raw.detectedLanguage.trim();
  }

  return normalized;
}

function supportsAudioInput(adapter) {
  return Boolean(adapter && typeof adapter.generateAudioResponse === 'function');
}

module.exports = {
  PROVIDER_INTERFACE_VERSION,
  REQUIRED_PROVIDER_METHODS,
  DEFAULT_MAX_HISTORY_MESSAGES,
  DEFAULT_MAX_HISTORY_TEXT_LENGTH,
  createProviderError,
  assertValidProviderAdapter,
  normalizeHistoryEntries,
  normalizeProviderResponse,
  supportsAudioInput,
};
