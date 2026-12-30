import {
  SILENCE_DETECTOR_DEFAULTS,
  createAudioSilenceDetector,
} from './silenceDetector.js';

export const PREFERRED_AUDIO_MIME_TYPES = Object.freeze([
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/ogg;codecs=opus',
  'audio/mp4',
]);

export const MAX_AUDIO_RECORDING_BYTES = 10 * 1024 * 1024; // 10 MB

export function getAudioRecorderSupport(win = typeof window !== 'undefined' ? window : null) {
  if (!win) {
    return { supported: false, mediaDevices: false, mediaRecorder: false, audioContext: false };
  }
  const mediaDevices = Boolean(win.navigator?.mediaDevices && typeof win.navigator.mediaDevices.getUserMedia === 'function');
  const mediaRecorder = typeof win.MediaRecorder === 'function';
  const audioContext = Boolean(win.AudioContext || win.webkitAudioContext);
  return {
    supported: mediaDevices && mediaRecorder,
    mediaDevices,
    mediaRecorder,
    audioContext,
  };
}

export function selectSupportedAudioMimeType(MediaRecorderCtor) {
  if (!MediaRecorderCtor || typeof MediaRecorderCtor.isTypeSupported !== 'function') {
    return '';
  }
  for (const mime of PREFERRED_AUDIO_MIME_TYPES) {
    try {
      if (MediaRecorderCtor.isTypeSupported(mime)) {
        return mime;
      }
    } catch {
      // Ignore browser quirks for individual MIME probes
    }
  }
  return '';
}

export function mapMicPermissionError(err) {
  const name = String(err?.name || '').trim();
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return 'Microphone permission was denied. Please allow microphone access in your browser settings.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No microphone was found on this device.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Your microphone is busy or unavailable in another application.';
  }
  if (name === 'SecurityError') {
    return 'Microphone access requires HTTPS or localhost.';
  }
  return 'Could not start microphone recording. Please try again.';
}

/**
 * Controller for actual MediaRecorder microphone capture + silence-based auto-stop.
 * Never persists recordings to Web Storage or IndexedDB.
 * @param {{
 *   win?: (Window & typeof globalThis) | null,
 *   silenceConfig?: Record<string, any>,
 *   maxBytes?: number,
 *   onStateChange?: (state: string) => void,
 *   onAudioLevel?: (level: number) => void,
 *   onComplete?: (payload: { blob: Blob, mimeType?: string, durationMs?: number, reason?: string }) => void,
 *   onCancel?: () => void,
 *   onError?: (msg: string) => void,
 * }} [options]
 */
export function createAudioRecorderController({
  win = typeof window !== 'undefined' ? window : null,
  silenceConfig = {},
  maxBytes = MAX_AUDIO_RECORDING_BYTES,
  onStateChange = undefined,
  onAudioLevel = undefined,
  onComplete = undefined,
  onCancel = undefined,
  onError = undefined,
} = {}) {
  const effectiveSilenceConfig = { ...SILENCE_DETECTOR_DEFAULTS, ...silenceConfig };

  let state = 'idle'; // 'idle' | 'requesting' | 'recording' | 'stopping'
  let mediaStream = null;
  let mediaRecorder = null;
  let silenceDetector = null;
  let fallbackMaxTimer = null;
  let chunks = [];
  let totalBytes = 0;
  let startedAt = 0;
  let stopReason = 'manual';
  let isCancelled = false;
  let selectedMimeType = '';

  const setState = (next) => {
    state = next;
    onStateChange?.(next);
  };

  const releaseResources = () => {
    if (fallbackMaxTimer !== null) {
      clearTimeout(fallbackMaxTimer);
      fallbackMaxTimer = null;
    }
    if (silenceDetector) {
      silenceDetector.stop();
      silenceDetector = null;
    }
    if (mediaStream && typeof mediaStream.getTracks === 'function') {
      for (const track of mediaStream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      }
    }
    mediaStream = null;
    mediaRecorder = null;
    onAudioLevel?.(0);
  };

  const stop = (reason = 'manual') => {
    if (state !== 'recording' || !mediaRecorder) {
      return false;
    }
    stopReason = reason;
    setState('stopping');
    try {
      if (mediaRecorder.state !== 'inactive') {
        mediaRecorder.stop();
      }
      return true;
    } catch {
      releaseResources();
      setState('idle');
      return false;
    }
  };

  const cancel = () => {
    isCancelled = true;
    stopReason = 'cancelled';
    chunks = [];
    totalBytes = 0;

    if (mediaRecorder && mediaRecorder.state !== 'inactive') {
      try {
        mediaRecorder.stop();
      } catch {
        releaseResources();
        setState('idle');
        onCancel?.();
      }
      return;
    }

    releaseResources();
    if (state !== 'idle') {
      setState('idle');
      onCancel?.();
    }
  };

  const start = async () => {
    if (state !== 'idle') {
      return false;
    }

    const support = getAudioRecorderSupport(win);
    if (!support.supported) {
      onError?.('Microphone audio recording is not supported in this browser. You can use text chat or browser voice fallback.');
      return false;
    }

    isCancelled = false;
    chunks = [];
    totalBytes = 0;
    stopReason = 'manual';
    setState('requesting');

    let stream;
    try {
      stream = await win.navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (err) {
      setState('idle');
      onError?.(mapMicPermissionError(err));
      return false;
    }

    if (isCancelled) {
      if (stream && typeof stream.getTracks === 'function') {
        stream.getTracks().forEach((t) => {
          try { t.stop(); } catch { /* Ignore track stop error */ }
        });
      }
      setState('idle');
      onCancel?.();
      return false;
    }

    mediaStream = stream;
    selectedMimeType = selectSupportedAudioMimeType(win.MediaRecorder);

    let recorder;
    try {
      recorder = selectedMimeType
        ? new win.MediaRecorder(stream, { mimeType: selectedMimeType })
        : new win.MediaRecorder(stream);
    } catch {
      releaseResources();
      setState('idle');
      onError?.('Unable to initialize audio recorder for this browser.');
      return false;
    }

    mediaRecorder = recorder;
    startedAt = Date.now();

    recorder.ondataavailable = (event) => {
      if (isCancelled) return;
      const data = event?.data;
      if (!data || !data.size) return;
      totalBytes += data.size;
      if (totalBytes > maxBytes) {
        stopReason = 'size-limit';
        if (recorder.state !== 'inactive') {
          try { recorder.stop(); } catch { /* Ignore recorder stop error */ }
        }
        return;
      }
      chunks.push(data);
    };

    recorder.onerror = () => {
      releaseResources();
      chunks = [];
      totalBytes = 0;
      setState('idle');
      onError?.('Audio recording failed unexpectedly. Please try again.');
    };

    recorder.onstop = () => {
      const durationMs = Math.max(0, Date.now() - startedAt);
      const hadSpeech = silenceDetector ? silenceDetector.hasDetectedSpeech() : true;
      const reason = stopReason;
      const cancelled = isCancelled;
      const recordedChunks = chunks;
      const finalMime = recorder.mimeType || selectedMimeType || 'audio/webm';

      chunks = [];
      totalBytes = 0;
      releaseResources();
      setState('idle');

      if (cancelled) {
        onCancel?.();
        return;
      }

      if (reason === 'size-limit') {
        onError?.('Recording exceeded the 10 MB maximum size limit. Please keep voice commands concise.');
        return;
      }

      const BlobCtor = win.Blob || (typeof Blob !== 'undefined' ? Blob : null);
      const audioBlob = BlobCtor ? new BlobCtor(recordedChunks, { type: finalMime }) : null;

      if (!audioBlob || audioBlob.size === 0) {
        onError?.('No audio was captured. Please try speaking closer to your microphone.');
        return;
      }

      if (reason === 'max-duration' && !hadSpeech) {
        onError?.('Maximum recording duration (60s) reached with no speech detected.');
        return;
      }

      if (reason === 'manual' && !hadSpeech && durationMs < effectiveSilenceConfig.minSpeechDurationMs) {
        onError?.('Recording was too short. Please speak clearly and try again.');
        return;
      }

      onComplete?.({
        blob: audioBlob,
        mimeType: finalMime,
        durationMs,
        reason,
      });
    };

    // Attach silence detector (auto-stops after trailing silence following real speech)
    silenceDetector = createAudioSilenceDetector({
      stream,
      win,
      config: effectiveSilenceConfig,
      onLevel: (lvl) => onAudioLevel?.(lvl),
      onSilence: () => stop('silence'),
      onMaxDuration: () => stop('max-duration'),
    });
    const detectorStarted = silenceDetector.start();
    if (!detectorStarted) {
      // Fallback max-duration timer if AudioContext is unavailable
      fallbackMaxTimer = setTimeout(() => {
        stop('max-duration');
      }, effectiveSilenceConfig.maxRecordingDurationMs);
    }

    try {
      recorder.start(250);
      setState('recording');
      return true;
    } catch {
      releaseResources();
      setState('idle');
      onError?.('Could not start audio recording.');
      return false;
    }
  };

  return {
    getState: () => state,
    start,
    stop,
    cancel,
    destroy: cancel,
  };
}
