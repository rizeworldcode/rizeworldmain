const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { createTtsError } = require('./ttsInterface');

const MAX_TTS_TEXT_LENGTH = 1500;
const DEFAULT_TTS_TIMEOUT_MS = 15000;
const DEFAULT_LENGTH_SCALE = 1.04; // Slightly calm, unhurried JARVIS-like pacing
const DEFAULT_SENTENCE_SILENCE = 0.25;

const DEFAULT_PIPER_DIR = path.resolve(__dirname, '../../../../tts/piper');
const DEFAULT_MODELS_DIR = path.resolve(__dirname, '../../../../tts/models');

function resolvePiperBinary(customBinPath) {
  const candidates = [
    customBinPath,
    process.env.PIPER_BIN_PATH,
    path.join(DEFAULT_PIPER_DIR, process.platform === 'win32' ? 'piper.exe' : 'piper'),
    path.join(os.homedir(), 'piper-venv', 'bin', 'piper'),
    '/opt/homebrew/bin/piper',
    '/usr/local/bin/piper',
  ].filter(Boolean);

  for (const p of candidates) {
    try {
      if (fs.existsSync(p) && fs.statSync(p).isFile()) {
        // On macOS, verify the extracted tarball binary is not missing bundled dylibs
        if (p.startsWith(DEFAULT_PIPER_DIR) && process.platform === 'darwin') {
          const hasBundledDylib = fs.existsSync(path.join(DEFAULT_PIPER_DIR, 'libespeak-ng.1.dylib'));
          if (!hasBundledDylib) continue;
        }
        return p;
      }
    } catch {
      // Ignore unreadable candidate
    }
  }
  return null;
}

function listAvailableModels(modelsDir = process.env.PIPER_MODELS_DIR || DEFAULT_MODELS_DIR) {
  try {
    if (!fs.existsSync(modelsDir)) return [];
    const files = fs.readdirSync(modelsDir);
    return files
      .filter((f) => !f.startsWith('.') && f.toLowerCase().endsWith('.onnx'))
      .map((f) => {
        const fullPath = path.join(modelsDir, f);
        const jsonExists = fs.existsSync(`${fullPath}.json`);
        const lower = f.toLowerCase();
        const lang = lower.startsWith('hi') ? 'hi-IN' : lower.startsWith('en_gb') ? 'en-GB' : 'en-IN';
        return {
          name: f.replace(/\.onnx$/i, ''),
          file: f,
          path: fullPath,
          hasConfig: jsonExists,
          lang,
        };
      })
      .filter((m) => m.hasConfig);
  } catch {
    return [];
  }
}

function selectModelForLang(models, lang = 'en-IN') {
  if (!Array.isArray(models) || models.length === 0) return null;
  const target = String(lang || 'en-IN').toLowerCase();

  if (target.startsWith('hi')) {
    const hiModel = models.find((m) => m.name.toLowerCase().startsWith('hi'));
    if (hiModel) return hiModel;
  }

  // Prefer en_IN, then en_GB (calm JARVIS-style), then any en_*, then first available
  const enIn = models.find((m) => m.name.toLowerCase().startsWith('en_in'));
  if (enIn) return enIn;
  const enGb = models.find((m) => m.name.toLowerCase().startsWith('en_gb'));
  if (enGb) return enGb;
  const enAny = models.find((m) => m.name.toLowerCase().startsWith('en'));
  if (enAny) return enAny;

  return models[0];
}

function createPiperTtsAdapter({
  binPath,
  modelsDir,
  spawnFn = spawn,
  timeoutMs = DEFAULT_TTS_TIMEOUT_MS,
} = {}) {
  const effectiveModelsDir = modelsDir || process.env.PIPER_MODELS_DIR || DEFAULT_MODELS_DIR;

  function getStatus() {
    const binary = resolvePiperBinary(binPath);
    const models = listAvailableModels(effectiveModelsDir);
    return {
      provider: 'piper',
      available: Boolean(binary && models.length > 0),
      binaryFound: Boolean(binary),
      modelsCount: models.length,
      voices: models.map((m) => ({ name: m.name, lang: m.lang })),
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

    const binary = resolvePiperBinary(binPath);
    if (!binary) {
      throw createTtsError(503, 'Local Piper TTS binary is not available on the server.', 'TTS_NOT_CONFIGURED');
    }

    const models = listAvailableModels(effectiveModelsDir);
    const requestedModel = modelName
      ? models.find((m) => m.name === String(modelName).trim()) || null
      : null;
    const selectedModel = requestedModel || selectModelForLang(models, lang);
    if (!selectedModel) {
      throw createTtsError(
        503,
        'No Piper voice models (.onnx + .onnx.json) found in backend/tts/models/.',
        'TTS_MODEL_MISSING'
      );
    }

    // Piper length_scale > 1.0 is slower; convert speaking rate (0.7..1.3) cleanly
    const safeRate = Math.min(1.3, Math.max(0.7, Number(rate) || 1.0));
    const lengthScale = Number((DEFAULT_LENGTH_SCALE / safeRate).toFixed(2));

    const args = [
      '--model',
      selectedModel.path,
      '--output_file',
      '-',
      '--length_scale',
      String(lengthScale),
      '--sentence_silence',
      String(DEFAULT_SENTENCE_SILENCE),
    ];

    const audioBuffer = await new Promise((resolve, reject) => {
      const child = spawnFn(binary, args, {
        cwd: path.dirname(binary),
        stdio: ['pipe', 'pipe', 'pipe'],
      });

      const stdoutChunks = [];
      const stderrChunks = [];
      let settled = false;

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try {
          child.kill('SIGKILL');
        } catch {
          // Ignore kill errors
        }
        reject(createTtsError(504, 'Voice synthesis timed out.', 'TTS_TIMEOUT'));
      }, timeoutMs);

      child.stdout.on('data', (chunk) => stdoutChunks.push(chunk));
      child.stderr.on('data', (chunk) => stderrChunks.push(chunk));

      child.on('error', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(createTtsError(503, 'Unable to start local Piper TTS engine.', 'TTS_EXEC_ERROR'));
      });

      child.on('close', (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const buf = Buffer.concat(stdoutChunks);
        if (code !== 0 || buf.length === 0) {
          reject(createTtsError(502, 'Local Piper TTS failed to generate audio.', 'TTS_SYNTHESIS_FAILED'));
          return;
        }
        resolve(buf);
      });

      child.stdin.write(`${cleanText}\n`);
      child.stdin.end();
    });

    return {
      audioBuffer,
      mimeType: 'audio/wav',
      voiceName: selectedModel.name,
      lang: selectedModel.lang,
      provider: 'piper',
    };
  }

  return {
    name: 'piper',
    getStatus,
    synthesize,
  };
}

const defaultPiperTtsAdapter = createPiperTtsAdapter();

module.exports = {
  MAX_TTS_TEXT_LENGTH,
  DEFAULT_PIPER_DIR,
  DEFAULT_MODELS_DIR,
  resolvePiperBinary,
  listAvailableModels,
  selectModelForLang,
  createPiperTtsAdapter,
  defaultPiperTtsAdapter,
};
