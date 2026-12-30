import test from 'node:test';
import assert from 'node:assert/strict';

import {
  detectSpeechLang,
  sanitizeTextForSpeech,
  formatReplyForSpeech,
} from '../src/components/ai/voiceTextFormatter.js';
import {
  DEFAULT_VOICE_SETTINGS,
  normalizeVoiceSettings,
  selectVoiceForLang,
  selectVoiceWithFallback,
  createSpeechSynthesisController,
} from '../src/components/ai/voiceService.js';

test('Language detection & business pronunciation formatting for Hindi, Hinglish, and English', () => {
  assert.equal(detectSpeechLang('आज का रेवेन्यू ₹25,000 है।', 'en-IN'), 'hi-IN');
  assert.equal(detectSpeechLang('Aaj ka revenue ₹25,000 hai.', 'en-IN'), 'en-IN');

  const formatted = sanitizeTextForSpeech('RizeWorld CRM KPI: growth is 15% — net INR 25,000.');
  assert.match(formatted, /Rize World/);
  assert.match(formatted, /C R M/);
  assert.match(formatted, /K P I/);
  assert.match(formatted, /15 percent/);
  assert.match(formatted, /rupees/);

  const hindiChunks = formatReplyForSpeech('नमस्ते! आज की कुल कमाई ₹12,500 है। पेंडिंग पेमेंट ₹3,000 है।');
  assert.ok(hindiChunks.length >= 1);
  assert.match(hindiChunks[0], /12,500 rupees/);
});

test('Voice ranking prefers Natural/Google voices and falls back cleanly when Hindi voice is missing', () => {
  const voices = [
    { name: 'Basic OS English', lang: 'en-IN', localService: true },
    { name: 'Microsoft Neerja Online (Natural) - English (India)', lang: 'en-IN', localService: false },
    { name: 'Basic Hindi', lang: 'hi-IN', localService: true },
    { name: 'Google हिन्दी', lang: 'hi-IN', localService: false },
  ];

  assert.equal(
    selectVoiceForLang(voices, 'en-IN')?.name,
    'Microsoft Neerja Online (Natural) - English (India)'
  );
  assert.equal(selectVoiceForLang(voices, 'hi-IN')?.name, 'Google हिन्दी');

  // Fallback when no hi-IN voice is installed
  const englishOnly = [
    { name: 'US Voice', lang: 'en-US' },
    { name: 'India English', lang: 'en-IN' },
  ];
  const fallback = selectVoiceWithFallback(englishOnly, 'hi-IN');
  assert.equal(fallback.voice?.name, 'India English');
  assert.equal(fallback.usedFallback, true);
});

test('SpeechSynthesis controller applies calm defaults, supports configurable settings, and cancels consecutive replies', () => {
  const spoken = [];
  let cancelCount = 0;

  function FakeUtterance(text) {
    this.text = text;
    this.lang = '';
    this.rate = 1;
    this.pitch = 1;
    this.volume = 1;
  }

  const fakeWin = {
    SpeechSynthesisUtterance: FakeUtterance,
    speechSynthesis: {
      getVoices: () => [{ name: 'Google हिन्दी', lang: 'hi-IN' }],
      speak: (u) => spoken.push(u),
      cancel: () => { cancelCount += 1; },
      pause: () => {},
      resume: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
    },
  };

  const tts = createSpeechSynthesisController({ win: fakeWin });
  assert.deepEqual(tts.getVoiceSettings(), DEFAULT_VOICE_SETTINGS);

  tts.speakChunks(['First response.'], { lang: 'hi-IN', messageIndex: 0 });
  assert.equal(spoken[0].rate, DEFAULT_VOICE_SETTINGS.rate);
  assert.equal(spoken[0].pitch, DEFAULT_VOICE_SETTINGS.pitch);
  assert.equal(spoken[0].volume, DEFAULT_VOICE_SETTINGS.volume);

  // Configurable settings with safe clamping
  const updated = tts.setVoiceSettings({ rate: 0.9, pitch: 1.02, volume: 0.85 });
  assert.deepEqual(updated, { rate: 0.9, pitch: 1.02, volume: 0.85 });
  assert.deepEqual(normalizeVoiceSettings({ rate: 5, pitch: 0.1, volume: 2 }), {
    rate: 1.4,
    pitch: 0.7,
    volume: 1.0,
  });

  // Consecutive response cancels previous playback
  tts.speakChunks(['Second response.'], { lang: 'hi-IN', messageIndex: 1 });
  assert.equal(cancelCount, 2);
  assert.equal(spoken[1].rate, 0.9);
  assert.equal(spoken[1].pitch, 1.02);
  assert.equal(spoken[1].volume, 0.85);
});
