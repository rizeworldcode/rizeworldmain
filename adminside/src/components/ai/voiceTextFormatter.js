const MAX_SPEECH_CHUNK_LEN = 200;

/**
 * Normalize Indian Rupee figures cleanly for natural speech output.
 * Example: "₹25,000" -> "25,000 rupees"
 */
function formatCurrencyForSpeech(text) {
  return String(text || '').replace(/₹\s*([\d,]+(?:\.\d+)?)/g, '$1 rupees');
}

/**
 * Strip HTML, markdown, fenced code blocks, raw JSON blocks, URLs,
 * and sensitive/internal token patterns so only safe natural text is spoken.
 * Never consumes toolsUsed, action, or confirmationId metadata.
 */
export function sanitizeTextForSpeech(rawText) {
  if (typeof rawText !== 'string' || !rawText.trim()) return '';

  let text = rawText;

  // Remove fenced code blocks completely (often JSON, SQL, or code snippets)
  text = text.replace(/```[\s\S]*?```/g, ' ');

  // Remove inline code if it looks like JSON, key=val, or ID tokens; otherwise unwrap backticks
  text = text.replace(/`([^`]+)`/g, (_, inner) => {
    const trimmed = inner.trim();
    if (/^[{[]/.test(trimmed) || /confirmationId|Bearer|AIza|AQ\.|https?:\/\//i.test(trimmed)) {
      return ' ';
    }
    return trimmed;
  });

  // Remove raw JSON object/array blocks that appear directly in text
  text = text.replace(/\{[^{}]*"[^"]+"\s*:[^{}]*\}/g, ' ');

  // Remove any accidental secret, bearer token, or confirmation reference fragments
  text = text.replace(/\b(?:confirmationId|verificationToken|adminToken|GEMINI_API_KEY)\b\s*[:=]\s*[^\s,;]+/gi, ' ');
  text = text.replace(/\bBearer\s+[A-Za-z0-9._-]+/gi, ' ');
  text = text.replace(/\bAIza[0-9A-Za-z_-]{10,}\b/g, ' ');
  text = text.replace(/\bAQ\.[A-Za-z0-9._-]{10,}\b/g, ' ');

  // Strip HTML tags
  text = text.replace(/<[^>]+>/g, ' ');

  // Convert Markdown links [label](url) to just the label, then strip bare URLs
  text = text.replace(/\[([^\]]+)\]\((?:https?:\/\/|\/)[^)]+\)/g, '$1');
  text = text.replace(/https?:\/\/[^\s)]+/gi, ' ');

  // Remove Markdown heading prefixes, blockquotes, and list bullets
  text = text.replace(/^\s{0,3}#{1,6}\s+/gm, '');
  text = text.replace(/^\s*>\s?/gm, '');
  text = text.replace(/^\s*[-*•]\s+/gm, '');
  text = text.replace(/^\s*\d+\.\s+/gm, '');

  // Strip emphasis / strikethrough markers while keeping content
  text = text.replace(/(\*\*|__|~~|\*|_)/g, '');

  // Format currency & clean line breaks/punctuation for natural pacing
  text = formatCurrencyForSpeech(text);
  text = text.replace(/\r?\n+/g, '. ');
  text = text.replace(/\.\s*\./g, '.');
  text = text.replace(/\s+/g, ' ').trim();

  // Remove trailing lone punctuation artifacts if text ended up empty
  return text.replace(/^[.,;:\s]+/, '').trim();
}

/**
 * Split cleaned speech text along sentence/clause boundaries into chunks <= maxChunkLength.
 */
export function splitSpeechChunks(cleanText, maxChunkLength = MAX_SPEECH_CHUNK_LEN) {
  const normalized = String(cleanText || '').trim();
  if (!normalized) return [];

  const limit = Math.max(60, Number(maxChunkLength) || MAX_SPEECH_CHUNK_LEN);

  // Split after sentence-ending punctuation (English + Hindi Devanagari Danda)
  const rawSentences = normalized
    .split(/(?<=[.!?।])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const chunks = [];
  let current = '';

  const pushCurrent = () => {
    if (current.trim()) {
      chunks.push(current.trim());
      current = '';
    }
  };

  for (const sentence of rawSentences) {
    if (sentence.length <= limit) {
      if (!current) {
        current = sentence;
      } else if (current.length + 1 + sentence.length <= limit) {
        current = `${current} ${sentence}`;
      } else {
        pushCurrent();
        current = sentence;
      }
      continue;
    }

    // Break oversized sentence by clause punctuation or word boundaries
    pushCurrent();
    const words = sentence.split(/\s+/);
    let piece = '';
    for (const word of words) {
      if (!piece) {
        piece = word;
      } else if (piece.length + 1 + word.length <= limit) {
        piece = `${piece} ${word}`;
      } else {
        chunks.push(piece.trim());
        piece = word;
      }
    }
    if (piece.trim()) {
      chunks.push(piece.trim());
    }
  }

  pushCurrent();
  return chunks;
}

/**
 * Sanitize an assistant reply string and return safe chunked utterances for speechSynthesis.
 */
export function formatReplyForSpeech(replyText, maxChunkLength = MAX_SPEECH_CHUNK_LEN) {
  const clean = sanitizeTextForSpeech(replyText);
  return splitSpeechChunks(clean, maxChunkLength);
}
