import { useState, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  LuSend as Send,
  LuLoaderCircle as Loader2,
  LuShieldCheck as ShieldCheck,
  LuCircleAlert as AlertCircle,
  LuLogOut as LogOut,
  LuRotateCcw as RotateCcw,
  LuUsers as Users,
  LuBot as Bot,
  LuUser as UserIcon,
  LuCircleCheck as CheckCircle2,
  LuCircleX as XCircle,
  LuTriangleAlert as AlertTriangle,
  LuMic as Mic,
  LuMicOff as MicOff,
  LuVolume2 as Volume2,
  LuVolumeX as VolumeX,
  LuPause as Pause,
  LuPlay as Play,
  LuSquare as Square,
  LuLayoutDashboard as LayoutDashboard,
  LuSun as Sun,
  LuMoon as Moon,
} from 'react-icons/lu';
import { RiBrain2Fill } from 'react-icons/ri';
import {
  sendAiChatMessage,
  confirmAiCrmAction,
  cancelAiCrmAction,
  confirmAiOperation,
  cancelAiOperation,
  sendVoiceInteraction,
  getVoiceTtsStatus,
  synthesizeVoiceSpeech,
} from '../../api';
import { resolveNavigationTargetRoute } from './automationNavigation';
import { getChatSessionKey, loadChatSession, saveChatSession, clearChatSession } from './chatSessionStore';
import {
  SUPPORTED_VOICE_LANGS,
  getVoiceSupport,
  createVoiceRecognitionController,
  createSpeechSynthesisController,
} from './voiceService';
import {
  getAudioRecorderSupport,
  createAudioRecorderController,
} from './voice/audioRecorder';
import { createAudioPlayerController } from './voice/audioPlayer';
import { formatReplyForSpeech, sanitizeTextForSpeech, detectSpeechLang } from './voiceTextFormatter';
import LiquidOrbBackdrop from './LiquidOrbBackdrop';

/**
 * @typedef {Object} ChatMessage
 * @property {'user' | 'model'} role
 * @property {string} text
 * @property {string | null} [intent]
 * @property {string} [timestamp]
 * @property {Array<{ name: string, status?: string }>} [toolsUsed]
 * @property {{ type?: string, target?: string } | null} [action]
 * @property {any} [pendingConfirmation]
 * @property {'pending' | 'confirmed' | 'cancelled' | 'error' | null} [confirmationState]
 * @property {string} [confirmationMessage]
 * @property {boolean} [isError]
 */

/** @returns {ChatMessage} */
const createWelcomeMessage = () => ({
  role: 'model',
  text:
    "Hi! I'm your RizeWorld AI Assistant. We can chat naturally, brainstorm ideas, explain business concepts, analyze live revenue and pending payments, search or update Company Leads (with confirmation), or open Client Management and Company Leads when you ask.",
  intent: 'GENERAL_CONVERSATION',
  timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
});

const INTENT_LABELS = {
  GENERAL_CONVERSATION: 'Chat',
  GENERAL_QUESTION: 'Q&A',
  BUSINESS_QUESTION: 'Business Data',
  DATA_ANALYSIS: 'Analytics',
  CRM_SEARCH: 'CRM Search',
  CRM_CREATE: 'CRM Create',
  CRM_UPDATE: 'CRM Update',
  CRM_DELETE: 'CRM Delete',
  NAVIGATION: 'Navigation',
  CLARIFICATION_REQUIRED: 'Clarification',
};

const QUICK_COMMANDS = [
  'What can you do?',
  'Explain pending payments vs revenue',
  'Aaj ka revenue aur pending payments batao',
  'Search leads with New Inquiry status',
  'Open Client Management',
  'Open Company Leads',
];

/**
 * @param {Object} props
 * @param {() => void} [props.onLogout]
 * @param {string} [props.adminEmail]
 * @param {boolean} [props.canAccessClients]
 * @param {boolean} [props.canAccessCompanyLeads]
 * @param {string} [props.theme]
 * @param {() => void} [props.toggleTheme]
 */
const AutomationCenter = ({
  onLogout,
  adminEmail = '',
  canAccessClients = false,
  canAccessCompanyLeads = false,
  theme = 'light',
  toggleTheme,
}) => {
  const navigate = useNavigate();
  const sessionKey = getChatSessionKey(adminEmail);
  const [messages, setMessages] = useState(() =>
    /** @type {ChatMessage[]} */ (loadChatSession(sessionKey) || [createWelcomeMessage()])
  );
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [processingConfirmationId, setProcessingConfirmationId] = useState(/** @type {string | null} */ (null));
  const [error, setError] = useState('');
  const [failedPrompt, setFailedPrompt] = useState('');
  const [navigatingNotice, setNavigatingNotice] = useState('');
  const [voiceSupport] = useState(() => getVoiceSupport());
  const [audioRecorderSupport] = useState(() => getAudioRecorderSupport());
  const [voiceLang, setVoiceLang] = useState(
    () => (typeof window !== 'undefined' && window.localStorage?.getItem('rw_ai_voice_lang')) || 'en-IN'
  );
  const [selectedVoiceName, setSelectedVoiceName] = useState('');
  const [availableVoices, setAvailableVoices] = useState(
    /** @type {Array<{ name: string, lang: string, localService?: boolean }>} */ ([])
  );
  const [piperVoices, setPiperVoices] = useState(/** @type {Array<{ name: string, lang: string }>} */ ([]));
  const [selectedPiperModel, setSelectedPiperModel] = useState('');
  const selectedPiperModelRef = useRef('');
  const [autoReadEnabled, setAutoReadEnabled] = useState(() => getVoiceSupport().speechSynthesis);
  const [isListening, setIsListening] = useState(false);
  const [isRecordingAudio, setIsRecordingAudio] = useState(false);
  const [isUploadingVoice, setIsUploadingVoice] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [failedVoicePayload, setFailedVoicePayload] = useState(
    /** @type {{ blob: Blob, mimeType?: string, durationMs?: number } | null} */ (null)
  );
  const [interimTranscript, setInterimTranscript] = useState('');
  const [wakeStatus, setWakeStatus] = useState({
    mode: 'standby',
    interimText: '',
    audioLevel: 0,
    isRecording: false,
    isSpeaking: false,
    isThinking: false,
    isListening: false,
  });
  const [wakeMicEnabled, setWakeMicEnabled] = useState(
    () => typeof window === 'undefined' || window.localStorage?.getItem('rw_ai_wake_mic_enabled') !== 'false'
  );
  const [voiceNotice, setVoiceNotice] = useState('');
  const [speechState, setSpeechState] = useState(
    /** @type {{ state: string, messageIndex: number | null, voiceName?: string | null, voiceLang?: string | null }} */ ({
      state: 'idle',
      messageIndex: null,
      voiceName: null,
      voiceLang: null,
    })
  );
  const scrollRef = useRef(/** @type {HTMLDivElement | null} */ (null));
  const textareaRef = useRef(/** @type {HTMLTextAreaElement | null} */ (null));
  const recognitionRef = useRef(/** @type {ReturnType<typeof createVoiceRecognitionController> | null} */ (null));
  const audioRecorderRef = useRef(/** @type {ReturnType<typeof createAudioRecorderController> | null} */ (null));
  const ttsRef = useRef(/** @type {ReturnType<typeof createSpeechSynthesisController> | null} */ (null));
  const audioPlayerRef = useRef(/** @type {ReturnType<typeof createAudioPlayerController> | null} */ (null));
  const submitVoiceAudioRef = useRef(
    /** @type {((payload: { blob: Blob, mimeType?: string, durationMs?: number }, isRetry?: boolean) => Promise<void>) | null} */ (
      null
    )
  );
  const serverTtsAvailableRef = useRef(false);
  const activeSpeechEngineRef = useRef('browser'); // 'piper' | 'browser'
  const autoReadRef = useRef(autoReadEnabled);
  const voiceLangRef = useRef(voiceLang);
  const messagesRef = useRef(messages);
  const voiceUploadInFlightRef = useRef(false);

  useEffect(() => {
    autoReadRef.current = autoReadEnabled;
  }, [autoReadEnabled]);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => {
    voiceLangRef.current = voiceLang;
    recognitionRef.current?.setLang(voiceLang);
    ttsRef.current?.setLang(voiceLang);
  }, [voiceLang]);

  useEffect(() => {
    const rec = createVoiceRecognitionController({
      lang: voiceLangRef.current,
      onStart: () => {
        setIsListening(true);
        setInterimTranscript('');
        setVoiceNotice('');
      },
      onInterim: (text) => {
        setInterimTranscript(text);
      },
      onFinal: (finalText) => {
        setInterimTranscript('');
        if (!finalText) return;
        // Recognized speech populates input first; user explicitly clicks Send
        setInput((prev) => {
          const base = String(prev || '').trimEnd();
          return base ? `${base} ${finalText}`.slice(0, 2000) : finalText.slice(0, 2000);
        });
      },
      onError: (msg) => {
        setInterimTranscript('');
        if (msg) setVoiceNotice(msg);
      },
      onEnd: () => {
        setIsListening(false);
        setInterimTranscript('');
      },
    });

    const tts = createSpeechSynthesisController({
      lang: voiceLangRef.current,
      onStateChange: (next) => {
        setSpeechState(next);
      },
      onError: (msg) => {
        if (msg) setVoiceNotice(msg);
      },
    });

    const recorder = createAudioRecorderController({
      onStateChange: (recState) => {
        setIsRecordingAudio(recState === 'recording' || recState === 'requesting' || recState === 'stopping');
      },
      onAudioLevel: (lvl) => {
        setAudioLevel(Math.min(100, Math.round(lvl * 300)));
      },
      onComplete: ({ blob, mimeType, durationMs, reason }) => {
        if (reason === 'max-duration') {
          setVoiceNotice('Maximum 60s recording limit reached. Sending your voice command...');
        }
        submitVoiceAudioRef.current?.({ blob, mimeType, durationMs });
      },
      onCancel: () => {
        setIsRecordingAudio(false);
        setAudioLevel(0);
      },
      onError: (msg) => {
        setIsRecordingAudio(false);
        setAudioLevel(0);
        if (msg) setVoiceNotice(msg);
      },
    });

    const audioPlayer = createAudioPlayerController({
      onStateChange: (next) => {
        if (activeSpeechEngineRef.current === 'piper' || next.state !== 'idle') {
          setSpeechState(next);
        }
      },
      onError: (msg) => {
        if (msg) setVoiceNotice(msg);
      },
    });

    recognitionRef.current = rec;
    audioRecorderRef.current = recorder;
    ttsRef.current = tts;
    audioPlayerRef.current = audioPlayer;

    getVoiceTtsStatus()
      .then((res) => {
        if (res?.success && res?.data?.available) {
          serverTtsAvailableRef.current = true;
          if (Array.isArray(res.data.voices)) {
            setPiperVoices(res.data.voices);
          }
        }
      })
      .catch(() => {
        serverTtsAvailableRef.current = false;
      });

    const syncVoices = () => {
      const list = tts.getAvailableVoices();
      const filtered = list.filter((v) => /^(en|hi)\b/i.test(v.lang));
      setAvailableVoices(filtered.length > 0 ? filtered : list);
    };
    syncVoices();
    if (typeof window !== 'undefined' && window.speechSynthesis?.addEventListener) {
      window.speechSynthesis.addEventListener('voiceschanged', syncVoices);
    }

    return () => {
      if (typeof window !== 'undefined' && window.speechSynthesis?.removeEventListener) {
        window.speechSynthesis.removeEventListener('voiceschanged', syncVoices);
      }
      rec.abort();
      recorder.destroy();
      tts.destroy();
      audioPlayer.destroy();
      recognitionRef.current = null;
      audioRecorderRef.current = null;
      ttsRef.current = null;
      audioPlayerRef.current = null;
    };
  }, []);

  const stopAllVoice = () => {
    recognitionRef.current?.abort();
    audioRecorderRef.current?.cancel();
    audioPlayerRef.current?.cancel();
    ttsRef.current?.cancel();
    setIsListening(false);
    setIsRecordingAudio(false);
    setAudioLevel(0);
    setInterimTranscript('');
  };

  const pauseActiveSpeech = () => {
    if (activeSpeechEngineRef.current === 'piper') {
      audioPlayerRef.current?.pause();
    } else {
      ttsRef.current?.pause();
    }
  };

  const resumeActiveSpeech = () => {
    if (activeSpeechEngineRef.current === 'piper') {
      audioPlayerRef.current?.resume();
    } else {
      ttsRef.current?.resume();
    }
  };

  const cancelActiveSpeech = () => {
    audioPlayerRef.current?.cancel();
    ttsRef.current?.cancel();
  };

  /**
   * @param {{ blob: Blob, mimeType?: string, durationMs?: number }} payload
   * @param {boolean} [isRetry]
   */
  const submitVoiceAudio = async ({ blob, mimeType, durationMs }, isRetry = false) => {
    if (!blob || blob.size === 0 || voiceUploadInFlightRef.current || loading) return;

    voiceUploadInFlightRef.current = true;
    setIsUploadingVoice(true);
    setError('');
    setFailedPrompt('');
    setFailedVoicePayload(null);
    if (!isRetry) {
      setVoiceNotice('');
    }
    setNavigatingNotice('');

    const currentMessages = messagesRef.current || [];
    const historyPayload = currentMessages
      .slice(1)
      .filter((m) => !m.isError && m.text)
      .slice(-16)
      .map((m) => ({
        role: /** @type {'user' | 'model'} */ (m.role === 'model' ? 'model' : 'user'),
        text: m.text,
      }));

    const secLabel = (Math.max(0.5, (durationMs || 1000) / 1000)).toFixed(1);
    const timeLabel = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const nextModelMsgIndex = currentMessages.length + 1;

    if (!isRetry) {
      setMessages((prev) => [
        ...prev,
        { role: 'user', text: `🎤 Voice message (${secLabel}s)`, timestamp: timeLabel },
      ]);
    }

    try {
      const res = await sendVoiceInteraction(blob, {
        history: historyPayload,
        languageHint: voiceLangRef.current,
        mimeType,
      });

      if (!res || !res.success || !res.data) {
        setError(res?.message || 'Unable to process voice recording. Please try again.');
        setFailedVoicePayload({ blob, mimeType, durationMs });
        return;
      }

      const { reply, intent, toolsUsed, action, pendingConfirmation } = res.data;
      const safeReplyText = reply || 'Done.';

      setMessages((prev) => [
        ...prev,
        {
          role: 'model',
          text: safeReplyText,
          intent: intent || null,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          toolsUsed: Array.isArray(toolsUsed) ? toolsUsed : [],
          action: action || null,
          pendingConfirmation: pendingConfirmation || null,
          confirmationState: pendingConfirmation ? 'pending' : null,
          confirmationMessage: '',
        },
      ]);

      let willNavigate = false;
      if (action && action.type === 'NAVIGATE') {
        const isAuthenticated =
          localStorage.getItem('isLoggedIn') === 'true' && Boolean(localStorage.getItem('adminToken'));
        const resolution = resolveNavigationTargetRoute(action, {
          isAuthenticated,
          canAccessClients,
          canAccessCompanyLeads,
        });

        if (!resolution.allowed) {
          setError(resolution.reason || 'Navigation is not permitted for your account.');
          return;
        }

        willNavigate = true;
        stopAllVoice();
        const label =
          action.target === 'COMPANY_LEADS' ? 'Company Leads' : 'Client Management';
        setNavigatingNotice(`Opening ${label}...`);
        setTimeout(() => {
          navigate(resolution.route);
        }, 180);
      }

      if (!willNavigate && autoReadRef.current && voiceSupport.speechSynthesis) {
        speakAssistantReply(safeReplyText, nextModelMsgIndex);
      }
    } catch (err) {
      setError(err?.message || 'Failed to upload voice recording to the backend.');
      setFailedVoicePayload({ blob, mimeType, durationMs });
    } finally {
      voiceUploadInFlightRef.current = false;
      setIsUploadingVoice(false);
    }
  };

  useEffect(() => {
    submitVoiceAudioRef.current = submitVoiceAudio;
  });

  const speakAssistantReply = async (rawReply, msgIndex) => {
    const cleanText = sanitizeTextForSpeech(rawReply);
    if (!cleanText) return;
    const chunks = formatReplyForSpeech(rawReply);
    if (chunks.length === 0) return;

    // Never allow mic capture to overlap with spoken TTS output
    recognitionRef.current?.abort();
    setIsListening(false);
    setInterimTranscript('');
    cancelActiveSpeech();

    const effectiveLang = detectSpeechLang(rawReply, voiceLangRef.current);

    if (
      serverTtsAvailableRef.current &&
      selectedPiperModelRef.current !== '__browser__' &&
      audioPlayerRef.current?.isSupported()
    ) {
      try {
        activeSpeechEngineRef.current = 'piper';
        const { blob, voiceName } = await synthesizeVoiceSpeech({
          text: cleanText,
          lang: effectiveLang,
          rate: 1.0,
          modelName: selectedPiperModelRef.current || '',
        });
        const started = await audioPlayerRef.current.playBlob(blob, {
          messageIndex: msgIndex,
          voiceName,
          voiceLang: effectiveLang,
        });
        if (started) return;
      } catch {
        // Fall through cleanly to browser speechSynthesis
      }
    }

    if (voiceSupport.speechSynthesis && ttsRef.current) {
      activeSpeechEngineRef.current = 'browser';
      ttsRef.current.speakChunks(chunks, { lang: effectiveLang, messageIndex: msgIndex });
    }
  };

  const handleToggleMic = () => {
    if (loading || isUploadingVoice) return;
    setVoiceNotice('');

    if (audioRecorderSupport.supported) {
      if (isRecordingAudio) {
        audioRecorderRef.current?.stop('manual');
        return;
      }
      // Cancel active TTS before recording so speaker output is not captured
      ttsRef.current?.cancel();
      audioRecorderRef.current?.start();
      return;
    }

    if (!voiceSupport.speechRecognition) {
      setVoiceNotice('Voice input requires Chrome or a browser supporting MediaRecorder or Web Speech API. Text chat works normally.');
      return;
    }
    if (isListening) {
      recognitionRef.current?.stop();
      return;
    }
    // Cancel active TTS before listening so speaker output is not captured
    ttsRef.current?.cancel();
    recognitionRef.current?.start(voiceLangRef.current);
  };

  const handleToggleAutoRead = () => {
    setAutoReadEnabled((prev) => {
      const next = !prev;
      if (!next) {
        ttsRef.current?.cancel();
      }
      return next;
    });
  };

  const handleLogoutClick = () => {
    stopAllVoice();
    onLogout?.();
  };

  useEffect(() => {
    saveChatSession(sessionKey, messages);
  }, [sessionKey, messages]);

  // Sync messages when background wake-word assistant updates the shared chat session
  useEffect(() => {
    const handleWakeSync = (e) => {
      if (e?.detail?.sessionKey === sessionKey && Array.isArray(e.detail.messages)) {
        setMessages(e.detail.messages);
      }
    };
    const handleWakeStatus = (e) => {
      if (e?.detail) {
        setWakeStatus((prev) => ({ ...prev, ...e.detail }));
      }
    };
    const handleWakeMicToggle = (e) => {
      setWakeMicEnabled(e?.detail?.enabled !== false);
    };
    window.addEventListener('rw-wake-chat-sync', handleWakeSync);
    window.addEventListener('rw-wake-status', handleWakeStatus);
    window.addEventListener('rw-wake-mic-toggle', handleWakeMicToggle);
    return () => {
      window.removeEventListener('rw-wake-chat-sync', handleWakeSync);
      window.removeEventListener('rw-wake-status', handleWakeStatus);
      window.removeEventListener('rw-wake-mic-toggle', handleWakeMicToggle);
    };
  }, [sessionKey]);

  // Pause global wake-word listener whenever AutomationCenter's own mic or TTS playback is active
  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent('rw-automation-mic-state', {
        detail: { busy: Boolean(isListening || isRecordingAudio || speechState.state !== 'idle') },
      })
    );
    return () => {
      window.dispatchEvent(
        new CustomEvent('rw-automation-mic-state', {
          detail: { busy: false },
        })
      );
    };
  }, [isListening, isRecordingAudio, speechState.state]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, loading, error]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [input]);

  const handleReset = () => {
    stopAllVoice();
    const fresh = [createWelcomeMessage()];
    clearChatSession(sessionKey);
    setMessages(fresh);
    setError('');
    setFailedPrompt('');
    setFailedVoicePayload(null);
    setVoiceNotice('');
    setNavigatingNotice('');
  };

  /** @param {string} [overrideText] */
  const handleSubmit = async (overrideText) => {
    const trimmed = String(overrideText !== undefined ? overrideText : input).trim();
    if (!trimmed || loading) return;

    // Stop any previous voice playback or active listening when submitting
    stopAllVoice();
    setError('');
    setFailedPrompt('');
    setVoiceNotice('');
    setNavigatingNotice('');

    // Build bounded prior user/model history from non-welcome conversational turns
    const historyPayload = messages
      .slice(1)
      .filter((m) => !m.isError && m.text)
      .slice(-16)
      .map((m) => ({
        role: /** @type {'user' | 'model'} */ (m.role === 'model' ? 'model' : 'user'),
        text: m.text,
      }));

    const timeLabel = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const nextModelMsgIndex = messages.length + 1;
    setMessages((prev) => [...prev, { role: 'user', text: trimmed, timestamp: timeLabel }]);
    if (overrideText === undefined) setInput('');
    setLoading(true);

    try {
      const res = await sendAiChatMessage(trimmed, historyPayload);

      if (!res || !res.success || !res.data) {
        setError(res?.message || 'Unable to process your request. Please try again.');
        setFailedPrompt(trimmed);
        return;
      }

      const { reply, intent, toolsUsed, action, pendingConfirmation } = res.data;
      const safeReplyText = reply || 'Done.';

      setMessages((prev) => [
        ...prev,
        {
          role: 'model',
          text: safeReplyText,
          intent: intent || null,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          toolsUsed: Array.isArray(toolsUsed) ? toolsUsed : [],
          action: action || null,
          pendingConfirmation: pendingConfirmation || null,
          confirmationState: pendingConfirmation ? 'pending' : null,
          confirmationMessage: '',
        },
      ]);

      let willNavigate = false;
      if (action && action.type === 'NAVIGATE') {
        const isAuthenticated =
          localStorage.getItem('isLoggedIn') === 'true' && Boolean(localStorage.getItem('adminToken'));
        const resolution = resolveNavigationTargetRoute(action, {
          isAuthenticated,
          canAccessClients,
          canAccessCompanyLeads,
        });

        if (!resolution.allowed) {
          setError(resolution.reason || 'Navigation is not permitted for your account.');
          return;
        }

        willNavigate = true;
        stopAllVoice();
        const label =
          action.target === 'COMPANY_LEADS' ? 'Company Leads' : 'Client Management';
        setNavigatingNotice(`Opening ${label}...`);
        setTimeout(() => {
          navigate(resolution.route);
        }, 180);
      }

      // Do not speak navigation responses that are about to unmount this view
      if (!willNavigate && autoReadRef.current && voiceSupport.speechSynthesis) {
        speakAssistantReply(safeReplyText, nextModelMsgIndex);
      }
    } catch (err) {
      setError(err?.message || 'Failed to connect to the Automation backend.');
      setFailedPrompt(trimmed);
    } finally {
      setLoading(false);
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  const handleConfirmOperation = async (msgIndex, confirmationId, operation) => {
    if (!confirmationId || processingConfirmationId) return;
    setProcessingConfirmationId(confirmationId);
    setError('');

    const isCrmOp = ['CRM_CREATE_LEAD', 'CRM_UPDATE_LEAD', 'CRM_DELETE_LEAD'].includes(operation);

    try {
      const res = isCrmOp
        ? await confirmAiCrmAction(confirmationId)
        : await confirmAiOperation(confirmationId);
      if (res && res.success && res.data) {
        setMessages((prev) =>
          prev.map((m, idx) =>
            idx === msgIndex
              ? {
                ...m,
                confirmationState: 'confirmed',
                confirmationMessage: res.data.message || 'Operation completed successfully.',
              }
              : m
          )
        );
      } else {
        const errMsg = res?.message || 'Confirmation failed.';
        setMessages((prev) =>
          prev.map((m, idx) =>
            idx === msgIndex
              ? {
                ...m,
                confirmationState: 'error',
                confirmationMessage: errMsg,
              }
              : m
          )
        );
      }
    } catch (err) {
      const errMsg = err?.message || 'Failed to execute confirmed operation.';
      setMessages((prev) =>
        prev.map((m, idx) =>
          idx === msgIndex
            ? {
              ...m,
              confirmationState: 'error',
              confirmationMessage: errMsg,
            }
            : m
        )
      );
    } finally {
      setProcessingConfirmationId(null);
    }
  };

  const handleCancelOperation = async (msgIndex, confirmationId, operation) => {
    if (!confirmationId || processingConfirmationId) return;
    setProcessingConfirmationId(confirmationId);
    setError('');

    const isCrmOp = ['CRM_CREATE_LEAD', 'CRM_UPDATE_LEAD', 'CRM_DELETE_LEAD'].includes(operation);

    try {
      const res = isCrmOp
        ? await cancelAiCrmAction(confirmationId)
        : await cancelAiOperation(confirmationId);
      if (res && res.success) {
        setMessages((prev) =>
          prev.map((m, idx) =>
            idx === msgIndex
              ? {
                ...m,
                confirmationState: 'cancelled',
                confirmationMessage: 'Operation cancelled. No database changes were made.',
              }
              : m
          )
        );
      } else {
        setMessages((prev) =>
          prev.map((m, idx) =>
            idx === msgIndex
              ? {
                ...m,
                confirmationState: 'error',
                confirmationMessage: res?.message || 'Unable to cancel pending confirmation.',
              }
              : m
          )
        );
      }
    } catch (err) {
      setMessages((prev) =>
        prev.map((m, idx) =>
          idx === msgIndex
            ? {
              ...m,
              confirmationState: 'error',
              confirmationMessage: err?.message || 'Failed to cancel confirmation.',
            }
            : m
        )
      );
    } finally {
      setProcessingConfirmationId(null);
    }
  };

  return (
    <div className="relative min-h-screen w-full overflow-x-hidden bg-[#05080d] text-white flex flex-col selection:bg-cyan-400/30 selection:text-white">
      {/* Real-time 3D Liquid-Silver Orb & Rocky Terrain Backdrop (from Screen Recording) */}
      <LiquidOrbBackdrop />

      {/* Sleek Cold-Slate Frosted Top Bar */}
      <header className="relative z-30 border-b border-white/[0.08] bg-[#05080d]/55 backdrop-blur-xl px-4 sm:px-8 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-full bg-gradient-to-br from-cyan-400/20 via-white/[0.08] to-slate-900/60 border border-cyan-300/35 flex items-center justify-center shadow-[0_0_20px_rgba(34,211,238,0.25),inset_0_1px_0_rgba(255,255,255,0.25)] shrink-0">
            <RiBrain2Fill className="w-5 h-5 text-cyan-300" />
          </div>
          <div>
            <h1 className="text-sm font-bold text-white tracking-tight">
              RizeWorld AI Automation Center
            </h1>
            <div className="flex items-center gap-2 text-[11px] text-slate-400">
              <span className="inline-flex items-center gap-1 text-cyan-300 font-medium">
                <ShieldCheck className="w-3.5 h-3.5" />
                Protected Mode
              </span>
              <span>•</span>
              <span className="truncate max-w-[160px] sm:max-w-xs text-slate-300">{adminEmail}</span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(voiceSupport.speechRecognition || voiceSupport.speechSynthesis) && (
            <select
              aria-label="Voice language"
              title="Voice input and speech language"
              value={voiceLang}
              onChange={(e) => {
                const nextLang = e.target.value;
                setVoiceLang(nextLang);
                try {
                  localStorage.setItem('rw_ai_voice_lang', nextLang);
                } catch {}
                window.dispatchEvent(
                  new CustomEvent('rw-voice-lang-change', { detail: { lang: nextLang } })
                );
              }}
              disabled={isListening}
              className="px-3 py-1.5 rounded-full text-xs font-medium text-slate-200 bg-[#0b1119]/75 hover:bg-white/[0.12] border border-white/15 backdrop-blur-md focus:outline-none focus:border-cyan-300/60 disabled:opacity-50 transition-all"
            >
              {SUPPORTED_VOICE_LANGS.map((l) => (
                <option key={l.code} value={l.code} className="bg-[#090e15] text-white">
                  {l.shortLabel}
                </option>
              ))}
            </select>
          )}

          {piperVoices.length > 0 ? (
            <select
              aria-label="Piper Neural Voice"
              title="Select Piper Neural Voice (Auto switches between English & Hindi)"
              value={selectedPiperModel}
              onChange={(e) => {
                const m = e.target.value;
                setSelectedPiperModel(m);
                selectedPiperModelRef.current = m;
              }}
              className="max-w-[175px] px-3 py-1.5 rounded-full text-xs font-medium text-slate-200 bg-[#0b1119]/75 hover:bg-white/[0.12] border border-white/15 backdrop-blur-md focus:outline-none focus:border-cyan-300/60 transition-all"
            >
              <option value="" className="bg-[#090e15] text-white">
                Auto (Neural TTS)
              </option>
              {piperVoices.map((v) => (
                <option key={v.name} value={v.name} className="bg-[#090e15] text-white">
                  {v.name} ({v.lang})
                </option>
              ))}
              <option value="__browser__" className="bg-[#090e15] text-white">
                Browser Voice (Edge / Chrome)
              </option>
            </select>
          ) : (
            voiceSupport.speechSynthesis && availableVoices.length > 0 && (
              <select
                aria-label="Speech voice"
                title="Select speech voice (Auto picks Enhanced/Natural voice)"
                value={selectedVoiceName}
                onChange={(e) => {
                  const name = e.target.value;
                  setSelectedVoiceName(name);
                  ttsRef.current?.setPreferredVoice(name);
                }}
                className="hidden sm:block max-w-[155px] px-3 py-1.5 rounded-full text-xs font-medium text-slate-200 bg-[#0b1119]/75 hover:bg-white/[0.12] border border-white/15 backdrop-blur-md focus:outline-none focus:border-cyan-300/60 transition-all"
              >
                <option value="" className="bg-[#090e15] text-white">
                  Auto (Best Voice)
                </option>
                {availableVoices.map((v) => (
                  <option key={`${v.name}-${v.lang}`} value={v.name} className="bg-[#090e15] text-white">
                    {v.name} ({v.lang})
                  </option>
                ))}
              </select>
            )
          )}

          {(voiceSupport.speechRecognition || audioRecorderSupport.supported) && (
            <button
              type="button"
              onClick={() => {
                const next = !wakeMicEnabled;
                setWakeMicEnabled(next);
                try {
                  localStorage.setItem('rw_ai_wake_mic_enabled', String(next));
                } catch {}
                window.dispatchEvent(new CustomEvent('rw-wake-mic-toggle', { detail: { enabled: next } }));
              }}
              aria-pressed={wakeMicEnabled}
              aria-label={wakeMicEnabled ? 'Turn off AI wake microphone' : 'Turn on AI wake microphone'}
              title={wakeMicEnabled ? 'AI Wake Mic: On (click to turn off)' : 'AI Wake Mic: Off (click to turn on)'}
              className={`inline-flex items-center gap-2 pl-3 pr-1.5 py-1 rounded-full text-xs font-medium border backdrop-blur-md transition-all ${wakeMicEnabled
                ? 'text-white bg-[#0b1119]/80 border-emerald-400/35 hover:bg-white/[0.12]'
                : 'text-slate-400 bg-[#0b1119]/65 border-white/15 hover:bg-white/[0.1] hover:text-slate-200'
                }`}
            >
              <span className="hidden md:inline">{wakeMicEnabled ? 'AI Mic On' : 'AI Mic Off'}</span>
              <span
                className={`w-6 h-6 rounded-full flex items-center justify-center transition-colors ${wakeMicEnabled
                  ? 'bg-emerald-400 text-neutral-950 shadow-[0_0_12px_rgba(52,211,153,0.5)]'
                  : 'bg-white/10 text-slate-300'
                  }`}
              >
                {wakeMicEnabled ? <Mic className="w-3.5 h-3.5" /> : <MicOff className="w-3.5 h-3.5" />}
              </span>
            </button>
          )}

          {voiceSupport.speechSynthesis && (
            <button
              type="button"
              onClick={handleToggleAutoRead}
              aria-pressed={autoReadEnabled}
              aria-label={autoReadEnabled ? 'Disable automatic voice replies' : 'Enable automatic voice replies'}
              title={autoReadEnabled ? 'Auto-Read: On (click to mute automatic replies)' : 'Auto-Read: Off (click to enable)'}
              className={`inline-flex items-center gap-2 pl-3 pr-1.5 py-1 rounded-full text-xs font-medium border backdrop-blur-md transition-all ${autoReadEnabled
                ? 'text-white bg-[#0b1119]/80 border-white/25 hover:bg-white/[0.12]'
                : 'text-slate-400 bg-[#0b1119]/65 border-white/15 hover:bg-white/[0.1] hover:text-slate-200'
                }`}
            >
              <span className="hidden md:inline">{autoReadEnabled ? 'Voice On' : 'Voice Off'}</span>
              <span
                className={`w-6 h-6 rounded-full flex items-center justify-center transition-colors ${autoReadEnabled
                  ? 'bg-cyan-400 text-neutral-950 shadow-[0_0_12px_rgba(34,211,238,0.5)]'
                  : 'bg-white/10 text-slate-300'
                  }`}
              >
                {autoReadEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              stopAllVoice();
              navigate('/portal');
            }}
            title="Open Full Admin Portal"
            className="inline-flex items-center gap-2 pl-3.5 pr-1.5 py-1 rounded-full text-xs font-semibold text-white bg-[#0b1119]/80 hover:bg-white/[0.14] border border-white/20 backdrop-blur-md transition-all"
          >
            <span className="hidden sm:inline">Admin Portal</span>
            <span className="w-6 h-6 rounded-full bg-cyan-400 text-neutral-950 flex items-center justify-center shadow-[0_0_12px_rgba(34,211,238,0.45)]">
              <LayoutDashboard className="w-3.5 h-3.5" />
            </span>
          </button>
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium text-slate-200 bg-[#0b1119]/75 hover:bg-white/[0.12] border border-white/15 backdrop-blur-md transition-all"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">New Chat</span>
          </button>
          {typeof toggleTheme === 'function' && (
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'light' ? 'Switch to Dark Mode' : 'Switch to Light Mode'}
              title={theme === 'light' ? 'Switch Admin Portal to Dark Mode' : 'Switch Admin Portal to Light Mode'}
              className="w-8 h-8 rounded-full bg-[#0b1119]/75 hover:bg-white/[0.14] border border-white/15 text-slate-300 hover:text-white flex items-center justify-center backdrop-blur-md transition-all"
            >
              {theme === 'light' ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
            </button>
          )}
          <button
            type="button"
            onClick={handleLogoutClick}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium text-slate-200 hover:text-rose-300 bg-[#0b1119]/75 hover:bg-rose-500/15 border border-white/15 hover:border-rose-400/30 backdrop-blur-md transition-all"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Logout</span>
          </button>
        </div>
      </header>

      {/* Main Chat Workspace Floating Over the 3D Liquid Orb */}
      <main className="relative z-10 flex-1 flex flex-col items-center justify-center max-w-4xl w-full mx-auto px-3 sm:px-6 pt-4 pb-6">
        {/* Video-Inspired Hero Typography */}
        <div className="text-center mb-3 select-none">
          <h2 className="text-2xl sm:text-4xl font-semibold tracking-tight text-white drop-shadow-[0_2px_20px_rgba(0,0,0,0.65)]">
            We assist. We spark{' '}
            <span className="italic font-light text-slate-200">insights.</span>
          </h2>
        </div>

        {/* Translucent Glass Chatbox (light subtle tint so the rotating 3D liquid orb remains sharp behind it) */}
        <section className="relative z-20 w-full rounded-[28px] bg-[#050910]/24 backdrop-blur-[3px] border border-white/15 shadow-[inset_0_1px_1px_rgba(255,255,255,0.18),0_24px_80px_rgba(0,0,0,0.55)] p-4 sm:p-6 flex flex-col">
          {/* Conversation Feed */}
          <div className="flex-1 min-h-[270px] max-h-[48vh] overflow-y-auto space-y-4 pr-1">
            {messages.map((msg, idx) => {
              const isUser = msg.role === 'user';
              return (
                <div
                  key={idx}
                  className={`flex items-start gap-3 ${isUser ? 'flex-row-reverse' : 'flex-row'}`}
                >
                  <div
                    className={`w-8 h-8 rounded-full shrink-0 flex items-center justify-center ${isUser
                      ? 'bg-white text-neutral-950 shadow-[0_0_16px_rgba(255,255,255,0.3)]'
                      : 'bg-cyan-400/15 border border-cyan-300/30 text-cyan-300'
                      }`}
                  >
                    {isUser ? <UserIcon className="w-4 h-4" /> : <Bot className="w-4 h-4" />}
                  </div>

                  <div
                    className={`max-w-[82%] rounded-2xl px-4 py-3 text-sm whitespace-pre-wrap leading-relaxed backdrop-blur-md ${isUser
                      ? 'bg-white/[0.16] text-white border border-white/25 rounded-tr-sm shadow-[0_4px_24px_rgba(255,255,255,0.06)]'
                      : 'bg-[#070d16]/76 text-slate-100 border border-white/15 rounded-tl-sm'
                      }`}
                  >
                    {(msg.timestamp || (!isUser && msg.intent && INTENT_LABELS[msg.intent]) || (!isUser && voiceSupport.speechSynthesis)) && (
                      <div className={`flex items-center gap-2 mb-1.5 text-[10px] ${isUser ? 'justify-end text-neutral-300' : 'text-neutral-400'}`}>
                        {!isUser && msg.intent && INTENT_LABELS[msg.intent] && (
                          <span className="px-2 py-0.5 rounded-full bg-white/[0.06] border border-white/15 text-neutral-200 font-medium">
                            {INTENT_LABELS[msg.intent]}
                          </span>
                        )}
                        {msg.timestamp && <span>{msg.timestamp}</span>}
                        {!isUser && voiceSupport.speechSynthesis && formatReplyForSpeech(msg.text).length > 0 && (
                          <span className="ml-auto inline-flex items-center gap-1">
                            {speechState.messageIndex === idx && speechState.state !== 'idle' ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() =>
                                    speechState.state === 'paused'
                                      ? resumeActiveSpeech()
                                      : pauseActiveSpeech()
                                  }
                                  aria-label={speechState.state === 'paused' ? 'Resume reading reply' : 'Pause reading reply'}
                                  title={speechState.state === 'paused' ? 'Resume' : 'Pause'}
                                  className="p-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.14] border border-white/10 text-amber-300 transition-colors"
                                >
                                  {speechState.state === 'paused' ? (
                                    <Play className="w-3 h-3" />
                                  ) : (
                                    <Pause className="w-3 h-3" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={cancelActiveSpeech}
                                  aria-label="Stop reading reply"
                                  title="Stop speaking"
                                  className="p-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/25 text-rose-300 transition-colors"
                                >
                                  <Square className="w-3 h-3" />
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => speakAssistantReply(msg.text, idx)}
                                aria-label="Listen to assistant reply"
                                title="Listen to this response"
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/[0.05] hover:bg-white/[0.12] border border-white/10 text-neutral-300 hover:text-white transition-colors"
                              >
                                <Volume2 className="w-3 h-3" />
                                <span>Listen</span>
                              </button>
                            )}
                          </span>
                        )}
                      </div>
                    )}
                    <div>{msg.text}</div>

                    {msg.action && msg.action.type === 'NAVIGATE' && (msg.action.target === 'CLIENTS' || msg.action.target === 'COMPANY_LEADS') && (
                      <div className="mt-2.5 pt-2 border-t border-white/10 flex items-center gap-2 text-xs text-emerald-300">
                        <Users className="w-3.5 h-3.5" />
                        <span>
                          {msg.action.target === 'COMPANY_LEADS'
                            ? 'Action: Open Company Leads'
                            : 'Action: Open Client Management'}
                        </span>
                      </div>
                    )}

                    {msg.pendingConfirmation && msg.pendingConfirmation.preview && (
                      <div className="mt-3 rounded-2xl bg-black/55 border border-white/15 p-3 space-y-2.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-amber-300">
                            {msg.pendingConfirmation.preview.title}
                          </span>
                          {msg.confirmationState === 'pending' && (
                            <span className="text-[10px] text-neutral-400">
                              Expires in ~{Math.max(1, Math.round((msg.pendingConfirmation.ttlSeconds || 300) / 60))}m
                            </span>
                          )}
                        </div>

                        {msg.pendingConfirmation.preview.warning && (
                          <div className="flex items-start gap-1.5 p-2 rounded-xl bg-rose-500/15 border border-rose-400/30 text-rose-200">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                            <span>{msg.pendingConfirmation.preview.warning}</span>
                          </div>
                        )}

                        {Array.isArray(msg.pendingConfirmation.preview.changes) &&
                          msg.pendingConfirmation.preview.changes.length > 0 && (
                            <div className="space-y-1 bg-white/[0.03] rounded-xl p-2.5 border border-white/10">
                              {msg.pendingConfirmation.preview.changes.map((ch, cIdx) => (
                                <div key={cIdx} className="flex flex-wrap justify-between gap-2 text-[11px]">
                                  <span className="text-neutral-400 font-medium">{ch.field}:</span>
                                  <span className="text-white">
                                    {ch.currentValue !== undefined && ch.currentValue !== ''
                                      ? `${ch.currentValue} → ${ch.proposedValue}`
                                      : ch.proposedValue}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}

                        {msg.confirmationState === 'pending' && (
                          <div className="flex items-center gap-2 pt-1">
                            <button
                              type="button"
                              disabled={Boolean(processingConfirmationId)}
                              onClick={() =>
                                handleConfirmOperation(
                                  idx,
                                  msg.pendingConfirmation.confirmationId,
                                  msg.pendingConfirmation.operation
                                )
                              }
                              className={`inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-semibold transition-all disabled:opacity-50 ${['CRM_DELETE_LEAD', 'EMP_DELETE', 'TX_DELETE'].includes(msg.pendingConfirmation.operation)
                                ? 'bg-rose-500 hover:bg-rose-400 text-white shadow-[0_0_18px_rgba(244,63,94,0.35)]'
                                : 'bg-white hover:bg-neutral-100 text-neutral-950 shadow-[0_0_18px_rgba(255,255,255,0.3)]'
                                }`}
                            >
                              {processingConfirmationId === msg.pendingConfirmation.confirmationId ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <CheckCircle2 className="w-3.5 h-3.5" />
                              )}
                              <span>{msg.pendingConfirmation.preview.confirmLabel || 'Confirm'}</span>
                            </button>

                            <button
                              type="button"
                              disabled={Boolean(processingConfirmationId)}
                              onClick={() =>
                                handleCancelOperation(
                                  idx,
                                  msg.pendingConfirmation.confirmationId,
                                  msg.pendingConfirmation.operation
                                )
                              }
                              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium text-neutral-300 bg-white/[0.06] hover:bg-white/[0.12] border border-white/15 transition-all disabled:opacity-50"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              <span>Cancel</span>
                            </button>
                          </div>
                        )}

                        {msg.confirmationState === 'confirmed' && (
                          <div className="flex items-center gap-1.5 text-emerald-300 font-medium pt-1">
                            <CheckCircle2 className="w-4 h-4 shrink-0" />
                            <span>{msg.confirmationMessage}</span>
                          </div>
                        )}

                        {msg.confirmationState === 'cancelled' && (
                          <div className="flex items-center gap-1.5 text-neutral-400 font-medium pt-1">
                            <XCircle className="w-4 h-4 shrink-0" />
                            <span>{msg.confirmationMessage}</span>
                          </div>
                        )}

                        {msg.confirmationState === 'error' && (
                          <div className="flex items-center gap-1.5 text-rose-300 font-medium pt-1">
                            <AlertCircle className="w-4 h-4 shrink-0" />
                            <span>{msg.confirmationMessage}</span>
                          </div>
                        )}
                      </div>
                    )}

                    {msg.toolsUsed && msg.toolsUsed.length > 0 && (
                      <div className="mt-2.5 pt-2 border-t border-white/10 flex flex-wrap gap-1.5">
                        {msg.toolsUsed.map((t, tIdx) => (
                          <span
                            key={tIdx}
                            className="px-2.5 py-0.5 rounded-full bg-white/[0.06] border border-white/15 text-[11px] text-amber-200"
                          >
                            {t.name}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}

            {(loading || isUploadingVoice) && (
              <div className="flex items-start gap-3">
                <div className="w-8 h-8 rounded-xl shrink-0 flex items-center justify-center bg-white/[0.06] border border-white/15 text-amber-300">
                  <Bot className="w-4 h-4" />
                </div>
                <div className="rounded-2xl rounded-tl-sm bg-black/45 border border-white/10 px-4 py-3 flex items-center gap-2 text-xs sm:text-sm text-neutral-300 backdrop-blur-md">
                  <Loader2 className="w-4 h-4 animate-spin text-amber-300" />
                  <span>{isUploadingVoice ? 'Processing voice command...' : 'Thinking...'}</span>
                </div>
              </div>
            )}

            {navigatingNotice && (
              <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-2xl bg-emerald-500/15 border border-emerald-400/30 text-emerald-200 text-xs font-medium">
                <Users className="w-4 h-4" />
                <span>{navigatingNotice}</span>
              </div>
            )}

            {error && (
              <div className="flex items-start justify-between gap-3 px-3.5 py-2.5 rounded-2xl bg-rose-500/15 border border-rose-400/30 text-rose-200 text-xs sm:text-sm">
                <div className="flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
                {failedPrompt && !loading && !isUploadingVoice && (
                  <button
                    type="button"
                    onClick={() => handleSubmit(failedPrompt)}
                    className="shrink-0 inline-flex items-center gap-1 px-3 py-1 rounded-full bg-white text-neutral-950 text-xs font-semibold shadow-[0_0_16px_rgba(255,255,255,0.25)] hover:bg-neutral-100 transition-all"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Retry</span>
                  </button>
                )}
                {failedVoicePayload && !loading && !isUploadingVoice && (
                  <button
                    type="button"
                    onClick={() => submitVoiceAudio(failedVoicePayload, true)}
                    className="shrink-0 inline-flex items-center gap-1 px-3 py-1 rounded-full bg-white text-neutral-950 text-xs font-semibold shadow-[0_0_16px_rgba(255,255,255,0.25)] hover:bg-neutral-100 transition-all"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Retry Voice</span>
                  </button>
                )}
              </div>
            )}

            <div ref={scrollRef} />
          </div>

          {/* Live Voice Status & Non-Blocking Mic Notices */}
          {(isRecordingAudio ||
            isListening ||
            isUploadingVoice ||
            speechState.state !== 'idle' ||
            voiceNotice ||
            wakeStatus.mode === 'active' ||
            wakeStatus.interimText ||
            wakeStatus.isThinking ||
            wakeStatus.isSpeaking) && (
            <div aria-live="polite" className="mt-3 space-y-1.5">
              {isRecordingAudio && (
                <div className="flex items-center justify-between gap-3 px-3.5 py-2 rounded-2xl bg-rose-500/15 border border-rose-400/30 text-rose-100 text-xs backdrop-blur-md">
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-pulse shrink-0" />
                    <span className="font-medium shrink-0">
                      Recording ({voiceLang === 'hi-IN' ? 'Hindi' : 'EN / Hinglish'}) — auto-sends on silence
                    </span>
                    <div className="w-20 h-1.5 rounded-full bg-white/10 overflow-hidden shrink-0" aria-label="Microphone audio level">
                      <div
                        className="h-full bg-amber-400 transition-all duration-75"
                        style={{ width: `${Math.max(8, audioLevel)}%` }}
                      />
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => audioRecorderRef.current?.stop('manual')}
                      className="px-3 py-1 rounded-full bg-white text-neutral-950 text-[11px] font-semibold shadow-[0_0_14px_rgba(255,255,255,0.28)]"
                    >
                      Send Now
                    </button>
                    <button
                      type="button"
                      onClick={() => audioRecorderRef.current?.cancel()}
                      className="px-2.5 py-1 rounded-full bg-white/10 hover:bg-white/20 border border-white/15 text-white text-[11px]"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {isListening && (
                <div className="flex items-center justify-between gap-2 px-3.5 py-2 rounded-2xl bg-white/[0.06] border border-white/15 text-neutral-100 text-xs backdrop-blur-md">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse shrink-0" />
                    <span className="font-medium shrink-0">
                      Listening ({voiceLang === 'hi-IN' ? 'Hindi' : 'EN / Hinglish'})...
                    </span>
                    {interimTranscript && (
                      <span className="truncate text-neutral-300 italic">{interimTranscript}</span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => recognitionRef.current?.stop()}
                    className="shrink-0 px-3 py-0.5 rounded-full bg-white/10 hover:bg-white/20 border border-white/15 text-white text-[11px]"
                  >
                    Stop
                  </button>
                </div>
              )}

              {!isListening &&
                !isRecordingAudio &&
                (wakeStatus.mode === 'active' ||
                  wakeStatus.isRecording ||
                  wakeStatus.interimText ||
                  wakeStatus.isThinking ||
                  wakeStatus.isSpeaking) && (
                  <div className="flex items-center justify-between gap-3 px-3.5 py-2 rounded-2xl bg-white/[0.06] border border-white/15 text-neutral-100 text-xs backdrop-blur-md">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse shrink-0" />
                      <span className="font-medium shrink-0">
                        {wakeStatus.isSpeaking
                          ? 'RizeWorld AI speaking...'
                          : wakeStatus.isThinking
                            ? 'RizeWorld AI thinking...'
                            : wakeStatus.isRecording
                              ? 'RizeWorld AI active — listening (auto-sends on pause)...'
                              : wakeStatus.mode === 'active'
                                ? 'RizeWorld AI active — listening...'
                                : 'Listening:'}
                      </span>
                      {wakeStatus.interimText && (
                        <span className="truncate text-neutral-300 italic">{wakeStatus.interimText}</span>
                      )}
                    </div>
                    {wakeStatus.isRecording && (
                      <div className="w-20 h-1.5 rounded-full bg-white/10 overflow-hidden shrink-0" aria-label="Wake microphone audio level">
                        <div
                          className="h-full bg-emerald-400 transition-all duration-75"
                          style={{ width: `${Math.max(8, wakeStatus.audioLevel || 0)}%` }}
                        />
                      </div>
                    )}
                  </div>
                )}

              {speechState.state !== 'idle' && (
                <div className="flex items-center justify-between gap-2 px-3.5 py-2 rounded-2xl bg-white/[0.05] border border-white/15 text-neutral-200 text-xs backdrop-blur-md">
                  <div className="flex items-center gap-2 min-w-0">
                    <Volume2 className="w-3.5 h-3.5 text-amber-300 animate-pulse shrink-0" />
                    <span className="truncate">
                      {speechState.state === 'paused'
                        ? 'Voice playback paused'
                        : speechState.voiceName
                          ? `Speaking (${speechState.voiceName})...`
                          : 'Speaking assistant response...'}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        speechState.state === 'paused'
                          ? resumeActiveSpeech()
                          : pauseActiveSpeech()
                      }
                      aria-label={speechState.state === 'paused' ? 'Resume voice playback' : 'Pause voice playback'}
                      className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-white/[0.07] hover:bg-white/[0.15] border border-white/15 text-[11px]"
                    >
                      {speechState.state === 'paused' ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
                      <span>{speechState.state === 'paused' ? 'Resume' : 'Pause'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={cancelActiveSpeech}
                      aria-label="Stop voice playback"
                      className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/30 text-rose-200 text-[11px]"
                    >
                      <Square className="w-3 h-3" />
                      <span>Stop</span>
                    </button>
                  </div>
                </div>
              )}

              {voiceNotice && (
                <div className="flex items-center justify-between gap-2 px-3.5 py-2 rounded-2xl bg-amber-500/15 border border-amber-400/30 text-amber-200 text-xs">
                  <div className="flex items-center gap-2">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>{voiceNotice}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setVoiceNotice('')}
                    className="shrink-0 px-2.5 py-0.5 rounded-full bg-white/10 hover:bg-white/20 text-[11px]"
                  >
                    Dismiss
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Input Pill Bar (Dark Inset Field + Frosted Mic Icon + Glowing White Pill Send CTA) */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSubmit();
            }}
            className="mt-4 flex items-end gap-2.5"
          >
            <div className="flex-1 flex items-end rounded-full bg-[#060a10]/65 border border-white/20 focus-within:border-cyan-300/50 px-5 py-1 shadow-[inset_0_1px_2px_rgba(0,0,0,0.55)] transition-colors">
              <textarea
                ref={textareaRef}
                rows={1}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                disabled={loading}
                maxLength={2000}
                placeholder='Ask anything, check revenue, manage leads, or say "Open Client Management"...'
                className="flex-1 resize-none bg-transparent py-2 text-sm text-white placeholder-slate-400 focus:outline-none max-h-[140px] overflow-y-auto"
              />
            </div>
            <button
              type="button"
              onClick={handleToggleMic}
              disabled={loading || isUploadingVoice || (!audioRecorderSupport.supported && !voiceSupport.speechRecognition)}
              aria-label={
                !audioRecorderSupport.supported && !voiceSupport.speechRecognition
                  ? 'Voice input unsupported in this browser'
                  : isRecordingAudio || isListening
                    ? 'Stop voice input'
                    : 'Start voice input'
              }
              aria-pressed={isRecordingAudio || isListening}
              title={
                !audioRecorderSupport.supported && !voiceSupport.speechRecognition
                  ? 'Voice input is not supported in this browser (use Google Chrome over HTTPS or localhost).'
                  : isRecordingAudio
                    ? 'Stop recording and send now'
                    : isListening
                      ? 'Stop listening'
                      : audioRecorderSupport.supported
                        ? 'Speak into microphone (auto-sends after silence)'
                        : 'Speak into microphone (browser fallback)'
              }
              className={`w-11 h-11 shrink-0 rounded-full border flex items-center justify-center transition-all disabled:opacity-40 ${isRecordingAudio || isListening
                ? 'bg-rose-500 hover:bg-rose-400 border-rose-300 text-white shadow-[0_0_20px_rgba(244,63,94,0.45)] animate-pulse'
                : 'bg-[#0b1119]/80 hover:bg-white/[0.14] border-white/20 text-cyan-300 hover:text-white backdrop-blur-md'
                }`}
            >
              {isRecordingAudio || isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            </button>
            <button
              type="submit"
              disabled={loading || !input.trim()}
              aria-label="Send message"
              className="shrink-0 inline-flex items-center gap-2.5 pl-5 pr-2 py-2 rounded-full bg-white hover:bg-slate-100 disabled:opacity-90 disabled:cursor-not-allowed text-neutral-950 text-xs sm:text-sm font-bold tracking-wide shadow-[0_0_24px_rgba(255,255,255,0.3)] transition-all"
            >
              <span className="hidden sm:inline">SEND</span>
              <span className="w-7 h-7 rounded-full bg-neutral-950 text-white flex items-center justify-center">
                <Send className="w-3.5 h-3.5" />
              </span>
            </button>
          </form>
        </section>

        {/* Quick Prompts Strip (Video-Style Dark Frosted Pills) */}
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          {QUICK_COMMANDS.map((cmd) => (
            <button
              key={cmd}
              type="button"
              disabled={loading}
              onClick={() => handleSubmit(cmd)}
              className="text-[11px] font-medium px-3.5 py-1.5 rounded-full bg-[#090f17]/75 hover:bg-white/[0.14] border border-white/15 hover:border-cyan-300/40 text-slate-200 hover:text-white backdrop-blur-md transition-all disabled:opacity-50"
            >
              {cmd}
            </button>
          ))}
        </div>
      </main>

      {/* Subtle Footer */}
      <footer className="relative z-10 px-6 pb-4 flex items-center justify-between text-[10px] tracking-[0.18em] uppercase text-slate-400/80">
        <span>RizeWorld AI • Protected Mode</span>
      </footer>
    </div>
  );
};

export default AutomationCenter;
