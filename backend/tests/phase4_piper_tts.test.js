const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const { assertValidTtsAdapter } = require('../src/services/ai/tts/ttsInterface');
const {
  selectModelForLang,
  createPiperTtsAdapter,
} = require('../src/services/ai/tts/piperTtsAdapter');
const { createElevenLabsTtsAdapter } = require('../src/services/ai/tts/elevenLabsTtsAdapter');
const { createSynthesizeHandler, createTtsStatusHandler } = require('../src/controllers/voiceController');

test('Piper TTS Adapter: validates contract, selects Hindi/English models, synthesizes WAV in-memory, and handles missing models safely', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rize-piper-test-'));
  const binPath = path.join(tmpRoot, 'piper');
  const modelsDir = path.join(tmpRoot, 'models');
  fs.mkdirSync(modelsDir, { recursive: true });
  fs.writeFileSync(binPath, '#!/bin/sh\n');

  try {
    // Missing models -> getStatus().available === false and synthesize throws 503
    const emptyAdapter = createPiperTtsAdapter({ binPath, modelsDir });
    assertValidTtsAdapter(emptyAdapter, 'piper');
    assert.equal(emptyAdapter.getStatus().available, false);
    await assert.rejects(
      () => emptyAdapter.synthesize({ text: 'Hello', lang: 'en-IN' }),
      (err) => err.statusCode === 503 && err.code === 'TTS_MODEL_MISSING'
    );

    // Create mock .onnx + .onnx.json models
    fs.writeFileSync(path.join(modelsDir, 'hi_IN-pratham-medium.onnx'), 'mock');
    fs.writeFileSync(path.join(modelsDir, 'hi_IN-pratham-medium.onnx.json'), '{}');
    fs.writeFileSync(path.join(modelsDir, 'en_GB-alan-medium.onnx'), 'mock');
    fs.writeFileSync(path.join(modelsDir, 'en_GB-alan-medium.onnx.json'), '{}');

    const fakeWav = Buffer.from('RIFF\x24\x00\x00\x00WAVEfmt ');
    let capturedArgs = null;

    const fakeSpawn = (_bin, args) => {
      capturedArgs = args;
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.stdin = {
        write() {},
        end() {
          process.nextTick(() => {
            child.stdout.emit('data', fakeWav);
            child.emit('close', 0);
          });
        },
      };
      child.kill = () => {};
      return child;
    };

    const adapter = createPiperTtsAdapter({ binPath, modelsDir, spawnFn: fakeSpawn });
    const status = adapter.getStatus();
    assert.equal(status.available, true);
    assert.equal(status.modelsCount, 2);

    const hiRes = await adapter.synthesize({ text: 'नमस्ते', lang: 'hi-IN' });
    assert.equal(hiRes.mimeType, 'audio/wav');
    assert.equal(hiRes.voiceName, 'hi_IN-pratham-medium');
    assert.ok(capturedArgs.some((a) => a.includes('hi_IN-pratham-medium.onnx')));

    const enRes = await adapter.synthesize({ text: 'Hello Rize World', lang: 'en-IN' });
    assert.equal(enRes.voiceName, 'en_GB-alan-medium');

    // Controller status & synthesize endpoints
    let statusBody = null;
    createTtsStatusHandler({ ttsAdapter: adapter })({}, {
      status: () => ({ json: (b) => { statusBody = b; } }),
    });
    assert.equal(statusBody.data.available, true);

    let synthSent = null;
    const synthHeaders = {};
    await createSynthesizeHandler({ ttsAdapter: adapter })(
      { body: { text: 'Test reply', lang: 'en-IN' } },
      {
        setHeader: (k, v) => { synthHeaders[k] = v; },
        status: () => ({ send: (buf) => { synthSent = buf; }, json: (b) => { synthSent = b; } }),
      }
    );
    assert.equal(Buffer.isBuffer(synthSent), true);
    assert.equal(synthHeaders['Content-Type'], 'audio/wav');
    assert.equal(synthHeaders['X-TTS-Provider'], 'piper');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  assert.equal(selectModelForLang([], 'en-IN'), null);
});

test('ElevenLabs TTS Adapter: validates contract, sends xi-api-key, returns audio/mpeg, and masks key on errors', async () => {
  const prevKey = process.env.ELEVENLABS_API_KEY;
  const prevVoice = process.env.ELEVENLABS_VOICE_ID;
  const prevModel = process.env.ELEVENLABS_MODEL_ID;

  process.env.ELEVENLABS_API_KEY = 'sk_test_elevenlabs_secret_999';
  process.env.ELEVENLABS_VOICE_ID = '21m00Tcm4TlvDq8ikWAM';
  process.env.ELEVENLABS_MODEL_ID = 'eleven_flash_v2_5';

  try {
    let capturedHeaders = null;
    let capturedUrl = null;
    const mockHttp = {
      async post(url, _data, config) {
        capturedUrl = url;
        capturedHeaders = config.headers;
        return { data: Buffer.from('ID3mockmp3audio') };
      },
    };

    const adapter = createElevenLabsTtsAdapter({ httpClient: mockHttp });
    assertValidTtsAdapter(adapter, 'elevenlabs');
    assert.equal(adapter.getStatus().available, true);

    const res = await adapter.synthesize({ text: 'Aaj ka revenue ₹25,000 hai.', lang: 'en-IN' });
    assert.equal(res.mimeType, 'audio/mpeg');
    assert.equal(res.provider, 'elevenlabs');
    assert.ok(capturedUrl.includes('21m00Tcm4TlvDq8ikWAM'));
    assert.equal(capturedHeaders['xi-api-key'], 'sk_test_elevenlabs_secret_999');

    const failAdapter = createElevenLabsTtsAdapter({
      httpClient: {
        async post() {
          const err = new Error('Unauthorized sk_test_elevenlabs_secret_999');
          err.response = { status: 401 };
          throw err;
        },
      },
    });
    await assert.rejects(
      () => failAdapter.synthesize({ text: 'Hi' }),
      (err) => err.statusCode === 503 && !err.message.includes('sk_test_elevenlabs_secret_999')
    );
  } finally {
    if (prevKey === undefined) delete process.env.ELEVENLABS_API_KEY;
    else process.env.ELEVENLABS_API_KEY = prevKey;
    if (prevVoice === undefined) delete process.env.ELEVENLABS_VOICE_ID;
    else process.env.ELEVENLABS_VOICE_ID = prevVoice;
    if (prevModel === undefined) delete process.env.ELEVENLABS_MODEL_ID;
    else process.env.ELEVENLABS_MODEL_ID = prevModel;
  }
});
