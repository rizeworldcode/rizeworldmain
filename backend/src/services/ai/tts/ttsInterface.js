const TTS_INTERFACE_VERSION = 1;
const REQUIRED_TTS_METHODS = Object.freeze(['synthesize', 'getStatus']);

function createTtsError(statusCode, message, code = 'TTS_ERROR') {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.publicMessage = message;
  err.code = code;
  return err;
}

function assertValidTtsAdapter(adapter, providerName = 'unknown') {
  if (!adapter || typeof adapter !== 'object') {
    throw createTtsError(503, `TTS provider "${String(providerName)}" is not initialized.`, 'TTS_PROVIDER_INVALID');
  }
  for (const method of REQUIRED_TTS_METHODS) {
    if (typeof adapter[method] !== 'function') {
      throw createTtsError(
        503,
        `TTS provider "${String(providerName)}" does not implement "${method}".`,
        'TTS_PROVIDER_INVALID'
      );
    }
  }
  return adapter;
}

module.exports = {
  TTS_INTERFACE_VERSION,
  REQUIRED_TTS_METHODS,
  createTtsError,
  assertValidTtsAdapter,
};
