const AI_INTENTS = Object.freeze({
  GENERAL_CONVERSATION: 'GENERAL_CONVERSATION',
  GENERAL_QUESTION: 'GENERAL_QUESTION',
  BUSINESS_QUESTION: 'BUSINESS_QUESTION',
  DATA_ANALYSIS: 'DATA_ANALYSIS',
  CRM_SEARCH: 'CRM_SEARCH',
  CRM_CREATE: 'CRM_CREATE',
  CRM_UPDATE: 'CRM_UPDATE',
  CRM_DELETE: 'CRM_DELETE',
  NAVIGATION: 'NAVIGATION',
  CLARIFICATION_REQUIRED: 'CLARIFICATION_REQUIRED',
});

const GREETING_OR_CHITCHAT_RE =
  /^(?:h+i+|h+e+l+o+|h+l+o+|hey+|namaste|namaskar|salam|good\s+(?:morning|afternoon|evening|night)|how\s+are\s+you|kaise\s+ho|kaisa\s+hai|kya\s+haal|thanks|thank\s+you|shukriya|dhanyawad|ok|okay|nice|great|cool|bye|goodbye)(?:\s+[a-z\u0900-\u097F]+){0,3}[!?.]*$/i;

const CAPABILITIES_RE =
  /\b(what\s+can\s+you\s+do|help\s+me|who\s+are\s+you|your\s+capabilities|kya\s+kar\s+sakte\s+ho|tum\s+kya\s+kar|aap\s+kya\s+kar)\b/i;

const CONCEPTUAL_DEFINITION_RE =
  /^(?:what\s+(?:is|are|does|means?)|define|explain|meaning\s+of|difference\s+between|how\s+(?:does|do|to)|why\s+(?:is|are|do|does)|kya\s+hota\s+hai|ka\s+matlab|samjhao|explain\s+karo)\b/i;

const RIZEWORLD_DATA_ANCHOR_RE =
  /\b(today|aaj|this\s+month|last\s+month|is\s+mahine|pichle\s+mahine|this\s+week|our|my|we|humne|hamare|rize|rizeworld|total|kitna|kitni|kitne|how\s+much|how\s+many|summary|stats|dashboard|report|list|show\s+me|find|search|dikhao|batao)\b/i;

const CRM_ENTITY_RE = /\b(lead|leads|inquiry|enquir(?:y|ies)|prospect|crm|cl-\d+)\b/i;
const CRM_CREATE_RE = /\b(create|add|new|register|make|nayi|naya|jodo|banao)\b/i;
const CRM_UPDATE_RE = /\b(update|edit|modify|change|set|mark|convert|assign|badlo|update\s+karo)\b/i;
const CRM_DELETE_RE = /\b(delete|remove|drop|erase|hatao|mitao)\b/i;
const CRM_SEARCH_RE = /\b(search|find|lookup|look\s+up|show|list|filter|get|details|status|follow[\s-]?up|overdue|dikhao|dhundo|batao)\b/i;

const DATA_ANALYSIS_RE =
  /\b(compare|comparison|trend|trends|growth|breakdown|analy[sz]e|analysis|versus|vs|month[\s-]?over[\s-]?month|week[\s-]?over[\s-]?week|by\s+(?:day|week|month|period)|growth\s+rate|performance)\b/i;

const BUSINESS_METRIC_RE =
  /\b(revenue|income|expense|expenses|profit|pending\s+payment|pending\s+payments|pending\s+dues|dues|balance|client\s+count|clients\s+summary|total\s+clients|transaction|transactions|wallet|payout|dashboard|collection|collections)\b/i;

/**
 * Deterministically classify an incoming admin message into one of the 10 supported intents.
 * Navigation is only selected when explicit navigation intent was already matched by allowlisted rules.
 *
 * @param {string} message
 * @param {{ navIntent?: { target: string } | null }} [options]
 * @returns {string}
 */
function classifyMessageIntent(message, { navIntent = null } = {}) {
  if (navIntent && navIntent.target) {
    return AI_INTENTS.NAVIGATION;
  }

  const text = String(message || '').trim();
  if (!text) {
    return AI_INTENTS.CLARIFICATION_REQUIRED;
  }

  if (GREETING_OR_CHITCHAT_RE.test(text) || CAPABILITIES_RE.test(text)) {
    return AI_INTENTS.GENERAL_CONVERSATION;
  }

  // Conceptual/educational questions ("What is pending payment?", "Explain CRM", etc.)
  // must stay conversational explanations unless clearly anchored to RizeWorld metrics/records.
  if (CONCEPTUAL_DEFINITION_RE.test(text) && !/\b(our|my|today|aaj|this\s+month|is\s+mahine|total|how\s+much|how\s+many|kitna|kitne|cl-\d+)\b/i.test(text)) {
    return AI_INTENTS.GENERAL_QUESTION;
  }

  if (CRM_ENTITY_RE.test(text)) {
    if (CRM_DELETE_RE.test(text)) return AI_INTENTS.CRM_DELETE;
    if (CRM_CREATE_RE.test(text) && !/\bnew\s+inquiry\b/i.test(text)) return AI_INTENTS.CRM_CREATE;
    if (CRM_UPDATE_RE.test(text)) return AI_INTENTS.CRM_UPDATE;
    if (CRM_SEARCH_RE.test(text)) return AI_INTENTS.CRM_SEARCH;
  }

  if (DATA_ANALYSIS_RE.test(text)) {
    return AI_INTENTS.DATA_ANALYSIS;
  }

  if (BUSINESS_METRIC_RE.test(text) || (RIZEWORLD_DATA_ANCHOR_RE.test(text) && /\b(client|clients|payment|payments|revenue|sales|leads)\b/i.test(text))) {
    return AI_INTENTS.BUSINESS_QUESTION;
  }

  if (text.endsWith('?') || /\b(what|why|how|when|who|where|explain|suggest|recommend|idea|write|draft|kya|kaise|kyu|batao)\b/i.test(text)) {
    return AI_INTENTS.GENERAL_QUESTION;
  }

  return AI_INTENTS.GENERAL_CONVERSATION;
}

/**
 * Refine final intent based on what tools actually executed during the Gemini turn.
 */
function resolveFinalIntent(initialIntent, { action, toolsUsed = [], pendingConfirmation = null, clarificationNeeded = false } = {}) {
  if (action && action.type === 'NAVIGATE') {
    return AI_INTENTS.NAVIGATION;
  }
  if (clarificationNeeded) {
    return AI_INTENTS.CLARIFICATION_REQUIRED;
  }
  if (pendingConfirmation) {
    if (pendingConfirmation.operation === 'CRM_CREATE_LEAD') return AI_INTENTS.CRM_CREATE;
    if (pendingConfirmation.operation === 'CRM_UPDATE_LEAD') return AI_INTENTS.CRM_UPDATE;
    if (pendingConfirmation.operation === 'CRM_DELETE_LEAD') return AI_INTENTS.CRM_DELETE;
  }

  const succeededTools = (Array.isArray(toolsUsed) ? toolsUsed : [])
    .filter((t) => t && t.status === 'ok')
    .map((t) => t.name);

  if (succeededTools.includes('getRevenueByPeriod')) {
    return AI_INTENTS.DATA_ANALYSIS;
  }
  if (succeededTools.some((n) => ['searchCompanyLeads', 'getCompanyLeadDetails'].includes(n))) {
    return AI_INTENTS.CRM_SEARCH;
  }
  if (
    succeededTools.some((n) =>
      ['getDashboardSummary', 'getRevenueSummary', 'getTransactionSummary', 'getClientSummary', 'getPendingPaymentsSummary'].includes(n)
    )
  ) {
    return initialIntent === AI_INTENTS.DATA_ANALYSIS ? AI_INTENTS.DATA_ANALYSIS : AI_INTENTS.BUSINESS_QUESTION;
  }

  return initialIntent || AI_INTENTS.GENERAL_CONVERSATION;
}

module.exports = {
  AI_INTENTS,
  classifyMessageIntent,
  resolveFinalIntent,
};
