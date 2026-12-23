import { useState, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Sparkles,
  Send,
  Loader2,
  ShieldCheck,
  AlertCircle,
  LogOut,
  RotateCcw,
  Users,
  Bot,
  User as UserIcon,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  Pause,
  Play,
  Square,
} from 'lucide-react';
import { sendAiChatMessage, confirmAiCrmAction, cancelAiCrmAction } from '../../api';
import { resolveNavigationTargetRoute } from './automationNavigation';
import { getChatSessionKey, loadChatSession, saveChatSession, clearChatSession } from './chatSessionStore';
import {
  SUPPORTED_VOICE_LANGS,
  getVoiceSupport,
  createVoiceRecognitionController,
  createSpeechSynthesisController,
} from './voiceService';
import { formatReplyForSpeech } from './voiceTextFormatter';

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

const AutomationCenter = ({ onLogout, adminEmail, canAccessClients, canAccessCompanyLeads }) => {
  const navigate = useNavigate();
  const sessionKey = getChatSessionKey(adminEmail);
  const [messages, setMessages] = useState(() => loadChatSession(sessionKey) || [createWelcomeMessage()]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [processingConfirmationId, setProcessingConfirmationId] = useState(null);
  const [error, setError] = useState('');
  const [failedPrompt, setFailedPrompt] = useState('');
  const [navigatingNotice, setNavigatingNotice] = useState('');
  const [voiceSupport] = useState(() => getVoiceSupport());
  const [voiceLang, setVoiceLang] = useState('en-IN');
  const [autoReadEnabled, setAutoReadEnabled] = useState(() => getVoiceSupport().speechSynthesis);
  const [isListening, setIsListening] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState('');
  const [voiceNotice, setVoiceNotice] = useState('');
  const [speechState, setSpeechState] = useState({ state: 'idle', messageIndex: null });
  const scrollRef = useRef(null);
  const textareaRef = useRef(null);
  const recognitionRef = useRef(null);
  const ttsRef = useRef(null);
  const autoReadRef = useRef(autoReadEnabled);
  const voiceLangRef = useRef(voiceLang);

  useEffect(() => {
    autoReadRef.current = autoReadEnabled;
  }, [autoReadEnabled]);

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

    recognitionRef.current = rec;
    ttsRef.current = tts;

    return () => {
      rec.abort();
      tts.destroy();
      recognitionRef.current = null;
      ttsRef.current = null;
    };
  }, []);

  const stopAllVoice = () => {
    recognitionRef.current?.abort();
    ttsRef.current?.cancel();
    setIsListening(false);
    setInterimTranscript('');
  };

  const speakAssistantReply = (rawReply, msgIndex) => {
    if (!voiceSupport.speechSynthesis || !ttsRef.current) return;
    const chunks = formatReplyForSpeech(rawReply);
    if (chunks.length === 0) return;

    // Never allow mic capture to overlap with spoken TTS output
    recognitionRef.current?.abort();
    setIsListening(false);
    setInterimTranscript('');
    ttsRef.current.speakChunks(chunks, { lang: voiceLangRef.current, messageIndex: msgIndex });
  };

  const handleToggleMic = () => {
    if (loading) return;
    if (!voiceSupport.speechRecognition) {
      setVoiceNotice('Voice input requires Chrome or a browser supporting the Web Speech API. Text chat works normally.');
      return;
    }
    setVoiceNotice('');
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
    setVoiceNotice('');
    setNavigatingNotice('');
  };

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
        role: m.role === 'model' ? 'model' : 'user',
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

  const handleConfirmOperation = async (msgIndex, confirmationId) => {
    if (!confirmationId || processingConfirmationId) return;
    setProcessingConfirmationId(confirmationId);
    setError('');

    try {
      const res = await confirmAiCrmAction(confirmationId);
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

  const handleCancelOperation = async (msgIndex, confirmationId) => {
    if (!confirmationId || processingConfirmationId) return;
    setProcessingConfirmationId(confirmationId);
    setError('');

    try {
      const res = await cancelAiCrmAction(confirmationId);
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
    <div className="min-h-screen w-full bg-slate-950 text-slate-100 flex flex-col">
      {/* Minimal Automation Top Bar (No normal Dashboard Sidebar or Header) */}
      <header className="border-b border-white/10 bg-slate-900/80 backdrop-blur-md px-4 sm:px-8 py-3.5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-indigo-500 to-blue-600 flex items-center justify-center shadow-lg shadow-indigo-500/25">
            <Sparkles className="w-5 h-5 text-white" />
          </div>
          <div>
            <h1 className="text-sm sm:text-base font-bold text-white tracking-tight">
              RizeWorld AI Automation Center
            </h1>
            <div className="flex items-center gap-2 text-[11px] text-slate-400">
              <span className="inline-flex items-center gap-1 text-emerald-400 font-medium">
                <ShieldCheck className="w-3.5 h-3.5" />
                Conversational AI • Protected Mode
              </span>
              <span>•</span>
              <span className="truncate max-w-[160px] sm:max-w-xs">{adminEmail}</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {(voiceSupport.speechRecognition || voiceSupport.speechSynthesis) && (
            <select
              aria-label="Voice language"
              title="Voice input and speech language"
              value={voiceLang}
              onChange={(e) => setVoiceLang(e.target.value)}
              disabled={isListening}
              className="px-2 py-1.5 rounded-lg text-xs font-medium text-slate-200 bg-slate-800 border border-white/10 focus:outline-none focus:border-indigo-400 disabled:opacity-50"
            >
              {SUPPORTED_VOICE_LANGS.map((l) => (
                <option key={l.code} value={l.code} className="bg-slate-900 text-slate-100">
                  {l.shortLabel}
                </option>
              ))}
            </select>
          )}

          {voiceSupport.speechSynthesis && (
            <button
              type="button"
              onClick={handleToggleAutoRead}
              aria-pressed={autoReadEnabled}
              aria-label={autoReadEnabled ? 'Disable automatic voice replies' : 'Enable automatic voice replies'}
              title={autoReadEnabled ? 'Auto-Read: On (click to mute automatic replies)' : 'Auto-Read: Off (click to enable)'}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                autoReadEnabled
                  ? 'text-indigo-200 bg-indigo-500/20 border-indigo-400/30 hover:bg-indigo-500/30'
                  : 'text-slate-400 bg-white/5 border-white/10 hover:bg-white/10'
              }`}
            >
              {autoReadEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
              <span className="hidden md:inline">{autoReadEnabled ? 'Voice On' : 'Voice Off'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-slate-300 bg-white/5 hover:bg-white/10 border border-white/10 transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">New Chat</span>
          </button>
          <button
            type="button"
            onClick={handleLogoutClick}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-rose-300 bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/20 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Logout</span>
          </button>
        </div>
      </header>

      {/* Main Dedicated AI Chat Workspace */}
      <main className="flex-1 flex flex-col max-w-4xl w-full mx-auto px-3 sm:px-6 py-4 sm:py-6 overflow-hidden">
        {/* Quick Prompts Strip */}
        <div className="mb-3 flex flex-wrap gap-2">
          {QUICK_COMMANDS.map((cmd) => (
            <button
              key={cmd}
              type="button"
              disabled={loading}
              onClick={() => handleSubmit(cmd)}
              className="text-xs px-3 py-1.5 rounded-full bg-slate-900 hover:bg-indigo-600/20 border border-white/10 hover:border-indigo-400/50 text-slate-300 hover:text-white transition-all disabled:opacity-50"
            >
              {cmd}
            </button>
          ))}
        </div>

        {/* Conversation Feed */}
        <div className="flex-1 overflow-y-auto rounded-2xl bg-slate-900/60 border border-white/10 p-4 sm:p-6 space-y-4 shadow-2xl">
          {messages.map((msg, idx) => {
            const isUser = msg.role === 'user';
            return (
              <div
                key={idx}
                className={`flex items-start gap-3 ${isUser ? 'flex-row-reverse' : 'flex-row'}`}
              >
                <div
                  className={`w-8 h-8 rounded-xl shrink-0 flex items-center justify-center ${
                    isUser
                      ? 'bg-indigo-600 text-white'
                      : 'bg-slate-800 border border-white/10 text-indigo-400'
                  }`}
                >
                  {isUser ? <UserIcon className="w-4 h-4" /> : <Bot className="w-4 h-4" />}
                </div>

                <div
                  className={`max-w-[82%] rounded-2xl px-4 py-3 text-sm whitespace-pre-wrap leading-relaxed ${
                    isUser
                      ? 'bg-indigo-600 text-white rounded-tr-sm'
                      : 'bg-slate-800/90 text-slate-100 border border-white/10 rounded-tl-sm'
                  }`}
                >
                  {(msg.timestamp || (!isUser && msg.intent && INTENT_LABELS[msg.intent]) || (!isUser && voiceSupport.speechSynthesis)) && (
                    <div className={`flex items-center gap-2 mb-1.5 text-[10px] ${isUser ? 'justify-end text-indigo-200' : 'text-slate-400'}`}>
                      {!isUser && msg.intent && INTENT_LABELS[msg.intent] && (
                        <span className="px-1.5 py-0.5 rounded bg-white/5 border border-white/10 text-slate-300 font-medium">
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
                                    ? ttsRef.current?.resume()
                                    : ttsRef.current?.pause()
                                }
                                aria-label={speechState.state === 'paused' ? 'Resume reading reply' : 'Pause reading reply'}
                                title={speechState.state === 'paused' ? 'Resume' : 'Pause'}
                                className="p-1 rounded hover:bg-white/10 text-indigo-300 transition-colors"
                              >
                                {speechState.state === 'paused' ? (
                                  <Play className="w-3 h-3" />
                                ) : (
                                  <Pause className="w-3 h-3" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => ttsRef.current?.cancel()}
                                aria-label="Stop reading reply"
                                title="Stop speaking"
                                className="p-1 rounded hover:bg-white/10 text-rose-300 transition-colors"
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
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-white/10 text-slate-300 hover:text-white transition-colors"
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
                    <div className="mt-3 rounded-xl bg-slate-900/90 border border-indigo-400/30 p-3 space-y-2.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-indigo-300">
                          {msg.pendingConfirmation.preview.title}
                        </span>
                        {msg.confirmationState === 'pending' && (
                          <span className="text-[10px] text-slate-400">
                            Expires in ~{Math.max(1, Math.round((msg.pendingConfirmation.ttlSeconds || 300) / 60))}m
                          </span>
                        )}
                      </div>

                      {msg.pendingConfirmation.preview.warning && (
                        <div className="flex items-start gap-1.5 p-2 rounded-lg bg-rose-500/15 border border-rose-500/30 text-rose-200">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          <span>{msg.pendingConfirmation.preview.warning}</span>
                        </div>
                      )}

                      {Array.isArray(msg.pendingConfirmation.preview.changes) &&
                        msg.pendingConfirmation.preview.changes.length > 0 && (
                          <div className="space-y-1 bg-slate-950/60 rounded-lg p-2 border border-white/5">
                            {msg.pendingConfirmation.preview.changes.map((ch, cIdx) => (
                              <div key={cIdx} className="flex flex-wrap justify-between gap-2 text-[11px]">
                                <span className="text-slate-400 font-medium">{ch.field}:</span>
                                <span className="text-slate-100">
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
                              handleConfirmOperation(idx, msg.pendingConfirmation.confirmationId)
                            }
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-white transition-colors disabled:opacity-50 ${
                              msg.pendingConfirmation.operation === 'CRM_DELETE_LEAD'
                                ? 'bg-rose-600 hover:bg-rose-500'
                                : 'bg-emerald-600 hover:bg-emerald-500'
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
                              handleCancelOperation(idx, msg.pendingConfirmation.confirmationId)
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-slate-300 bg-white/5 hover:bg-white/10 border border-white/10 transition-colors disabled:opacity-50"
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
                        <div className="flex items-center gap-1.5 text-slate-400 font-medium pt-1">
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
                          className="px-2 py-0.5 rounded-md bg-indigo-500/15 border border-indigo-400/20 text-[11px] text-indigo-300"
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

          {loading && (
            <div className="flex items-start gap-3">
              <div className="w-8 h-8 rounded-xl shrink-0 flex items-center justify-center bg-slate-800 border border-white/10 text-indigo-400">
                <Bot className="w-4 h-4" />
              </div>
              <div className="rounded-2xl rounded-tl-sm bg-slate-800/90 border border-white/10 px-4 py-3 flex items-center gap-2 text-xs sm:text-sm text-slate-300">
                <Loader2 className="w-4 h-4 animate-spin text-indigo-400" />
                <span>Thinking...</span>
              </div>
            </div>
          )}

          {navigatingNotice && (
            <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-medium">
              <Users className="w-4 h-4" />
              <span>{navigatingNotice}</span>
            </div>
          )}

          {error && (
            <div className="flex items-start justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-300 text-xs sm:text-sm">
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
              {failedPrompt && !loading && (
                <button
                  type="button"
                  onClick={() => handleSubmit(failedPrompt)}
                  className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/30 text-rose-100 text-xs font-medium transition-colors"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Retry</span>
                </button>
              )}
            </div>
          )}

          <div ref={scrollRef} />
        </div>

        {/* Live Voice Status & Non-Blocking Mic Notices */}
        {(isListening || speechState.state !== 'idle' || voiceNotice) && (
          <div aria-live="polite" className="mt-2.5 space-y-1.5">
            {isListening && (
              <div className="flex items-center justify-between gap-2 px-3.5 py-2 rounded-xl bg-indigo-500/15 border border-indigo-400/30 text-indigo-200 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-2 h-2 rounded-full bg-rose-400 animate-pulse shrink-0" />
                  <span className="font-medium shrink-0">
                    Listening ({voiceLang === 'hi-IN' ? 'Hindi' : 'EN / Hinglish'})...
                  </span>
                  {interimTranscript && (
                    <span className="truncate text-slate-300 italic">{interimTranscript}</span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => recognitionRef.current?.stop()}
                  className="shrink-0 px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-white text-[11px]"
                >
                  Stop
                </button>
              </div>
            )}

            {speechState.state !== 'idle' && (
              <div className="flex items-center justify-between gap-2 px-3.5 py-2 rounded-xl bg-slate-900 border border-indigo-400/30 text-slate-200 text-xs">
                <div className="flex items-center gap-2">
                  <Volume2 className="w-3.5 h-3.5 text-indigo-400 animate-pulse" />
                  <span>{speechState.state === 'paused' ? 'Voice playback paused' : 'Speaking assistant response...'}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      speechState.state === 'paused'
                        ? ttsRef.current?.resume()
                        : ttsRef.current?.pause()
                    }
                    aria-label={speechState.state === 'paused' ? 'Resume voice playback' : 'Pause voice playback'}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/5 hover:bg-white/15 border border-white/10 text-[11px]"
                  >
                    {speechState.state === 'paused' ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
                    <span>{speechState.state === 'paused' ? 'Resume' : 'Pause'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => ttsRef.current?.cancel()}
                    aria-label="Stop voice playback"
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/30 text-rose-200 text-[11px]"
                  >
                    <Square className="w-3 h-3" />
                    <span>Stop</span>
                  </button>
                </div>
              </div>
            )}

            {voiceNotice && (
              <div className="flex items-center justify-between gap-2 px-3.5 py-2 rounded-xl bg-amber-500/15 border border-amber-400/30 text-amber-200 text-xs">
                <div className="flex items-center gap-2">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>{voiceNotice}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setVoiceNotice('')}
                  className="shrink-0 px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[11px]"
                >
                  Dismiss
                </button>
              </div>
            )}
          </div>
        )}

        {/* Input Form */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSubmit();
          }}
          className="mt-3 flex items-end gap-2.5 bg-slate-900 border border-white/10 rounded-2xl p-2.5 shadow-lg"
        >
          <textarea
            ref={textareaRef}
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={loading}
            maxLength={2000}
            placeholder='Ask anything, discuss business metrics, search or update leads, or say "Open Client Management"... (Shift+Enter for new line)'
            className="flex-1 resize-none bg-transparent px-2.5 py-2 text-sm text-white placeholder-slate-400 focus:outline-none max-h-[140px] overflow-y-auto"
          />
          <button
            type="button"
            onClick={handleToggleMic}
            disabled={loading || !voiceSupport.speechRecognition}
            aria-label={
              !voiceSupport.speechRecognition
                ? 'Voice input unsupported in this browser'
                : isListening
                  ? 'Stop voice input'
                  : 'Start voice input'
            }
            aria-pressed={isListening}
            title={
              !voiceSupport.speechRecognition
                ? 'Voice input is not supported in this browser (use Google Chrome over HTTPS or localhost).'
                : isListening
                  ? 'Stop listening'
                  : 'Speak into microphone (populates input before sending)'
            }
            className={`inline-flex items-center justify-center p-2.5 rounded-xl border text-sm font-medium transition-colors disabled:opacity-40 ${
              isListening
                ? 'bg-rose-600 hover:bg-rose-500 border-rose-400/50 text-white animate-pulse'
                : 'bg-white/5 hover:bg-white/10 border-white/10 text-slate-200'
            }`}
          >
            {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          </button>
          <button
            type="submit"
            disabled={loading || !input.trim()}
            aria-label="Send message"
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-sm font-semibold transition-colors"
          >
            <Send className="w-4 h-4" />
            <span className="hidden sm:inline">Send</span>
          </button>
        </form>
      </main>
    </div>
  );
};

export default AutomationCenter;
