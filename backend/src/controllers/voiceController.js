const crypto = require('crypto');
const { defaultAiEngine } = require('../services/ai/engine/aiEngine');
const { validateUploadedAudioFile } = require('../services/ai/voice/audioValidation');
const { defaultPiperTtsAdapter } = require('../services/ai/tts/piperTtsAdapter');
const { defaultElevenLabsTtsAdapter } = require('../services/ai/tts/elevenLabsTtsAdapter');

function resolveActiveTtsAdapter(overrideAdapter) {
  if (overrideAdapter) return overrideAdapter;
  const provider = String(process.env.TTS_PROVIDER || '').trim().toLowerCase();
  if (provider === 'elevenlabs') return defaultElevenLabsTtsAdapter;
  if (provider === 'piper') return defaultPiperTtsAdapter;
  if (process.env.ELEVENLABS_API_KEY && process.env.ELEVENLABS_VOICE_ID) {
    return defaultElevenLabsTtsAdapter;
  }
  return defaultPiperTtsAdapter;
}

const MAX_RAW_HISTORY_ITEMS = 20;
const ALLOWED_VOICE_BODY_KEYS = new Set(['history', 'languageHint']);

function parseHistoryField(rawHistory) {
  if (rawHistory === undefined || rawHistory === null || rawHistory === '') {
    return [];
  }
  let parsed = rawHistory;
  if (typeof rawHistory === 'string') {
    try {
      parsed = JSON.parse(rawHistory);
    } catch {
      const err = new Error('Conversation history must be a valid JSON array.');
      err.statusCode = 400;
      throw err;
    }
  }
  if (!Array.isArray(parsed)) {
    const err = new Error('Conversation history must be an array.');
    err.statusCode = 400;
    throw err;
  }
  if (parsed.length > MAX_RAW_HISTORY_ITEMS) {
    const err = new Error(`Conversation history cannot exceed ${MAX_RAW_HISTORY_ITEMS} messages.`);
    err.statusCode = 400;
    throw err;
  }
  return parsed;
}

function createVoiceInteractHandler({ engine = defaultAiEngine } = {}) {
  return async function interact(req, res) {
    const requestId = crypto.randomBytes(8).toString('hex');

    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      for (const key of Object.keys(body)) {
        if (!ALLOWED_VOICE_BODY_KEYS.has(key)) {
          return res.status(400).json({
            success: false,
            message: `Unsupported request field "${key}".`,
          });
        }
      }

      const validation = validateUploadedAudioFile(req.file);
      if (!validation.valid) {
        return res.status(validation.statusCode).json({
          success: false,
          message: validation.message,
        });
      }

      const history = parseHistoryField(body.history);
      const languageHint = typeof body.languageHint === 'string'
        ? body.languageHint.trim().slice(0, 20)
        : '';

      // Build trusted server-side actor context solely from verified auth middleware
      const actor = {
        userId: req.user?._id,
        role: req.role,
        adminRole: req.adminRole,
        permissions: Array.isArray(req.permissions) ? req.permissions : [],
      };

      const result = await engine.processAdminAudioRequest({
        audioBuffer: req.file.buffer,
        audioMimeType: validation.normalizedMime,
        languageHint,
        history,
        actor,
      });

      return res.status(200).json({
        success: true,
        data: {
          requestId,
          ...result,
        },
      });
    } catch (error) {
      const statusCode =
        error?.statusCode && [400, 401, 403, 413, 429, 502, 503, 504].includes(error.statusCode)
          ? error.statusCode
          : 500;
      const safeMessage =
        statusCode === 500
          ? 'Unable to process voice request right now. Please try again later.'
          : error.message;

      return res.status(statusCode).json({
        success: false,
        message: safeMessage,
      });
    } finally {
      // Immediately release in-memory audio buffer reference after processing
      if (req.file && req.file.buffer) {
        req.file.buffer = null;
      }
    }
  };
}

function createSynthesizeHandler({ ttsAdapter } = {}) {
  return async function synthesize(req, res) {
    try {
      const activeAdapter = resolveActiveTtsAdapter(ttsAdapter);
      const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
      const text = typeof body.text === 'string' ? body.text.trim() : '';
      const lang = typeof body.lang === 'string' ? body.lang.trim().slice(0, 20) : 'en-IN';
      const rate = body.rate !== undefined ? Number(body.rate) : 1.0;
      const modelName = typeof body.modelName === 'string' ? body.modelName.trim().slice(0, 80) : '';

      if (!text) {
        return res.status(400).json({
          success: false,
          message: 'Text is required for speech synthesis.',
        });
      }

      const result = await activeAdapter.synthesize({ text, lang, rate, modelName });
      res.setHeader('Content-Type', result.mimeType || 'audio/wav');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-TTS-Provider', result.provider || 'piper');
      res.setHeader('X-TTS-Voice', result.voiceName || 'default');
      return res.status(200).send(result.audioBuffer);
    } catch (error) {
      const statusCode =
        error?.statusCode && [400, 401, 402, 403, 429, 502, 503, 504].includes(error.statusCode)
          ? error.statusCode
          : 500;
      return res.status(statusCode).json({
        success: false,
        message: statusCode === 500 ? 'Unable to synthesize speech right now.' : error.message,
      });
    }
  };
}

function createTtsStatusHandler({ ttsAdapter } = {}) {
  return function ttsStatus(req, res) {
    const activeAdapter = resolveActiveTtsAdapter(ttsAdapter);
    return res.status(200).json({
      success: true,
      data: activeAdapter.getStatus(),
    });
  };
}

module.exports = {
  MAX_RAW_HISTORY_ITEMS,
  createVoiceInteractHandler,
  createSynthesizeHandler,
  createTtsStatusHandler,
  interact: createVoiceInteractHandler(),
  synthesize: createSynthesizeHandler(),
  ttsStatus: createTtsStatusHandler(),
};
