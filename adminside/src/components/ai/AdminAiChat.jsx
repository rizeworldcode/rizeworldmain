import { useState, useRef, useEffect } from 'react';
import { Sparkles, X, Send, Loader2, ShieldCheck, AlertCircle, RotateCcw } from 'lucide-react';
import { sendAiChatMessage } from '../../api';

const QUICK_PROMPTS = [
  'Aaj ka revenue aur pending dues batao',
  'Show revenue breakdown for this month',
  'क्लाइंट्स और पेंडिंग पेमेंट्स की समरी दो',
];

const AdminAiChat = () => {
  const [isOpen, setIsOpen] = useState(false);
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const endRef = useRef(null);

  useEffect(() => {
    if (isOpen && endRef.current) {
      endRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, loading, isOpen]);

  const submitMessage = async (textOverride) => {
    const trimmed = String(textOverride !== undefined ? textOverride : input).trim();
    if (!trimmed || loading) return;

    setError('');
    const historyPayload = messages.slice(-10).map((m) => ({
      role: m.role === 'model' ? 'model' : 'user',
      text: m.text,
    }));

    const nextMessages = [...messages, { role: 'user', text: trimmed }];
    setMessages(nextMessages);
    if (textOverride === undefined) setInput('');
    setLoading(true);

    try {
      const res = await sendAiChatMessage(trimmed, historyPayload);
      if (res && res.success && res.data?.reply) {
        setMessages((prev) => [
          ...prev,
          {
            role: 'model',
            text: res.data.reply,
            toolsUsed: Array.isArray(res.data.toolsUsed) ? res.data.toolsUsed : [],
          },
        ]);
      } else {
        setError(res?.message || 'Unable to get response from AI assistant.');
      }
    } catch (err) {
      setError(err?.message || 'Failed to connect to AI assistant.');
    } finally {
      setLoading(false);
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submitMessage();
    }
  };

  return (
    <div className="fixed bottom-5 right-5 z-50">
      {!isOpen ? (
        <button
          type="button"
          onClick={() => setIsOpen(true)}
          title="Open RizeWorld Read-Only AI Assistant"
          className="flex items-center gap-2 px-4 py-3 rounded-full bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 text-white font-semibold text-sm shadow-xl shadow-indigo-500/30 transition-all"
        >
          <Sparkles className="w-4 h-4" />
          <span>BI Assistant</span>
        </button>
      ) : (
        <div className="w-[360px] sm:w-[400px] h-[520px] max-h-[80vh] rounded-2xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-white/10 shadow-2xl flex flex-col overflow-hidden">
          <div className="px-4 py-3 bg-gradient-to-r from-indigo-600 to-blue-600 text-white flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4" />
              <div>
                <div className="text-sm font-bold leading-tight">RizeWorld AI Assistant</div>
                <div className="flex items-center gap-1 text-[11px] text-indigo-100">
                  <ShieldCheck className="w-3 h-3" />
                  <span>Read-Only Business Intelligence</span>
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1">
              {messages.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setMessages([]);
                    setError('');
                  }}
                  title="Clear conversation"
                  className="p-1.5 rounded-lg hover:bg-white/15 transition-colors"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                title="Close assistant"
                className="p-1.5 rounded-lg hover:bg-white/15 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-3 space-y-3 bg-gray-50 dark:bg-[#090b10]">
            {messages.length === 0 ? (
              <div className="text-center py-4 space-y-3">
                <p className="text-xs text-gray-500 dark:text-gray-400 px-2">
                  Ask read-only business questions in English, Hindi, or Hinglish about revenue, dashboard KPIs, clients, pending payments, or wallet transactions.
                </p>
                <div className="space-y-1.5">
                  {QUICK_PROMPTS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => submitMessage(q)}
                      disabled={loading}
                      className="w-full text-left text-xs px-3 py-2 rounded-xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-white/10 hover:border-indigo-400 text-gray-700 dark:text-gray-200 transition-colors"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((msg, idx) => (
                <div
                  key={idx}
                  className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs sm:text-sm whitespace-pre-wrap leading-relaxed ${
                      msg.role === 'user'
                        ? 'bg-indigo-600 text-white rounded-br-sm'
                        : 'bg-white dark:bg-gray-800 text-gray-800 dark:text-gray-100 border border-gray-200 dark:border-white/10 rounded-bl-sm shadow-sm'
                    }`}
                  >
                    <div>{msg.text}</div>
                    {msg.role === 'model' && msg.toolsUsed && msg.toolsUsed.length > 0 && (
                      <div className="mt-2 pt-1.5 border-t border-gray-100 dark:border-white/10 flex flex-wrap gap-1">
                        {msg.toolsUsed.map((t, tIdx) => (
                          <span
                            key={tIdx}
                            className="inline-block px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-500/15 text-[10px] font-medium text-indigo-700 dark:text-indigo-300"
                          >
                            {t.name}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ))
            )}

            {loading && (
              <div className="flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400 px-1">
                <Loader2 className="w-4 h-4 animate-spin text-indigo-500" />
                <span>Analyzing business data...</span>
              </div>
            )}

            {error && (
              <div className="flex items-start gap-2 p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <div ref={endRef} />
          </div>

          <div className="p-3 bg-white dark:bg-gray-900 border-t border-gray-200 dark:border-white/10 flex items-end gap-2">
            <textarea
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              maxLength={2000}
              disabled={loading}
              placeholder="Ask in English, Hindi, or Hinglish..."
              className="flex-1 resize-none rounded-xl border border-gray-200 dark:border-white/10 bg-gray-50 dark:bg-white/5 px-3 py-2 text-xs sm:text-sm text-gray-900 dark:text-white placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <button
              type="button"
              onClick={() => submitMessage()}
              disabled={loading || !input.trim()}
              aria-label="Send message"
              className="p-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white transition-colors"
            >
              <Send className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminAiChat;
