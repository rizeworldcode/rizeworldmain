const { SYSTEM_INSTRUCTION } = require('./engine/aiEngine');
const {
  MAX_TOOL_ROUNDS,
  MAX_TOOL_CALLS_PER_TURN,
  MAX_HISTORY_MESSAGES,
  getGeminiConfig,
  sanitizeHistory,
  createGeminiAdapter,
} = require('./providers/geminiAdapter');

/**
 * Backward-compatible facade for `createGeminiProvider`.
 * Delegates to `createGeminiAdapter` while preserving the `generateBusinessReply` signature
 * and `SYSTEM_INSTRUCTION` default used by existing callers and automated tests.
 */
function createGeminiProvider({ sdkClientFactory } = {}) {
  const adapter = createGeminiAdapter({ sdkClientFactory });

  async function generateBusinessReply({
    message,
    history = [],
    functionDeclarations = [],
    onExecuteTool,
    systemInstruction = SYSTEM_INSTRUCTION,
    timeoutMs,
    maxOutputTokens,
  }) {
    const result = await adapter.generateResponse({
      systemInstruction,
      message,
      history,
      functionDeclarations,
      onExecuteTool,
      timeoutMs,
      maxOutputTokens,
    });

    return {
      reply: result.reply,
      toolsUsed: result.toolsUsed,
      pendingConfirmation: result.pendingConfirmation,
      clarificationNeeded: result.clarificationNeeded,
      model: result.model,
    };
  }

  return {
    generateBusinessReply,
    getGeminiConfig: adapter.getConfig,
  };
}

const defaultProvider = createGeminiProvider();

module.exports = {
  SYSTEM_INSTRUCTION,
  MAX_TOOL_ROUNDS,
  MAX_TOOL_CALLS_PER_TURN,
  MAX_HISTORY_MESSAGES,
  getGeminiConfig,
  sanitizeHistory,
  createGeminiProvider,
  generateBusinessReply: defaultProvider.generateBusinessReply,
};
