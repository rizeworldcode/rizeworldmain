import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  SILENCE_DETECTOR_DEFAULTS,
  computeRmsLevel,
  createSilenceStateMachine,
} from '../src/components/ai/voice/silenceDetector.js';
import {
  getAudioRecorderSupport,
  selectSupportedAudioMimeType,
  mapMicPermissionError,
  createAudioRecorderController,
} from '../src/components/ai/voice/audioRecorder.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

test('MIME Selection & Unsupported Browser Detection', () => {
  assert.deepEqual(getAudioRecorderSupport({}), {
    supported: false,
    mediaDevices: false,
    mediaRecorder: false,
    audioContext: false,
  });

  const mime1 = selectSupportedAudioMimeType({
    isTypeSupported: (m) => m === 'audio/webm;codecs=opus' || m === 'audio/webm',
  });
  assert.equal(mime1, 'audio/webm;codecs=opus');

  const mime2 = selectSupportedAudioMimeType({
    isTypeSupported: (m) => m === 'audio/mp4',
  });
  assert.equal(mime2, 'audio/mp4');

  assert.equal(selectSupportedAudioMimeType(null), '');
});

test('Silence Detector: initial silence does not trigger; speech followed by silence triggers once; max-duration triggers at 60s', () => {
  const sm = createSilenceStateMachine({
    silenceThreshold: 0.02,
    minSpeechDurationMs: 500,
    silenceDurationMs: 1400,
    maxRecordingDurationMs: 60000,
  });

  let t = 1000;
  sm.reset(t);

  // 5 seconds of initial silence before speaking must NOT trigger
  for (let i = 0; i < 50; i += 1) {
    t += 100;
    const res = sm.step(0.005, t);
    assert.equal(res.action, 'none');
    assert.equal(res.hasDetectedSpeech, false);
  }

  // 600ms of actual speech
  for (let i = 0; i < 6; i += 1) {
    t += 100;
    const res = sm.step(0.12, t);
    assert.equal(res.action, 'none');
  }
  assert.equal(sm.hasSpeech(), true);

  // 1400ms of trailing silence triggers 'silence' exactly once
  let triggered = 0;
  for (let i = 0; i < 20; i += 1) {
    t += 100;
    const res = sm.step(0.004, t);
    if (res.action === 'silence') triggered += 1;
  }
  assert.equal(triggered, 1);

  // Max duration test (continuous speech up to 60s)
  sm.reset(0);
  let maxTriggers = 0;
  for (let now = 1000; now <= 61000; now += 1000) {
    const res = sm.step(0.1, now);
    if (res.action === 'max-duration') maxTriggers += 1;
  }
  assert.equal(maxTriggers, 1);

  // RMS math sanity check
  assert.equal(computeRmsLevel(new Float32Array([0, 0, 0, 0])), 0);
  assert.ok(computeRmsLevel(new Float32Array([0.5, -0.5])) > 0.49);
  assert.equal(SILENCE_DETECTOR_DEFAULTS.silenceDurationMs, 1400);
});

test('AudioRecorder: rejects unsupported browsers, empty recordings, prevents overlapping starts, and cleans up tracks on cancel', async () => {
  const errors = [];
  const unsupportedCtrl = createAudioRecorderController({
    win: {},
    onError: (msg) => errors.push(msg),
  });
  assert.equal(await unsupportedCtrl.start(), false);
  assert.match(errors[0], /not supported/i);
  assert.match(mapMicPermissionError({ name: 'NotAllowedError' }), /permission was denied/i);

  // Mock MediaRecorder & getUserMedia
  let trackStoppedCount = 0;
  let completedPayloads = [];
  let cancelledCount = 0;
  const mockErrors = [];

  class MockMediaRecorder {
    static isTypeSupported(m) {
      return m === 'audio/webm;codecs=opus';
    }
    constructor(stream, opts) {
      this.stream = stream;
      this.mimeType = opts?.mimeType || 'audio/webm';
      this.state = 'inactive';
    }
    start() {
      this.state = 'recording';
    }
    stop() {
      this.state = 'inactive';
      this.onstop?.();
    }
  }

  const fakeWin = {
    Blob,
    MediaRecorder: MockMediaRecorder,
    navigator: {
      mediaDevices: {
        async getUserMedia() {
          return {
            getTracks: () => [{ stop: () => { trackStoppedCount += 1; } }],
          };
        },
      },
    },
  };

  const ctrl = createAudioRecorderController({
    win: fakeWin,
    onComplete: (p) => completedPayloads.push(p),
    onCancel: () => { cancelledCount += 1; },
    onError: (msg) => mockErrors.push(msg),
  });

  // Start recording
  assert.equal(await ctrl.start(), true);
  assert.equal(ctrl.getState(), 'recording');

  // Overlapping start is prevented
  assert.equal(await ctrl.start(), false);

  // Cancel cleans up tracks and does not emit onComplete
  ctrl.cancel();
  assert.equal(trackStoppedCount, 1);
  assert.equal(cancelledCount, 1);
  assert.equal(completedPayloads.length, 0);
  assert.equal(ctrl.getState(), 'idle');

  // Empty recording (no chunks) is rejected
  assert.equal(await ctrl.start(), true);
  ctrl.stop('manual');
  assert.equal(completedPayloads.length, 0);
  assert.match(mockErrors[0], /No audio was captured/i);
});

test('Phase 2 Storage & Cleanup Hygiene: no Web Storage persistence and proper unmount cleanup', () => {
  const recorderSrc = fs.readFileSync(
    path.resolve(__dirname, '../src/components/ai/voice/audioRecorder.js'),
    'utf8'
  );
  const detectorSrc = fs.readFileSync(
    path.resolve(__dirname, '../src/components/ai/voice/silenceDetector.js'),
    'utf8'
  );
  const automationSrc = fs.readFileSync(
    path.resolve(__dirname, '../src/components/ai/AutomationCenter.jsx'),
    'utf8'
  );

  assert.equal(/localStorage|sessionStorage|indexedDB/.test(recorderSrc), false);
  assert.equal(/localStorage|sessionStorage|indexedDB/.test(detectorSrc), false);
  assert.match(automationSrc, /recorder\.destroy\(\)/);
  assert.match(automationSrc, /audioRecorderRef\.current\?\.cancel\(\)/);
  assert.match(automationSrc, /sendVoiceInteraction/);
});
