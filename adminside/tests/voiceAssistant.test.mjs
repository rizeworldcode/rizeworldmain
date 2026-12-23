import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  sanitizeTextForSpeech,
  splitSpeechChunks,
  formatReplyForSpeech,
} from '../src/components/ai/voiceTextFormatter.js';

import {
  getVoiceSupport,
  mapSpeechError,
  selectVoiceForLang,
  createVoiceRecognitionController,
  createSpeechSynthesisController,
} from '../src/components/ai/voiceService.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

test('Speech Formatter: strips HTML, markdown, JSON, code blocks, URLs, and sensitive tokens while preserving Hindi/English and currency', () => {
  const dirty = [
    '## Revenue Update',
    'Total income is **₹25,000** today and pending is ₹10,500.',
    'Check [Dashboard](https://admin.rizeworld.in/dashboard) or https://backend.rizeworld.in/api/ai/chat.',
    '<div><strong>HTML stripped</strong></div>',
    '```json\n{"confirmationId":"secret-123","amount":500}\n```',
    'Token leak confirmationId=abc999 Bearer jwt.token.here AIzaSyFakeKey123456',
    '- पॉइंट 1: आज कुल कमाई ₹5,000 है।',
  ].join('\n');

  const clean = sanitizeTextForSpeech(dirty);
  assert.equal(clean.includes('##'), false);
  assert.equal(clean.includes('**'), false);
  assert.equal(clean.includes('<div>'), false);
  assert.equal(clean.includes('confirmationId'), false);
  assert.equal(clean.includes('secret-123'), false);
  assert.equal(clean.includes('https://'), false);
  assert.equal(clean.includes('AIzaSy'), false);
  assert.equal(clean.includes('Bearer'), false);
  assert.match(clean, /25,000 rupees/);
  assert.match(clean, /10,500 rupees/);
  assert.match(clean, /5,000 rupees/);
  assert.match(clean, /आज कुल कमाई/);
  assert.match(clean, /HTML stripped/);
});

test('Speech Formatter: splits long responses cleanly at sentence boundaries under ~200 chars', () => {
  const longText = [
    'Sentence one has a concise summary about RizeWorld revenue and client accounts.',
    'Sentence two explains that total billed amounts and pending dues are tracked separately for clarity.',
    'Sentence three reminds the admin to verify confirmation cards before any Company Leads write action executes.',
    'Sentence four notes that hindi aur hinglish dono support kiye jaate hain.',
  ].join(' ');

  const chunks = formatReplyForSpeech(longText, 160);
  assert.ok(chunks.length >= 2);
  for (const chunk of chunks) {
    assert.ok(chunk.length <= 160, `Chunk exceeded max limit: ${chunk.length}`);
  }
  assert.equal(splitSpeechChunks('   ').length, 0);
});

test('Voice Service: detects browser capabilities independently and selects voices safely', () => {
  assert.deepEqual(getVoiceSupport({}), { speechRecognition: false, speechSynthesis: false });
  assert.deepEqual(
    getVoiceSupport({
      webkitSpeechRecognition: function MockRec() {},
      speechSynthesis: {},
      SpeechSynthesisUtterance: function MockUtt() {},
    }),
    { speechRecognition: true, speechSynthesis: true }
  );

  assert.equal(selectVoiceForLang([], 'en-IN'), null);
  const voices = [
    { name: 'US Voice', lang: 'en-US' },
    { name: 'India English', lang: 'en-IN' },
    { name: 'India Hindi', lang: 'hi-IN' },
  ];
  assert.equal(selectVoiceForLang(voices, 'en-IN')?.name, 'India English');
  assert.equal(selectVoiceForLang(voices, 'hi-IN')?.name, 'India Hindi');
  assert.equal(selectVoiceForLang(voices, 'fr-FR'), null);
});

test('Voice Service: Recognition controller enforces single instance, handles interim/final & errors cleanly', () => {
  const createdInstances = [];
  function FakeSpeechRecognition() {
    this.lang = '';
    this.interimResults = false;
    this.continuous = false;
    createdInstances.push(this);
  }
  FakeSpeechRecognition.prototype.start = function () {
    this.onstart?.();
  };
  FakeSpeechRecognition.prototype.stop = function () {
    this.onend?.();
  };
  FakeSpeechRecognition.prototype.abort = function () {
    this.onerror?.({ error: 'aborted' });
    this.onend?.();
  };

  let started = 0;
  let ended = 0;
  const interims = [];
  const finals = [];
  const errors = [];

  const controller = createVoiceRecognitionController({
    lang: 'en-IN',
    win: { webkitSpeechRecognition: FakeSpeechRecognition },
    onStart: () => { started += 1; },
    onInterim: (t) => interims.push(t),
    onFinal: (t) => finals.push(t),
    onError: (msg) => errors.push(msg),
    onEnd: () => { ended += 1; },
  });

  assert.equal(controller.start(), true);
  assert.equal(started, 1);
  assert.equal(controller.getIsListening(), true);

  // Starting again aborts previous instance cleanly (single instance guarantee)
  assert.equal(controller.start('hi-IN'), true);
  assert.equal(createdInstances.length, 2);
  assert.equal(createdInstances[1].lang, 'hi-IN');
  assert.equal(errors.length, 0); // intentional abort must not emit an error

  // Emit interim then final transcript
  createdInstances[1].onresult({
    resultIndex: 0,
    results: [{ 0: { transcript: 'Aaj ka' }, isFinal: false }],
  });
  createdInstances[1].onresult({
    resultIndex: 0,
    results: [{ 0: { transcript: 'Aaj ka revenue batao' }, isFinal: true }],
  });

  assert.deepEqual(interims, ['Aaj ka', '']);
  assert.deepEqual(finals, ['Aaj ka revenue batao']);

  // Permission error surfaces safely and clears listening state
  createdInstances[1].onerror({ error: 'not-allowed' });
  assert.equal(controller.getIsListening(), false);
  assert.match(errors[0], /permission was denied/i);

  controller.abort();
  assert.equal(controller.getIsListening(), false);
  assert.ok(ended >= 1);
  assert.match(mapSpeechError('audio-capture'), /No microphone/i);
});

test('Voice Service: SpeechSynthesis controller sequences chunks, cancels previous speech, and supports pause/resume', () => {
  const spoken = [];
  let cancelCount = 0;
  let paused = false;
  let resumed = false;
  const states = [];

  function FakeUtterance(text) {
    this.text = text;
    this.lang = '';
  }

  const fakeWin = {
    SpeechSynthesisUtterance: FakeUtterance,
    speechSynthesis: {
      getVoices: () => [{ name: 'IN', lang: 'en-IN' }],
      speak: (u) => spoken.push(u),
      cancel: () => { cancelCount += 1; },
      pause: () => { paused = true; },
      resume: () => { resumed = true; },
      addEventListener: () => {},
      removeEventListener: () => {},
    },
  };

  const tts = createSpeechSynthesisController({
    lang: 'en-IN',
    win: fakeWin,
    onStateChange: (s) => states.push(s),
  });

  assert.equal(tts.speakChunks(['First sentence.', 'Second sentence.'], { messageIndex: 2 }), true);
  assert.equal(cancelCount, 1);
  assert.equal(spoken.length, 1);
  assert.equal(spoken[0].text, 'First sentence.');

  tts.pause();
  assert.equal(paused, true);
  assert.deepEqual(tts.getState(), { state: 'paused', messageIndex: 2 });

  tts.resume();
  assert.equal(resumed, true);
  assert.deepEqual(tts.getState(), { state: 'speaking', messageIndex: 2 });

  // Finish chunk 0 -> chunk 1 plays automatically
  spoken[0].onend();
  assert.equal(spoken.length, 2);
  assert.equal(spoken[1].text, 'Second sentence.');

  // Cancel mid-flight -> stale chunk 1 onend must NOT trigger new speech or errors
  const staleChunk = spoken[1];
  tts.cancel();
  assert.deepEqual(tts.getState(), { state: 'idle', messageIndex: null });
  staleChunk.onend();
  assert.equal(spoken.length, 2);

  tts.destroy();
  assert.ok(states.some((s) => s.state === 'speaking'));
});

test('AutomationCenter Safety Check: voice populates input without auto-submit and stores no voice data in Web Storage', () => {
  const source = fs.readFileSync(
    path.resolve(__dirname, '../src/components/ai/AutomationCenter.jsx'),
    'utf8'
  );
  const voiceServiceSource = fs.readFileSync(
    path.resolve(__dirname, '../src/components/ai/voiceService.js'),
    'utf8'
  );
  const formatterSource = fs.readFileSync(
    path.resolve(__dirname, '../src/components/ai/voiceTextFormatter.js'),
    'utf8'
  );

  // Never store voice state or transcripts in localStorage/sessionStorage
  assert.equal(/localStorage|sessionStorage/.test(voiceServiceSource), false);
  assert.equal(/localStorage|sessionStorage/.test(formatterSource), false);

  // Navigation skips speech playback and stops voice activity
  assert.match(source, /willNavigate = true/);
  assert.match(source, /if \(!willNavigate && autoReadRef\.current && voiceSupport\.speechSynthesis\)/);
  assert.match(source, /onFinal: \(finalText\) =>/);
});
