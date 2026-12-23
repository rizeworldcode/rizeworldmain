const MAX_SESSION_MESSAGES = 40;
const sessionChats = new Map();

export function getChatSessionKey(adminEmail) {
  try {
    const rawUser = localStorage.getItem('adminUser');
    if (rawUser) {
      const parsed = JSON.parse(rawUser);
      const id = parsed?._id || parsed?.id || parsed?.email;
      if (id) return `admin:${String(id).trim().toLowerCase()}`;
    }
  } catch {
    // Fallback cleanly to email key
  }
  const cleanEmail = String(adminEmail || localStorage.getItem('currentAdminEmail') || 'default')
    .trim()
    .toLowerCase();
  return `admin:${cleanEmail || 'default'}`;
}

export function loadChatSession(sessionKey) {
  if (!sessionKey) return null;
  const list = sessionChats.get(sessionKey);
  return Array.isArray(list) && list.length > 0 ? list : null;
}

export function saveChatSession(sessionKey, messages) {
  if (!sessionKey || !Array.isArray(messages)) return;
  sessionChats.set(sessionKey, messages.slice(-MAX_SESSION_MESSAGES));
}

export function clearChatSession(sessionKey) {
  if (!sessionKey) {
    sessionChats.clear();
    return;
  }
  sessionChats.delete(sessionKey);
}
