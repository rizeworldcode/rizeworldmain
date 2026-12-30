const WAKE_GREETING_PATTERN =
  /\b(?:hello|helo|halo|hey|hi|ok|okay)\s+(?:rize|rise|rice|right|reyz|ryze|riz|reize|rez)\s*(?:world|work|ward|wall|word)\b/i;

const SLEEP_COMMAND_PATTERN =
  /^(?:ok\s+)?(?:bye|goodbye|good\s*bye|stop\s*listening|go\s*to\s*sleep|sleep|band\s*karo|chup|thank\s*you\s*bye)[.!?\s]*$/i;

/**
 * Check if a voice transcript contains the "Hello RizeWorld" / "Hey RizeWorld" wake phrase
 * (including common browser STT variations like "rise world", "rize work", etc.).
 * Returns `{ matched, wakePhrase, trailingQuery }`.
 */
export function parseWakeWordTranscript(rawTranscript = '') {
  const cleaned = String(rawTranscript || '')
    .replace(/[.,!?-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) {
    return { matched: false, wakePhrase: '', trailingQuery: '' };
  }

  const match = cleaned.match(WAKE_GREETING_PATTERN);
  if (!match) {
    return { matched: false, wakePhrase: '', trailingQuery: cleaned };
  }

  const matchIndex = typeof match.index === 'number' ? match.index : 0;
  const afterWake = cleaned.slice(matchIndex + match[0].length).trim();

  return {
    matched: true,
    wakePhrase: match[0],
    trailingQuery: afterWake,
  };
}

/**
 * Check if the user asked to end the active voice conversation and return to standby.
 */
export function isSleepCommand(rawTranscript = '') {
  const cleaned = String(rawTranscript || '').trim();
  if (!cleaned) return false;
  return SLEEP_COMMAND_PATTERN.test(cleaned);
}

const VOICE_CONFIRM_PATTERN =
  /^(?:ok(?:ay)?|yes|yeah|yep|yup|haan|ha|han|ji|confirm|approve|proceed|done|kar\s*do|kardo|kar\s*de|theek\s*hai|thik\s*hai|chalo|bilkul|sure)(?:\s+(?:please|sir|kar\s*do|kardo|it|this))?[.!?\s]*$/i;

const VOICE_CANCEL_PATTERN =
  /^(?:no|nope|nahi|nah|na|cancel|abort|stop|mat\s*karo|mat\s*kar|rehne\s*do|rahne\s*do|chhodo|chodo)(?:\s+(?:please|it|this|karo))?[.!?\s]*$/i;

/**
 * Detect hands-free confirmation or cancellation responses when a write action is pending.
 * Returns `'confirm' | 'cancel' | null`.
 */
export function parseVoiceConfirmationCommand(rawTranscript = '') {
  const cleaned = String(rawTranscript || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return null;
  if (VOICE_CONFIRM_PATTERN.test(cleaned)) return 'confirm';
  if (VOICE_CANCEL_PATTERN.test(cleaned)) return 'cancel';
  return null;
}
