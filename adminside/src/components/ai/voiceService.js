export const SUPPORTED_VOICE_LANGS = Object.freeze([
  { code: 'en-IN', shortLabel: 'EN / Hinglish', label: 'English / Hinglish (en-IN)' },
  { code: 'hi-IN', shortLabel: 'Hindi', label: 'Hindi (hi-IN)' },
]);

export const DEFAULT_VOICE_SETTINGS = Object.freeze({
  rate: 0.95, // Calm, unhurried delivery
  pitch: 0.96, // Soft, warm, natural tone (not harsh or artificially deep)
  volume: 0.92, // Gentle comfortable volume
});

export function normalizeVoiceSettings(settings = {}) {
  const clamp = (val, min, max, fallback) => {
    const num = Number(val);
    if (!Number.isFinite(num)) return fallback;
    return Math.min(max, Math.max(min, Math.round(num * 100) / 100));
  };
  return {
    rate: clamp(settings.rate, 0.6, 1.4, DEFAULT_VOICE_SETTINGS.rate),
    pitch: clamp(settings.pitch, 0.7, 1.3, DEFAULT_VOICE_SETTINGS.pitch),
    volume: clamp(settings.volume, 0.1, 1.0, DEFAULT_VOICE_SETTINGS.volume),
  };
}

const ERROR_MESSAGES = Object.freeze({
  'not-allowed': 'Microphone permission was denied. Please allow microphone access in Chrome site settings.',
  'service-not-allowed': 'Microphone speech service is blocked in this browser or context (requires HTTPS or localhost).',
  'no-speech': 'No speech detected. Try speaking clearly closer to the microphone.',
  'audio-capture': 'No microphone was found on this device.',
  network: 'Speech recognition failed due to a network error. Please check your connection.',
  'language-not-supported': 'Selected speech language is not supported by this browser.',
});

export function getVoiceSupport(win = typeof window !== 'undefined' ? window : null) {
  if (!win) {
    return { speechRecognition: false, speechSynthesis: false };
  }
  const RecognitionCtor = win.SpeechRecognition || win.webkitSpeechRecognition;
  const hasSynthesis = Boolean(win.speechSynthesis && typeof win.SpeechSynthesisUtterance === 'function');
  return {
    speechRecognition: typeof RecognitionCtor === 'function',
    speechSynthesis: hasSynthesis,
  };
}

export function mapSpeechError(errorCode) {
  const code = String(errorCode || '').trim().toLowerCase();
  if (!code || code === 'aborted') return '';
  return ERROR_MESSAGES[code] || 'Voice recognition stopped unexpectedly. Please try again.';
}

/**
 * Score a browser SpeechSynthesisVoice for naturalness and language fit without hardcoding device-specific names.
 */
export function scoreVoiceForLang(voice, langCode = 'en-IN') {
  if (!voice) return -1;
  const target = String(langCode || 'en-IN').toLowerCase();
  const primary = target.split('-')[0];
  const vLang = String(voice.lang || '').toLowerCase();
  const vName = String(voice.name || '').toLowerCase();

  let score = 0;
  if (vLang === target) {
    score += 100;
  } else if (vLang.startsWith(`${primary}-`) || vLang === primary) {
    score += 50;
  } else if (primary === 'en' && vLang.startsWith('en')) {
    score += 40;
  } else {
    return -1;
  }

  // Prefer premium/enhanced/natural/neural/online/Google voices over basic robotic OS voices
  if (/\bpremium\b/.test(vName)) score += 55;
  if (/\benhanced\b/.test(vName)) score += 50;
  if (/\b(natural|neural|online)\b/.test(vName)) score += 45;
  if (/\bgoogle\b/.test(vName)) score += 35;
  if (voice.default) score += 10;
  if (/\b(neerja|prabhat|swara|madhur|rishi|lekha|sangeeta|veena|heera|ravi|samantha|daniel|karen|serena)\b/.test(vName)) {
    score += 20;
  }
  if (/\b(espeak|festival|albert|bad news|bells|bubbles|whisper|boing|zarvox)\b/.test(vName)) {
    score -= 60;
  }

  return score;
}

/**
 * Select the best available browser voice for the requested language without assuming installation.
 */
export function selectVoiceForLang(voices, langCode = 'en-IN') {
  if (!Array.isArray(voices) || voices.length === 0) return null;

  let bestVoice = null;
  let bestScore = -1;

  for (const voice of voices) {
    const score = scoreVoiceForLang(voice, langCode);
    if (score > bestScore) {
      bestScore = score;
      bestVoice = voice;
    }
  }

  return bestScore >= 0 ? bestVoice : null;
}

/**
 * Select the best matching voice for `langCode`, with a sensible fallback when no Hindi voice is installed.
 */
export function selectVoiceWithFallback(voices, langCode = 'en-IN') {
  if (!Array.isArray(voices) || voices.length === 0) {
    return { voice: null, effectiveLang: langCode, usedFallback: false };
  }

  const direct = selectVoiceForLang(voices, langCode);
  if (direct) {
    return { voice: direct, effectiveLang: direct.lang || langCode, usedFallback: false };
  }

  const primary = String(langCode || '').toLowerCase().split('-')[0];
  if (primary === 'hi') {
    const enInFallback = selectVoiceForLang(voices, 'en-IN');
    if (enInFallback) {
      return { voice: enInFallback, effectiveLang: enInFallback.lang || 'en-IN', usedFallback: true };
    }
    const enAnyFallback = selectVoiceForLang(voices, 'en-US');
    if (enAnyFallback) {
      return { voice: enAnyFallback, effectiveLang: enAnyFallback.lang || 'en-US', usedFallback: true };
    }
  }

  const firstAvailable = voices[0] || null;
  return {
    voice: firstAvailable,
    effectiveLang: firstAvailable?.lang || langCode,
    usedFallback: Boolean(firstAvailable),
  };
}

/**
 * Single-instance Web Speech Recognition controller with safe lifecycle & error handling.
 * @param {{
 *   lang?: string,
 *   win?: (Window & typeof globalThis) | null,
 *   onStart?: () => void,
 *   onInterim?: (text: string) => void,
 *   onFinal?: (text: string) => void,
 *   onError?: (msg: string, code?: string) => void,
 *   onEnd?: () => void,
 * }} [options]
 */
export function createVoiceRecognitionController({
  lang = 'en-IN',
  continuous = false,
  win = typeof window !== 'undefined' ? window : null,
  onStart = undefined,
  onInterim = undefined,
  onFinal = undefined,
  onError = undefined,
  onEnd = undefined,
} = {}) {
  let currentLang = lang;
  let activeRecognition = null;
  let isListening = false;
  let intentionalStop = false;

  const isSupported = () => getVoiceSupport(win).speechRecognition;

  const cleanupInstance = (rec) => {
    if (!rec) return;
    rec.onstart = null;
    rec.onresult = null;
    rec.onerror = null;
    rec.onend = null;
    if (activeRecognition === rec) {
      activeRecognition = null;
    }
    isListening = false;
  };

  const stop = () => {
    if (!activeRecognition) {
      isListening = false;
      return;
    }
    intentionalStop = true;
    try {
      activeRecognition.stop();
    } catch {
      const rec = activeRecognition;
      cleanupInstance(rec);
      onEnd?.();
    }
  };

  const abort = () => {
    if (!activeRecognition) {
      isListening = false;
      return;
    }
    intentionalStop = true;
    const rec = activeRecognition;
    try {
      rec.abort();
    } catch {
      // Ignore abort errors on already-ended instances
    }
    cleanupInstance(rec);
    onEnd?.();
  };

  const start = (overrideLang) => {
    if (!isSupported()) {
      onError?.('Voice input is not supported in this browser. Please use Google Chrome.');
      return false;
    }

    if (overrideLang) {
      currentLang = overrideLang;
    }

    // Ensure a single recognition instance at all times
    if (activeRecognition || isListening) {
      abort();
    }

    const RecognitionCtor = win.SpeechRecognition || win.webkitSpeechRecognition;
    let rec;
    try {
      rec = new RecognitionCtor();
    } catch {
      onError?.('Unable to initialize browser speech recognition.');
      return false;
    }

    intentionalStop = false;
    activeRecognition = rec;
    rec.lang = currentLang;
    rec.interimResults = true;
    rec.continuous = Boolean(continuous);
    rec.maxAlternatives = 1;

    rec.onstart = () => {
      if (activeRecognition !== rec) return;
      isListening = true;
      onStart?.();
    };

    rec.onresult = (event) => {
      if (activeRecognition !== rec) return;
      const results = event?.results;
      if (!results) return;

      let interimBuffer = '';
      let finalBuffer = '';
      const startIndex = typeof event.resultIndex === 'number' ? event.resultIndex : 0;

      for (let i = startIndex; i < results.length; i += 1) {
        const item = results[i];
        const transcript = String(item?.[0]?.transcript || '');
        if (!transcript) continue;
        if (item.isFinal) {
          finalBuffer += `${transcript} `;
        } else {
          interimBuffer += transcript;
        }
      }

      onInterim?.(interimBuffer.trim());
      const cleanFinal = finalBuffer.trim();
      if (cleanFinal) {
        onFinal?.(cleanFinal);
      }
    };

    rec.onerror = (event) => {
      if (activeRecognition !== rec) return;
      const code = String(event?.error || '');
      if (!(intentionalStop && code === 'aborted')) {
        const msg = mapSpeechError(code);
        if (msg) onError?.(msg, code);
      }
      isListening = false;
    };

    rec.onend = () => {
      const wasActive = activeRecognition === rec;
      cleanupInstance(rec);
      if (wasActive) {
        onEnd?.();
      }
    };

    try {
      rec.start();
      return true;
    } catch {
      cleanupInstance(rec);
      onError?.('Could not start microphone recognition. Please try again.');
      onEnd?.();
      return false;
    }
  };

  return {
    isSupported,
    getIsListening: () => isListening,
    setLang: (nextLang) => {
      if (nextLang) currentLang = nextLang;
    },
    start,
    stop,
    abort,
  };
}

/**
 * Browser SpeechSynthesis controller supporting sequential chunked playback,
 * play/pause/resume/cancel, voice selection, and stale-callback isolation.
 * @param {{
 *   lang?: string,
 *   voiceSettings?: { rate?: number, pitch?: number, volume?: number },
 *   win?: (Window & typeof globalThis) | null,
 *   onStateChange?: (next: { state: string, messageIndex: number | null, voiceName?: string | null, voiceLang?: string | null }) => void,
 *   onError?: (msg: string) => void,
 * }} [options]
 */
export function createSpeechSynthesisController({
  lang = 'en-IN',
  voiceSettings = DEFAULT_VOICE_SETTINGS,
  win = typeof window !== 'undefined' ? window : null,
  onStateChange = undefined,
  onError = undefined,
} = {}) {
  let currentLang = lang;
  let currentSettings = normalizeVoiceSettings(voiceSettings);
  let preferredVoiceName = '';
  let state = 'idle'; // 'idle' | 'speaking' | 'paused'
  let activeMessageIndex = null;
  let activeVoiceName = null;
  let activeVoiceLang = null;
  let playToken = 0;
  let availableVoices = [];

  const isSupported = () => getVoiceSupport(win).speechSynthesis;

  const refreshVoices = () => {
    if (!isSupported()) return;
    try {
      const list = win.speechSynthesis.getVoices();
      if (Array.isArray(list)) {
        availableVoices = list;
      }
    } catch {
      availableVoices = [];
    }
  };

  if (isSupported()) {
    refreshVoices();
    if (typeof win.speechSynthesis.addEventListener === 'function') {
      win.speechSynthesis.addEventListener('voiceschanged', refreshVoices);
    }
  }

  const updateState = (nextState, msgIndex = null, voiceName = null, voiceLang = null) => {
    state = nextState;
    activeMessageIndex = nextState === 'idle' ? null : msgIndex;
    activeVoiceName = nextState === 'idle' ? null : voiceName;
    activeVoiceLang = nextState === 'idle' ? null : voiceLang;
    onStateChange?.({
      state,
      messageIndex: activeMessageIndex,
      voiceName: activeVoiceName,
      voiceLang: activeVoiceLang,
    });
  };

  const cancel = () => {
    playToken += 1;
    if (isSupported()) {
      try {
        win.speechSynthesis.cancel();
      } catch {
        // Ignore cancel failure
      }
    }
    updateState('idle', null, null, null);
  };

  const pause = () => {
    if (!isSupported() || state !== 'speaking') return;
    try {
      if (typeof win.speechSynthesis.pause === 'function') {
        win.speechSynthesis.pause();
        updateState('paused', activeMessageIndex, activeVoiceName, activeVoiceLang);
      }
    } catch {
      cancel();
    }
  };

  const resume = () => {
    if (!isSupported() || state !== 'paused') return;
    try {
      if (typeof win.speechSynthesis.resume === 'function') {
        win.speechSynthesis.resume();
        updateState('speaking', activeMessageIndex, activeVoiceName, activeVoiceLang);
      }
    } catch {
      cancel();
    }
  };

  /**
   * @param {string[]} chunks
   * @param {{ lang?: string, messageIndex?: number | null }} [options]
   */
  const speakChunks = (chunks, { lang: overrideLang = undefined, messageIndex = null } = {}) => {
    if (!isSupported()) return false;
    const list = Array.isArray(chunks) ? chunks.filter((c) => typeof c === 'string' && c.trim()) : [];
    if (list.length === 0) return false;

    // Cancel any existing speech before starting a new utterance
    cancel();

    const token = playToken;
    const targetLang = overrideLang || currentLang;
    refreshVoices();
    const preferred = preferredVoiceName
      ? availableVoices.find((v) => v?.name === preferredVoiceName) || null
      : null;
    const { voice, effectiveLang } = preferred
      ? { voice: preferred, effectiveLang: preferred.lang || targetLang }
      : selectVoiceWithFallback(availableVoices, targetLang);

    updateState('speaking', messageIndex, voice?.name || null, effectiveLang || targetLang);

    const speakAt = (idx) => {
      if (token !== playToken) return;
      if (idx >= list.length) {
        updateState('idle', null, null, null);
        return;
      }

      const UtteranceCtor = win.SpeechSynthesisUtterance;
      const utterance = new UtteranceCtor(list[idx]);
      utterance.lang = effectiveLang || targetLang;
      if (voice) utterance.voice = voice;
      utterance.rate = currentSettings.rate;
      utterance.pitch = currentSettings.pitch;
      utterance.volume = currentSettings.volume;

      utterance.onend = () => {
        if (token !== playToken) return;
        speakAt(idx + 1);
      };

      utterance.onerror = (event) => {
        if (token !== playToken) return;
        const errType = String(event?.error || '').toLowerCase();
        if (errType !== 'canceled' && errType !== 'interrupted') {
          onError?.('Unable to play voice response in this browser.');
        }
        updateState('idle', null);
      };

      try {
        win.speechSynthesis.speak(utterance);
      } catch {
        if (token === playToken) {
          onError?.('Unable to start browser speech playback.');
          updateState('idle', null);
        }
      }
    };

    speakAt(0);
    return true;
  };

  const destroy = () => {
    cancel();
    if (isSupported() && typeof win.speechSynthesis.removeEventListener === 'function') {
      win.speechSynthesis.removeEventListener('voiceschanged', refreshVoices);
    }
  };

  return {
    isSupported,
    getState: () => ({ state, messageIndex: activeMessageIndex }),
    getVoiceSettings: () => ({ ...currentSettings }),
    setVoiceSettings: (nextSettings) => {
      currentSettings = normalizeVoiceSettings({ ...currentSettings, ...nextSettings });
      return { ...currentSettings };
    },
    getAvailableVoices: () => {
      refreshVoices();
      return availableVoices.map((v) => ({
        name: v?.name || '',
        lang: v?.lang || '',
        localService: Boolean(v?.localService),
      }));
    },
    setLang: (nextLang) => {
      if (nextLang) currentLang = nextLang;
    },
    setPreferredVoice: (voiceName) => {
      preferredVoiceName = String(voiceName || '').trim();
    },
    getPreferredVoice: () => preferredVoiceName,
    speakChunks,
    pause,
    resume,
    cancel,
    destroy,
  };
}
