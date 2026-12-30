import { useEffect, useRef, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  sendAiChatMessage,
  sendVoiceInteraction,
  confirmAiCrmAction,
  cancelAiCrmAction,
  confirmAiOperation,
  cancelAiOperation,
  getVoiceTtsStatus,
  synthesizeVoiceSpeech,
} from '../../api';
import {
  getVoiceSupport,
  createVoiceRecognitionController,
  createSpeechSynthesisController,
} from './voiceService';
import { createAudioPlayerController } from './voice/audioPlayer';
import { getAudioRecorderSupport, createAudioRecorderController } from './voice/audioRecorder';
import {
  sanitizeTextForSpeech,
  formatReplyForSpeech,
  detectSpeechLang,
} from './voiceTextFormatter';
import {
  getChatSessionKey,
  loadChatSession,
  saveChatSession,
} from './chatSessionStore';
import { resolveNavigationTargetRoute } from './automationNavigation';
import {
  parseWakeWordTranscript,
  isSleepCommand,
  parseVoiceConfirmationCommand,
} from './wakeWordMatcher';

const WAKE_GREETING_REPLY = 'Hello sir, what can I help you?';

/**
 * Headless global wake-word & continuous voice conversation controller.
 * Renders no extra AI Assistant button or popup — works silently across all routes
 * and syncs messages directly with AutomationCenter via chatSessionStore.
 */
const GlobalWakeAssistant = ({
  adminEmail,
  canAccessClients,
  canAccessCompanyLeads,
}) => {
  const navigate = useNavigate();
  const sessionKey = getChatSessionKey(adminEmail);

  const voiceSupport = getVoiceSupport();
  const audioRecorderSupport = getAudioRecorderSupport();
  const recognitionRef = useRef(null);
  const audioRecorderRef = useRef(null);
  const ttsRef = useRef(null);
  const audioPlayerRef = useRef(null);
  const serverTtsAvailableRef = useRef(false);

  const modeRef = useRef('standby'); // 'standby' | 'active'
  const isSpeakingRef = useRef(false);
  const isThinkingRef = useRef(false);
  const isRecordingAudioRef = useRef(false);
  const hasAudioActivityRef = useRef(false);
  const externalMicBusyRef = useRef(false);
  const wakeMicEnabledRef = useRef(
    typeof window === 'undefined' || window.localStorage?.getItem('rw_ai_wake_mic_enabled') !== 'false'
  );
  const permissionBlockedRef = useRef(false);
  const unmountedRef = useRef(false);
  const restartTimerRef = useRef(null);
  const wakeInterimTimerRef = useRef(null);
  const speechWatchdogRef = useRef(null);
  const inactivityTimerRef = useRef(null);
  const lastLevelEmitAtRef = useRef(0);
  const lastWakeHandledAtRef = useRef(0);
  const lastQueryTextRef = useRef('');
  const lastQueryAtRef = useRef(0);
  const voiceLangRef = useRef(
    (typeof window !== 'undefined' && window.localStorage?.getItem('rw_ai_voice_lang')) || 'en-IN'
  );
  const silentTimeoutsRef = useRef(0);

  const emitStatus = useCallback((interimText = '', audioLevel = 0) => {
    window.dispatchEvent(
      new CustomEvent('rw-wake-status', {
        detail: {
          mode: modeRef.current,
          interimText,
          audioLevel,
          isRecording: isRecordingAudioRef.current,
          isSpeaking: isSpeakingRef.current,
          isThinking: isThinkingRef.current,
          isListening: Boolean(recognitionRef.current?.getIsListening?.()),
        },
      })
    );
  }, []);

  const clearSpeechWatchdog = useCallback(() => {
    if (speechWatchdogRef.current) {
      clearTimeout(speechWatchdogRef.current);
      speechWatchdogRef.current = null;
    }
  }, []);

  const clearWakeInterimTimer = useCallback(() => {
    if (wakeInterimTimerRef.current) {
      clearTimeout(wakeInterimTimerRef.current);
      wakeInterimTimerRef.current = null;
    }
  }, []);

  const getLatestPendingConfirmation = useCallback(() => {
    const msgs = loadChatSession(sessionKey) || [];
    for (let i = msgs.length - 1; i >= 0; i -= 1) {
      const m = msgs[i];
      if (m?.pendingConfirmation?.confirmationId && m?.confirmationState === 'pending') {
        return m.pendingConfirmation;
      }
    }
    return null;
  }, [sessionKey]);

  const updateSessionConfirmation = useCallback(
    (confirmationId, confirmationState, confirmationMessage) => {
      const current = loadChatSession(sessionKey) || [];
      const next = current.map((m) =>
        m?.pendingConfirmation?.confirmationId === confirmationId
          ? { ...m, confirmationState, confirmationMessage }
          : m
      );
      saveChatSession(sessionKey, next);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('rw-wake-chat-sync', {
            detail: { sessionKey, messages: next },
          })
        );
      }
    },
    [sessionKey]
  );

  const appendSessionMessage = useCallback(
    (msg) => {
      const current = loadChatSession(sessionKey) || [];
      const next = [...current, msg];
      saveChatSession(sessionKey, next);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('rw-wake-chat-sync', {
            detail: { sessionKey, messages: next },
          })
        );
      }
      return next;
    },
    [sessionKey]
  );

  const clearRestartTimer = () => {
    if (restartTimerRef.current) {
      clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
  };

  const clearInactivityTimer = useCallback(() => {
    if (inactivityTimerRef.current) {
      clearTimeout(inactivityTimerRef.current);
      inactivityTimerRef.current = null;
    }
  }, []);

  const stopRecognition = useCallback(() => {
    clearRestartTimer();
    clearInactivityTimer();
    recognitionRef.current?.abort();
    if (audioRecorderRef.current?.getState?.() !== 'idle') {
      audioRecorderRef.current?.cancel?.();
    }
    isRecordingAudioRef.current = false;
  }, [clearInactivityTimer]);

  const scheduleRecognitionStart = useCallback(
    (delayMs = 260) => {
      clearRestartTimer();
      clearInactivityTimer();
      if (
        unmountedRef.current ||
        !wakeMicEnabledRef.current ||
        permissionBlockedRef.current ||
        isSpeakingRef.current ||
        isThinkingRef.current ||
        externalMicBusyRef.current
      ) {
        return;
      }
      restartTimerRef.current = setTimeout(async () => {
        if (
          unmountedRef.current ||
          !wakeMicEnabledRef.current ||
          permissionBlockedRef.current ||
          isSpeakingRef.current ||
          isThinkingRef.current ||
          externalMicBusyRef.current
        ) {
          return;
        }

        const hasPending = Boolean(getLatestPendingConfirmation());
        if (modeRef.current === 'active' && !hasPending && audioRecorderSupport.supported && audioRecorderRef.current) {
          recognitionRef.current?.abort();
          if (audioRecorderRef.current.getState() === 'idle') {
            hasAudioActivityRef.current = false;
            const started = await audioRecorderRef.current.start();
            if (started) {
              inactivityTimerRef.current = setTimeout(() => {
                if (
                  !unmountedRef.current &&
                  !hasAudioActivityRef.current &&
                  audioRecorderRef.current?.getState?.() === 'recording'
                ) {
                  audioRecorderRef.current.cancel();
                  modeRef.current = 'standby';
                  isRecordingAudioRef.current = false;
                  emitStatus('');
                  scheduleRecognitionStart(300);
                }
              }, 10000);
              return;
            }
          }
        }

        if (!recognitionRef.current?.getIsListening?.()) {
          recognitionRef.current?.start(voiceLangRef.current);
        }
      }, delayMs);
    },
    [audioRecorderSupport.supported, clearInactivityTimer, emitStatus]
  );

  const cancelAllSpeech = useCallback(() => {
    clearSpeechWatchdog();
    audioPlayerRef.current?.cancel();
    ttsRef.current?.cancel();
    isSpeakingRef.current = false;
  }, [clearSpeechWatchdog]);

  const speakText = useCallback(
    async (text) => {
      const cleanText = sanitizeTextForSpeech(text);
      const chunks = formatReplyForSpeech(text);
      if (!cleanText || chunks.length === 0) {
        isSpeakingRef.current = false;
        scheduleRecognitionStart(220);
        return;
      }

      isSpeakingRef.current = true;
      stopRecognition();
      cancelAllSpeech();
      clearWakeInterimTimer();
      isSpeakingRef.current = true;
      emitStatus('');

      const watchdogMs = Math.max(10000, cleanText.length * 120);
      speechWatchdogRef.current = setTimeout(() => {
        if (!unmountedRef.current && isSpeakingRef.current) {
          console.warn('[RizeWorld AI Voice] Speech watchdog reset mic after timeout');
          cancelAllSpeech();
          emitStatus('');
          scheduleRecognitionStart(300);
        }
      }, watchdogMs);

      const lang = detectSpeechLang(text, voiceLangRef.current || 'en-IN');

      if (serverTtsAvailableRef.current && audioPlayerRef.current?.isSupported()) {
        try {
          const { blob, voiceName } = await synthesizeVoiceSpeech({
            text: cleanText,
            lang,
            rate: 1.0,
          });
          const started = await audioPlayerRef.current.playBlob(blob, {
            messageIndex: null,
            voiceName,
            voiceLang: lang,
          });
          if (started) return;
        } catch (err) {
          console.warn('[RizeWorld AI Voice] Server TTS failed, using browser voice:', err?.message || err);
        }
      }

      if (voiceSupport.speechSynthesis && ttsRef.current) {
        isSpeakingRef.current = true;
        ttsRef.current.speakChunks(chunks, { lang, messageIndex: null });
      } else {
        isSpeakingRef.current = false;
        emitStatus('');
        scheduleRecognitionStart(250);
      }
    },
    [
      cancelAllSpeech,
      clearSpeechWatchdog,
      clearWakeInterimTimer,
      emitStatus,
      scheduleRecognitionStart,
      stopRecognition,
      voiceSupport.speechSynthesis,
    ]
  );

  const handleVoiceQuery = useCallback(
    async (rawQuery) => {
      const trimmed = String(rawQuery || '').trim();
      if (!trimmed || isThinkingRef.current) return;

      const normalized = trimmed.toLowerCase();
      const now = Date.now();
      if (normalized === lastQueryTextRef.current && now - lastQueryAtRef.current < 2200) {
        return;
      }
      lastQueryTextRef.current = normalized;
      lastQueryAtRef.current = now;

      isThinkingRef.current = true;
      stopRecognition();
      clearWakeInterimTimer();
      emitStatus('');

      const existing = loadChatSession(sessionKey) || [];
      const historyPayload = existing
        .slice(1)
        .filter((m) => !m.isError && m.text)
        .slice(-14)
        .map((m) => ({
          role: m.role === 'model' ? 'model' : 'user',
          text: m.text,
        }));

      appendSessionMessage({
        role: 'user',
        text: trimmed,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      });

      try {
        const res = await sendAiChatMessage(trimmed, historyPayload);
        if (res && res.success && res.data?.reply) {
          const replyText = res.data.reply;
          const action = res.data.action || null;
          const pendingConfirmation = res.data.pendingConfirmation || null;

          appendSessionMessage({
            role: 'model',
            text: replyText,
            intent: res.data.intent || null,
            toolsUsed: Array.isArray(res.data.toolsUsed) ? res.data.toolsUsed : [],
            action,
            pendingConfirmation,
            confirmationState: pendingConfirmation ? 'pending' : null,
            confirmationMessage: '',
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          });

          if (action && action.type === 'NAVIGATE') {
            const isAuthenticated =
              localStorage.getItem('isLoggedIn') === 'true' &&
              Boolean(localStorage.getItem('adminToken'));
            const resolution = resolveNavigationTargetRoute(action, {
              isAuthenticated,
              canAccessClients,
              canAccessCompanyLeads,
            });
            if (resolution.allowed) {
              navigate(resolution.route);
            }
          }

          isThinkingRef.current = false;
          modeRef.current = 'active';
          silentTimeoutsRef.current = 0;
          await speakText(
            pendingConfirmation
              ? `${replyText} Say confirm to proceed or cancel to abort.`
              : replyText
          );
        } else {
          isThinkingRef.current = false;
          emitStatus('');
          await speakText("Sorry sir, I couldn't process that. Please try again.");
        }
      } catch (err) {
        console.warn('[RizeWorld AI Voice] Chat request failed:', err?.message || err);
        isThinkingRef.current = false;
        emitStatus('');
        await speakText("Sorry sir, I couldn't reach the server. Please try again.");
      }
    },
    [
      appendSessionMessage,
      canAccessClients,
      canAccessCompanyLeads,
      clearWakeInterimTimer,
      emitStatus,
      navigate,
      scheduleRecognitionStart,
      sessionKey,
      speakText,
      stopRecognition,
    ]
  );

  const handleVoiceAudioQuery = useCallback(
    async ({ blob, mimeType, durationMs }) => {
      if (!blob || blob.size === 0 || isThinkingRef.current || isSpeakingRef.current) return;

      isThinkingRef.current = true;
      isRecordingAudioRef.current = false;
      stopRecognition();
      emitStatus('');

      const existing = loadChatSession(sessionKey) || [];
      const historyPayload = existing
        .slice(1)
        .filter((m) => !m.isError && m.text)
        .slice(-14)
        .map((m) => ({
          role: m.role === 'model' ? 'model' : 'user',
          text: m.text,
        }));

      const secLabel = Math.max(0.5, (durationMs || 1000) / 1000).toFixed(1);
      appendSessionMessage({
        role: 'user',
        text: `🎤 Voice command (${secLabel}s)`,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      });

      try {
        const res = await sendVoiceInteraction(blob, {
          history: historyPayload,
          languageHint: voiceLangRef.current,
          mimeType,
        });

        if (res && res.success && res.data?.reply) {
          const replyText = res.data.reply;
          const action = res.data.action || null;
          const pendingConfirmation = res.data.pendingConfirmation || null;

          appendSessionMessage({
            role: 'model',
            text: replyText,
            intent: res.data.intent || null,
            toolsUsed: Array.isArray(res.data.toolsUsed) ? res.data.toolsUsed : [],
            action,
            pendingConfirmation,
            confirmationState: pendingConfirmation ? 'pending' : null,
            confirmationMessage: '',
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          });

          if (action && action.type === 'NAVIGATE') {
            const isAuthenticated =
              localStorage.getItem('isLoggedIn') === 'true' &&
              Boolean(localStorage.getItem('adminToken'));
            const resolution = resolveNavigationTargetRoute(action, {
              isAuthenticated,
              canAccessClients,
              canAccessCompanyLeads,
            });
            if (resolution.allowed) {
              navigate(resolution.route);
            }
          }

          isThinkingRef.current = false;
          modeRef.current = 'active';
          silentTimeoutsRef.current = 0;
          await speakText(
            pendingConfirmation
              ? `${replyText} Say confirm to proceed or cancel to abort.`
              : replyText
          );
        } else {
          isThinkingRef.current = false;
          emitStatus('');
          await speakText("Sorry sir, I couldn't understand that. Please try again.");
        }
      } catch (err) {
        console.warn('[RizeWorld AI Voice] Audio interaction failed:', err?.message || err);
        isThinkingRef.current = false;
        emitStatus('');
        await speakText("Sorry sir, I couldn't reach the server. Please try again.");
      }
    },
    [
      appendSessionMessage,
      canAccessClients,
      canAccessCompanyLeads,
      emitStatus,
      navigate,
      sessionKey,
      speakText,
      stopRecognition,
    ]
  );

  const handleFinalTranscript = useCallback(
    async (transcript) => {
      clearWakeInterimTimer();
      emitStatus('');
      const text = String(transcript || '').trim();
      if (!text || isSpeakingRef.current || isThinkingRef.current) return;

      const wakeCheck = parseWakeWordTranscript(text);

      if (wakeCheck.matched) {
        const now = Date.now();
        if (now - lastWakeHandledAtRef.current < 2500 && !wakeCheck.trailingQuery) {
          return;
        }
        lastWakeHandledAtRef.current = now;
        modeRef.current = 'active';
        silentTimeoutsRef.current = 0;
        emitStatus('');
        console.debug('[RizeWorld AI Voice] Wake word matched:', wakeCheck.wakePhrase);

        if (wakeCheck.trailingQuery) {
          await handleVoiceQuery(wakeCheck.trailingQuery);
          return;
        }

        appendSessionMessage({
          role: 'model',
          text: WAKE_GREETING_REPLY,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        });
        await speakText(WAKE_GREETING_REPLY);
        return;
      }

      if (modeRef.current === 'active') {
        const pending = getLatestPendingConfirmation();
        if (pending) {
          const decision = parseVoiceConfirmationCommand(text);
          if (decision === 'confirm' || decision === 'cancel') {
            isThinkingRef.current = true;
            stopRecognition();
            emitStatus('');

            const isCrmOp = ['CRM_CREATE_LEAD', 'CRM_UPDATE_LEAD', 'CRM_DELETE_LEAD'].includes(
              pending.operation
            );

            try {
              const res =
                decision === 'confirm'
                  ? isCrmOp
                    ? await confirmAiCrmAction(pending.confirmationId)
                    : await confirmAiOperation(pending.confirmationId)
                  : isCrmOp
                    ? await cancelAiCrmAction(pending.confirmationId)
                    : await cancelAiOperation(pending.confirmationId);

              if (res && res.success) {
                const msg =
                  res.data?.message ||
                  (decision === 'confirm'
                    ? 'Done sir, operation completed.'
                    : 'Cancelled sir.');
                updateSessionConfirmation(
                  pending.confirmationId,
                  decision === 'confirm' ? 'confirmed' : 'cancelled',
                  msg
                );
                isThinkingRef.current = false;
                await speakText(msg);
                return;
              }
              const errMsg = res?.message || 'Unable to process confirmation.';
              updateSessionConfirmation(pending.confirmationId, 'error', errMsg);
              isThinkingRef.current = false;
              await speakText(errMsg);
              return;
            } catch (err) {
              const errMsg = err?.message || 'Confirmation request failed.';
              updateSessionConfirmation(pending.confirmationId, 'error', errMsg);
              isThinkingRef.current = false;
              await speakText(errMsg);
              return;
            }
          }
        }

        if (isSleepCommand(text)) {
          modeRef.current = 'standby';
          silentTimeoutsRef.current = 0;
          emitStatus('');
          const byeText = 'Okay sir, say Hello RizeWorld whenever you need me.';
          appendSessionMessage({
            role: 'model',
            text: byeText,
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          });
          await speakText(byeText);
          return;
        }

        silentTimeoutsRef.current = 0;
        await handleVoiceQuery(text);
      }
    },
    [
      appendSessionMessage,
      clearWakeInterimTimer,
      emitStatus,
      getLatestPendingConfirmation,
      handleVoiceQuery,
      speakText,
      updateSessionConfirmation,
    ]
  );

  const handleInterimTranscript = useCallback(
    (interimText) => {
      const text = String(interimText || '').trim();
      emitStatus(text);
      if (!text || isSpeakingRef.current || isThinkingRef.current) return;

      if (modeRef.current === 'standby') {
        const wakeCheck = parseWakeWordTranscript(text);
        if (wakeCheck.matched) {
          clearWakeInterimTimer();
          const delay = wakeCheck.trailingQuery ? 1200 : 600;
          wakeInterimTimerRef.current = setTimeout(() => {
            if (!unmountedRef.current && !isSpeakingRef.current && !isThinkingRef.current) {
              finalCallbackRef.current?.(text);
            }
          }, delay);
        }
        return;
      }

      if (modeRef.current === 'active') {
        clearWakeInterimTimer();
        const isPendingConfirm =
          Boolean(getLatestPendingConfirmation()) && Boolean(parseVoiceConfirmationCommand(text));
        wakeInterimTimerRef.current = setTimeout(() => {
          if (
            !unmountedRef.current &&
            !isSpeakingRef.current &&
            !isThinkingRef.current &&
            modeRef.current === 'active'
          ) {
            finalCallbackRef.current?.(text);
          }
        }, isPendingConfirm ? 600 : 1800);
      }
    },
    [clearWakeInterimTimer, emitStatus, getLatestPendingConfirmation]
  );

  const audioQueryCallbackRef = useRef(handleVoiceAudioQuery);
  useEffect(() => {
    audioQueryCallbackRef.current = handleVoiceAudioQuery;
  }, [handleVoiceAudioQuery]);

  const finalCallbackRef = useRef(handleFinalTranscript);
  useEffect(() => {
    finalCallbackRef.current = handleFinalTranscript;
  }, [handleFinalTranscript]);

  const interimCallbackRef = useRef(handleInterimTranscript);
  useEffect(() => {
    interimCallbackRef.current = handleInterimTranscript;
  }, [handleInterimTranscript]);

  useEffect(() => {
    unmountedRef.current = false;
    if (!voiceSupport.speechRecognition) return;

    getVoiceTtsStatus()
      .then((res) => {
        if (!unmountedRef.current && res?.success && res?.data?.available) {
          serverTtsAvailableRef.current = true;
        }
      })
      .catch(() => {});

    const onSpeechDone = () => {
      if (unmountedRef.current) return;
      clearSpeechWatchdog();
      isSpeakingRef.current = false;
      emitStatus('');
      scheduleRecognitionStart(550);
    };

    let prevAudioState = 'idle';
    audioPlayerRef.current = createAudioPlayerController({
      onStateChange: (next) => {
        const wasSpeaking = prevAudioState === 'speaking' || prevAudioState === 'paused';
        prevAudioState = next.state;
        if (next.state === 'idle' && wasSpeaking && isSpeakingRef.current) {
          onSpeechDone();
        }
      },
      onError: () => {
        if (prevAudioState === 'speaking' && isSpeakingRef.current) {
          prevAudioState = 'idle';
          onSpeechDone();
        }
      },
    });

    let prevTtsState = 'idle';
    ttsRef.current = createSpeechSynthesisController({
      onStateChange: (next) => {
        const wasSpeaking = prevTtsState === 'speaking' || prevTtsState === 'paused';
        prevTtsState = next.state;
        if (next.state === 'idle' && wasSpeaking && isSpeakingRef.current) {
          onSpeechDone();
        }
      },
      onError: () => {
        if (prevTtsState === 'speaking' && isSpeakingRef.current) {
          prevTtsState = 'idle';
          onSpeechDone();
        }
      },
    });

    audioRecorderRef.current = audioRecorderSupport.supported
      ? createAudioRecorderController({
          silenceConfig: { silenceDurationMs: 1800 },
          onStateChange: (nextState) => {
            if (unmountedRef.current) return;
            isRecordingAudioRef.current = nextState === 'recording' || nextState === 'requesting';
            emitStatus('', 0);
          },
          onAudioLevel: (level) => {
            if (unmountedRef.current) return;
            if (level >= 6) {
              hasAudioActivityRef.current = true;
              clearInactivityTimer();
              inactivityTimerRef.current = setTimeout(() => {
                if (
                  !unmountedRef.current &&
                  !hasAudioActivityRef.current &&
                  audioRecorderRef.current?.getState?.() === 'recording'
                ) {
                  audioRecorderRef.current.cancel();
                  modeRef.current = 'standby';
                  isRecordingAudioRef.current = false;
                  emitStatus('');
                  scheduleRecognitionStart(300);
                }
              }, 10000);
            }
            const now = Date.now();
            if (now - lastLevelEmitAtRef.current >= 120) {
              lastLevelEmitAtRef.current = now;
              emitStatus('', level);
            }
          },
          onComplete: (payload) => {
            clearInactivityTimer();
            isRecordingAudioRef.current = false;
            if (unmountedRef.current) return;
            if (
              !hasAudioActivityRef.current ||
              !payload?.blob ||
              payload.blob.size < 800 ||
              (payload.durationMs || 0) < 550
            ) {
              modeRef.current = 'standby';
              emitStatus('');
              scheduleRecognitionStart(300);
              return;
            }
            audioQueryCallbackRef.current?.(payload);
          },
          onError: (msg) => {
            clearInactivityTimer();
            isRecordingAudioRef.current = false;
            console.warn('[RizeWorld AI Voice] Audio recorder error:', msg);
            if (!unmountedRef.current) {
              modeRef.current = 'standby';
              emitStatus('');
              scheduleRecognitionStart(400);
            }
          },
        })
      : null;

    recognitionRef.current = createVoiceRecognitionController({
      lang: voiceLangRef.current,
      continuous: true,
      onStart: () => {
        if (!unmountedRef.current) {
          emitStatus('');
        }
      },
      onInterim: (interimText) => {
        if (!unmountedRef.current) {
          interimCallbackRef.current?.(interimText);
        }
      },
      onFinal: (finalText) => {
        if (!unmountedRef.current) {
          finalCallbackRef.current?.(finalText);
        }
      },
      onError: (_msg, code) => {
        if (unmountedRef.current) return;
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          permissionBlockedRef.current = true;
        } else if (code === 'no-speech' && modeRef.current === 'active') {
          silentTimeoutsRef.current += 1;
          if (silentTimeoutsRef.current >= 4) {
            modeRef.current = 'standby';
            silentTimeoutsRef.current = 0;
            emitStatus('');
          }
        }
      },
      onEnd: () => {
        if (unmountedRef.current) return;
        scheduleRecognitionStart(300);
      },
    });

    const handleExternalMic = (e) => {
      const busy = Boolean(e?.detail?.busy);
      externalMicBusyRef.current = busy;
      if (busy) {
        stopRecognition();
      } else {
        scheduleRecognitionStart(350);
      }
    };
    window.addEventListener('rw-automation-mic-state', handleExternalMic);

    const handleLangChange = (e) => {
      const nextLang = e?.detail?.lang;
      if (nextLang && nextLang !== voiceLangRef.current) {
        voiceLangRef.current = nextLang;
        recognitionRef.current?.setLang?.(nextLang);
        if (recognitionRef.current?.getIsListening?.()) {
          stopRecognition();
          scheduleRecognitionStart(250);
        }
      }
    };
    window.addEventListener('rw-voice-lang-change', handleLangChange);

    const handleWakeMicToggle = (e) => {
      const enabled = e?.detail?.enabled !== false;
      wakeMicEnabledRef.current = enabled;
      if (!enabled) {
        modeRef.current = 'standby';
        clearWakeInterimTimer();
        stopRecognition();
        emitStatus('', 0);
      } else {
        permissionBlockedRef.current = false;
        scheduleRecognitionStart(150);
      }
    };
    window.addEventListener('rw-wake-mic-toggle', handleWakeMicToggle);

    // Start immediately if mic permission is already granted, otherwise start on first user gesture
    const tryAutoStart = () => {
      if (
        unmountedRef.current ||
        !wakeMicEnabledRef.current ||
        permissionBlockedRef.current ||
        isSpeakingRef.current ||
        isThinkingRef.current ||
        externalMicBusyRef.current
      ) {
        return;
      }
      if (!recognitionRef.current?.getIsListening?.()) {
        recognitionRef.current?.start(voiceLangRef.current);
      }
    };

    if (navigator?.permissions?.query) {
      navigator.permissions
        .query({ name: 'microphone' })
        .then((status) => {
          if (!unmountedRef.current && status.state === 'granted') {
            tryAutoStart();
          }
        })
        .catch(() => {});
    }

    const onFirstGesture = () => {
      permissionBlockedRef.current = false;
      tryAutoStart();
    };
    window.addEventListener('pointerdown', onFirstGesture, { passive: true });
    window.addEventListener('keydown', onFirstGesture, { passive: true });

    return () => {
      unmountedRef.current = true;
      window.removeEventListener('rw-automation-mic-state', handleExternalMic);
      window.removeEventListener('rw-voice-lang-change', handleLangChange);
      window.removeEventListener('rw-wake-mic-toggle', handleWakeMicToggle);
      window.removeEventListener('pointerdown', onFirstGesture);
      window.removeEventListener('keydown', onFirstGesture);
      clearRestartTimer();
      clearWakeInterimTimer();
      clearSpeechWatchdog();
      clearInactivityTimer();
      recognitionRef.current?.abort();
      audioRecorderRef.current?.cancel?.();
      cancelAllSpeech();
      ttsRef.current?.destroy?.();
    };
  }, [
    audioRecorderSupport.supported,
    cancelAllSpeech,
    clearInactivityTimer,
    clearRestartTimer,
    clearSpeechWatchdog,
    clearWakeInterimTimer,
    emitStatus,
    scheduleRecognitionStart,
    stopRecognition,
    voiceSupport.speechRecognition,
  ]);

  return null;
};

export default GlobalWakeAssistant;
