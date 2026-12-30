export const SILENCE_DETECTOR_DEFAULTS = Object.freeze({
  silenceThreshold: 0.018, // Normalized RMS threshold (0..1)
  silenceDurationMs: 1400, // 1.4s of trailing silence triggers auto-submit
  minSpeechDurationMs: 500, // Require >= 500ms of actual speech before silence can trigger
  maxRecordingDurationMs: 60000, // 60s hard cap
  sampleIntervalMs: 60, // ~16Hz polling for reliable background & foreground operation
});

/**
 * Compute normalized RMS amplitude (0..1) from either Float32Array (-1..1) or Uint8Array (0..255).
 */
export function computeRmsLevel(samples) {
  if (!samples || !samples.length) return 0;
  let sumSquares = 0;

  if (samples instanceof Float32Array) {
    for (let i = 0; i < samples.length; i += 1) {
      const v = samples[i];
      sumSquares += v * v;
    }
  } else {
    for (let i = 0; i < samples.length; i += 1) {
      const normalized = (samples[i] - 128) / 128;
      sumSquares += normalized * normalized;
    }
  }

  return Math.min(1, Math.sqrt(sumSquares / samples.length));
}

/**
 * Pure state machine for silence detection (decoupled from Web Audio API for deterministic testing).
 */
export function createSilenceStateMachine(config = {}) {
  const settings = { ...SILENCE_DETECTOR_DEFAULTS, ...config };
  let speechMs = 0;
  let silenceMs = 0;
  let totalElapsedMs = 0;
  let hasDetectedSpeech = false;
  let completed = false;
  let lastTickAt = null;

  const reset = (startAt = Date.now()) => {
    speechMs = 0;
    silenceMs = 0;
    totalElapsedMs = 0;
    hasDetectedSpeech = false;
    completed = false;
    lastTickAt = startAt;
  };

  const step = (rmsLevel, now = Date.now()) => {
    if (completed) {
      return { action: 'none', level: 0, hasDetectedSpeech, elapsedMs: totalElapsedMs };
    }

    if (lastTickAt === null) {
      lastTickAt = now;
    }
    const deltaMs = Math.max(0, now - lastTickAt);
    lastTickAt = now;
    totalElapsedMs += deltaMs;

    if (totalElapsedMs >= settings.maxRecordingDurationMs) {
      completed = true;
      return {
        action: 'max-duration',
        level: rmsLevel,
        hasDetectedSpeech,
        elapsedMs: totalElapsedMs,
      };
    }

    if (rmsLevel >= settings.silenceThreshold) {
      speechMs += deltaMs;
      silenceMs = 0;
      if (speechMs >= settings.minSpeechDurationMs) {
        hasDetectedSpeech = true;
      }
      return {
        action: 'none',
        level: rmsLevel,
        hasDetectedSpeech,
        elapsedMs: totalElapsedMs,
      };
    }

    // Only count trailing silence AFTER minimum speech has been detected
    if (hasDetectedSpeech) {
      silenceMs += deltaMs;
      if (silenceMs >= settings.silenceDurationMs) {
        completed = true;
        return {
          action: 'silence',
          level: rmsLevel,
          hasDetectedSpeech: true,
          elapsedMs: totalElapsedMs,
        };
      }
    }

    return {
      action: 'none',
      level: rmsLevel,
      hasDetectedSpeech,
      elapsedMs: totalElapsedMs,
    };
  };

  return {
    reset,
    step,
    hasSpeech: () => hasDetectedSpeech,
    getElapsedMs: () => totalElapsedMs,
  };
}

/**
 * Web Audio API silence detector attached to a live MediaStream.
 */
export function createAudioSilenceDetector({
  stream,
  win = typeof window !== 'undefined' ? window : null,
  config = {},
  onLevel,
  onSilence,
  onMaxDuration,
} = {}) {
  const settings = { ...SILENCE_DETECTOR_DEFAULTS, ...config };
  const stateMachine = createSilenceStateMachine(settings);
  let audioCtx = null;
  let sourceNode = null;
  let analyserNode = null;
  let timerId = null;
  let stopped = false;

  const AudioCtxCtor = win && (win.AudioContext || win.webkitAudioContext);

  const cleanup = () => {
    stopped = true;
    if (timerId !== null) {
      clearInterval(timerId);
      timerId = null;
    }
    try {
      sourceNode?.disconnect();
    } catch {
      // Ignore disconnect errors
    }
    try {
      analyserNode?.disconnect();
    } catch {
      // Ignore disconnect errors
    }
    sourceNode = null;
    analyserNode = null;

    if (audioCtx && typeof audioCtx.close === 'function') {
      try {
        const res = audioCtx.close();
        if (res && typeof res.catch === 'function') res.catch(() => {});
      } catch {
        // Ignore close errors
      }
    }
    audioCtx = null;
  };

  const start = () => {
    if (!stream || !AudioCtxCtor) {
      return false;
    }

    stopped = false;
    stateMachine.reset(Date.now());

    try {
      audioCtx = new AudioCtxCtor();
      if (audioCtx.state === 'suspended' && typeof audioCtx.resume === 'function') {
        audioCtx.resume().catch(() => {});
      }
      sourceNode = audioCtx.createMediaStreamSource(stream);
      analyserNode = audioCtx.createAnalyser();
      analyserNode.fftSize = 1024;
      analyserNode.smoothingTimeConstant = 0.2;
      sourceNode.connect(analyserNode);

      const useFloat = typeof analyserNode.getFloatTimeDomainData === 'function';
      const buffer = useFloat
        ? new Float32Array(analyserNode.fftSize)
        : new Uint8Array(analyserNode.fftSize);

      timerId = setInterval(() => {
        if (stopped || !analyserNode) return;
        if (useFloat) {
          analyserNode.getFloatTimeDomainData(buffer);
        } else {
          analyserNode.getByteTimeDomainData(buffer);
        }

        const level = computeRmsLevel(buffer);
        onLevel?.(level);

        const result = stateMachine.step(level, Date.now());
        if (result.action === 'silence') {
          cleanup();
          onSilence?.({ elapsedMs: result.elapsedMs });
        } else if (result.action === 'max-duration') {
          cleanup();
          onMaxDuration?.({ elapsedMs: result.elapsedMs, hasSpeech: result.hasDetectedSpeech });
        }
      }, settings.sampleIntervalMs);

      return true;
    } catch {
      cleanup();
      return false;
    }
  };

  return {
    start,
    stop: cleanup,
    hasDetectedSpeech: () => stateMachine.hasSpeech(),
    getElapsedMs: () => stateMachine.getElapsedMs(),
  };
}
