/**
 * Browser HTMLAudioElement playback controller for server-synthesized TTS audio (Piper WAV/MP3).
 * Supports play, pause, resume, cancel, overlap prevention, and automatic ObjectURL cleanup.
 * @param {{
 *   win?: (Window & typeof globalThis) | null,
 *   onStateChange?: (next: { state: string, messageIndex: number | null, voiceName?: string | null, voiceLang?: string | null }) => void,
 *   onError?: (msg: string) => void,
 * }} [options]
 */
export function createAudioPlayerController({
  win = typeof window !== 'undefined' ? window : null,
  onStateChange = undefined,
  onError = undefined,
} = {}) {
  let state = 'idle'; // 'idle' | 'speaking' | 'paused'
  let activeMessageIndex = null;
  let activeVoiceName = null;
  let activeVoiceLang = null;
  let activeAudio = null;
  let activeObjectUrl = null;
  let playToken = 0;

  const isSupported = () => Boolean(win && typeof win.Audio === 'function' && win.URL?.createObjectURL);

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

  const cleanupAudio = () => {
    if (activeAudio) {
      activeAudio.onended = null;
      activeAudio.onerror = null;
      try {
        activeAudio.pause();
        activeAudio.src = '';
      } catch {
        // Ignore cleanup errors
      }
      activeAudio = null;
    }
    if (activeObjectUrl && win?.URL?.revokeObjectURL) {
      try {
        win.URL.revokeObjectURL(activeObjectUrl);
      } catch {
        // Ignore revoke errors
      }
      activeObjectUrl = null;
    }
  };

  const cancel = () => {
    playToken += 1;
    cleanupAudio();
    updateState('idle', null, null, null);
  };

  const pause = () => {
    if (!activeAudio || state !== 'speaking') return;
    try {
      activeAudio.pause();
      updateState('paused', activeMessageIndex, activeVoiceName, activeVoiceLang);
    } catch {
      cancel();
    }
  };

  const resume = async () => {
    if (!activeAudio || state !== 'paused') return false;
    try {
      await activeAudio.play();
      updateState('speaking', activeMessageIndex, activeVoiceName, activeVoiceLang);
      return true;
    } catch {
      cancel();
      return false;
    }
  };

  const playBlob = async (blob, { messageIndex = null, voiceName = 'Piper Neural', voiceLang = 'en-IN' } = {}) => {
    if (!isSupported() || !blob || blob.size === 0) return false;

    cancel();
    const token = playToken;

    let url;
    try {
      url = win.URL.createObjectURL(blob);
    } catch {
      return false;
    }

    const audio = new win.Audio(url);
    activeObjectUrl = url;
    activeAudio = audio;

    audio.onended = () => {
      if (token !== playToken) return;
      cleanupAudio();
      updateState('idle', null, null, null);
    };

    audio.onerror = () => {
      if (token !== playToken) return;
      cleanupAudio();
      updateState('idle', null, null, null);
      onError?.('Unable to play synthesized audio response.');
    };

    updateState('speaking', messageIndex, voiceName, voiceLang);

    try {
      await audio.play();
      return true;
    } catch {
      if (token === playToken) {
        cleanupAudio();
        updateState('idle', null, null, null);
      }
      return false;
    }
  };

  return {
    isSupported,
    getState: () => ({ state, messageIndex: activeMessageIndex }),
    playBlob,
    pause,
    resume,
    cancel,
    destroy: cancel,
  };
}
