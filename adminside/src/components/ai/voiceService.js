export const SUPPORTED_VOICE_LANGS = Object.freeze([
  { code: 'en-IN', shortLabel: 'EN / Hinglish', label: 'English / Hinglish (en-IN)' },
  { code: 'hi-IN', shortLabel: 'Hindi', label: 'Hindi (hi-IN)' },
]);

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
 * Select the best available browser voice for the requested language without assuming installation.
 */
export function selectVoiceForLang(voices, langCode = 'en-IN') {
  if (!Array.isArray(voices) || voices.length === 0) return null;
  const target = String(langCode || 'en-IN').toLowerCase();
  const primary = target.split('-')[0];

  const exactMatch = voices.find((v) => String(v?.lang || '').toLowerCase() === target);
  if (exactMatch) return exactMatch;

  const samePrimary = voices.find((v) => String(v?.lang || '').toLowerCase().startsWith(`${primary}-`) || String(v?.lang || '').toLowerCase() === primary);
  if (samePrimary) return samePrimary;

  if (primary === 'en') {
    const fallbackEn = voices.find((v) => String(v?.lang || '').toLowerCase().startsWith('en'));
    if (fallbackEn) return fallbackEn;
  }

  return null;
}

/**
 * Single-instance Web Speech Recognition controller with safe lifecycle & error handling.
 */
export function createVoiceRecognitionController({
  lang = 'en-IN',
  win = typeof window !== 'undefined' ? window : null,
  onStart,
  onInterim,
  onFinal,
  onError,
  onEnd,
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
    rec.continuous = false;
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
 */
export function createSpeechSynthesisController({
  lang = 'en-IN',
  win = typeof window !== 'undefined' ? window : null,
  onStateChange,
  onError,
} = {}) {
  let currentLang = lang;
  let state = 'idle'; // 'idle' | 'speaking' | 'paused'
  let activeMessageIndex = null;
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

  const updateState = (nextState, msgIndex = null) => {
    state = nextState;
    activeMessageIndex = nextState === 'idle' ? null : msgIndex;
    onStateChange?.({ state, messageIndex: activeMessageIndex });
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
    updateState('idle', null);
  };

  const pause = () => {
    if (!isSupported() || state !== 'speaking') return;
    try {
      if (typeof win.speechSynthesis.pause === 'function') {
        win.speechSynthesis.pause();
        updateState('paused', activeMessageIndex);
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
        updateState('speaking', activeMessageIndex);
      }
    } catch {
      cancel();
    }
  };

  const speakChunks = (chunks, { lang: overrideLang, messageIndex = null } = {}) => {
    if (!isSupported()) return false;
    const list = Array.isArray(chunks) ? chunks.filter((c) => typeof c === 'string' && c.trim()) : [];
    if (list.length === 0) return false;

    // Cancel any existing speech before starting a new utterance
    cancel();

    const token = playToken;
    const targetLang = overrideLang || currentLang;
    refreshVoices();
    const voice = selectVoiceForLang(availableVoices, targetLang);

    updateState('speaking', messageIndex);

    const speakAt = (idx) => {
      if (token !== playToken) return;
      if (idx >= list.length) {
        updateState('idle', null);
        return;
      }

      const UtteranceCtor = win.SpeechSynthesisUtterance;
      const utterance = new UtteranceCtor(list[idx]);
      utterance.lang = targetLang;
      if (voice) utterance.voice = voice;
      utterance.rate = 1;
      utterance.pitch = 1;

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
    setLang: (nextLang) => {
      if (nextLang) currentLang = nextLang;
    },
    speakChunks,
    pause,
    resume,
    cancel,
    destroy,
  };
}
