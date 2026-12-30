const https = require('https');
const axios = require('axios');
const { createTtsError } = require('./ttsInterface');

const ipv4KeepAliveAgent = new https.Agent({ family: 4, keepAlive: true });

const MAX_TTS_TEXT_LENGTH = 1500;
const DEFAULT_MODEL_ID = 'eleven_flash_v2_5';
const DEFAULT_TIMEOUT_MS = 15000;

function getElevenLabsConfig() {
  const apiKey = String(process.env.ELEVENLABS_API_KEY || '').trim();
  const voiceId = String(process.env.ELEVENLABS_VOICE_ID || '').trim();
  const modelId = String(process.env.ELEVENLABS_MODEL_ID || DEFAULT_MODEL_ID).trim() || DEFAULT_MODEL_ID;
  const rawTimeout = Number(process.env.ELEVENLABS_TIMEOUT_MS);
  const timeoutMs = Number.isFinite(rawTimeout)
    ? Math.min(30000, Math.max(3000, Math.round(rawTimeout)))
    : DEFAULT_TIMEOUT_MS;

  return { apiKey, voiceId, modelId, timeoutMs };
}

function createElevenLabsTtsAdapter({ httpClient = axios } = {}) {
  function getStatus() {
    const cfg = getElevenLabsConfig();
    const available = Boolean(cfg.apiKey && cfg.voiceId);
    return {
      provider: 'elevenlabs',
      available,
      modelId: cfg.modelId,
      voices: available ? [{ name: `ElevenLabs (${cfg.modelId})`, lang: 'multilingual' }] : [],
    };
  }

  async function synthesize({ text, lang = 'en-IN', rate = 1.0, modelName = '' } = {}) {
    const cleanText = String(text || '').trim();
    if (!cleanText) {
      throw createTtsError(400, 'Text is required for speech synthesis.', 'INVALID_TTS_TEXT');
    }
    if (cleanText.length > MAX_TTS_TEXT_LENGTH) {
      throw createTtsError(400, `Text exceeds maximum length of ${MAX_TTS_TEXT_LENGTH} characters.`, 'TTS_TEXT_TOO_LONG');
    }

    const cfg = getElevenLabsConfig();
    if (!cfg.apiKey || !cfg.voiceId) {
      throw createTtsError(503, 'ElevenLabs TTS is not configured on the server.', 'TTS_NOT_CONFIGURED');
    }

    const speed = Math.min(1.2, Math.max(0.7, Number(rate) || 1.0));
    const targetVoiceId = modelName && /^[A-Za-z0-9]{10,40}$/.test(modelName) ? modelName : cfg.voiceId;
    const url = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(targetVoiceId)}`;

    try {
      const response = await httpClient.post(
        url,
        {
          text: cleanText,
          model_id: cfg.modelId,
          voice_settings: {
            stability: 0.55,
            similarity_boost: 0.78,
            style: 0.2,
            use_speaker_boost: true,
            speed,
          },
        },
        {
          headers: {
            'xi-api-key': cfg.apiKey,
            'Content-Type': 'application/json',
            Accept: 'audio/mpeg',
          },
          responseType: 'arraybuffer',
          timeout: cfg.timeoutMs,
          httpsAgent: ipv4KeepAliveAgent,
        }
      );

      const audioBuffer = Buffer.from(response.data);
      if (!audioBuffer || audioBuffer.length === 0) {
        throw createTtsError(502, 'ElevenLabs returned empty audio.', 'TTS_SYNTHESIS_FAILED');
      }

      return {
        audioBuffer,
        mimeType: 'audio/mpeg',
        voiceName: `ElevenLabs (${cfg.modelId})`,
        lang,
        provider: 'elevenlabs',
      };
    } catch (err) {
      if (err && err.statusCode && err.code) throw err;
      const status = Number(err?.response?.status);
      if (status === 401 || status === 403) {
        throw createTtsError(503, 'ElevenLabs API key configuration error.', 'TTS_CONFIG_ERROR');
      }
      if (status === 402) {
        throw createTtsError(402, 'ElevenLabs free plan requires a premade default voice ID (not a Community Library voice).', 'TTS_PLAN_REQUIRED');
      }
      if (status === 429) {
        throw createTtsError(429, 'ElevenLabs rate limit or quota reached.', 'TTS_RATE_LIMIT');
      }
      if (err?.code === 'ECONNABORTED' || String(err?.message || '').toLowerCase().includes('timeout')) {
        throw createTtsError(504, 'ElevenLabs synthesis timed out.', 'TTS_TIMEOUT');
      }
      throw createTtsError(502, 'Unable to synthesize speech with ElevenLabs right now.', 'TTS_UPSTREAM_ERROR');
    }
  }

  return {
    name: 'elevenlabs',
    getStatus,
    synthesize,
  };
}

const defaultElevenLabsTtsAdapter = createElevenLabsTtsAdapter();

module.exports = {
  MAX_TTS_TEXT_LENGTH,
  DEFAULT_MODEL_ID,
  getElevenLabsConfig,
  createElevenLabsTtsAdapter,
  defaultElevenLabsTtsAdapter,
};
