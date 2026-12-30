const ALLOWED_NAVIGATION_TARGETS = Object.freeze({
  CLIENTS: 'CLIENTS',
  COMPANY_LEADS: 'COMPANY_LEADS',
});

const PORTAL_NAVIGATION_TARGETS = Object.freeze({
  AUTOMATION: 'AUTOMATION',
  DASHBOARD: 'DASHBOARD',
  TODAY_WORK: 'TODAY_WORK',
  STAFF_DETAIL: 'STAFF_DETAIL',
  SALARY_SHEET: 'SALARY_SHEET',
  WALLET: 'WALLET',
  COSTS: 'COSTS',
  SALES_TRACKING: 'SALES_TRACKING',
  HIRING: 'HIRING',
});

const PORTAL_TARGET_SPECS = [
  {
    target: 'AUTOMATION',
    label: 'AI Automation Center',
    reply: 'Opening AI Automation Center.',
    patterns: [
      /^(?:open|show|go\s*to|back\s*to|navigate(?:\s*to)?|kholo|dikhao)\s+(?:the\s+)?(?:ai|ai\s+center|automation|automation\s+center|home)(?:\s+page)?$/i,
    ],
  },
  {
    target: 'DASHBOARD',
    label: 'Overview Dashboard',
    reply: 'Opening Overview Dashboard.',
    patterns: [
      /^(?:open|show|go\s*to|navigate(?:\s*to)?|kholo|dikhao)\s+(?:the\s+)?(?:dashboard|overview|admin\s+portal|portal)(?:\s+page)?$/i,
      /^(?:dashboard|overview|portal)\s+(?:kholo|dikhao|open\s*karo)$/i,
    ],
  },
  {
    target: 'SALARY_SHEET',
    label: 'Salary Sheet',
    reply: 'Opening Salary Sheet.',
    patterns: [
      /^(?:open|show|go\s*to|navigate(?:\s*to)?|kholo|dikhao)\s+(?:the\s+)?(?:salary|salary\s+sheet|payroll|payout)(?:\s+page)?$/i,
      /^(?:salary|salary\s+sheet|payroll)\s+(?:kholo|dikhao|open\s*karo)$/i,
    ],
  },
  {
    target: 'WALLET',
    label: 'Wallet',
    reply: 'Opening Wallet.',
    patterns: [
      /^(?:open|show|go\s*to|navigate(?:\s*to)?|kholo|dikhao)\s+(?:the\s+)?(?:wallet|transactions|expenses)(?:\s+page)?$/i,
      /^(?:wallet|transactions)\s+(?:kholo|dikhao|open\s*karo)$/i,
    ],
  },
  {
    target: 'STAFF_DETAIL',
    label: 'Employee Details',
    reply: 'Opening Employee Details.',
    patterns: [
      /^(?:open|show|go\s*to|navigate(?:\s*to)?|kholo|dikhao)\s+(?:the\s+)?(?:staff|employees?|employee\s+details?|staff\s+details?)(?:\s+page)?$/i,
      /^(?:staff|employees?|employee\s+details?)\s+(?:kholo|dikhao|open\s*karo)$/i,
    ],
  },
  {
    target: 'TODAY_WORK',
    label: "Today's Assigned Work",
    reply: "Opening Today's Assigned Work.",
    patterns: [
      /^(?:open|show|go\s*to|navigate(?:\s*to)?|kholo|dikhao)\s+(?:the\s+)?(?:today\s+work|today\s+assigned\s+work|assigned\s+work|tasks?)(?:\s+page)?$/i,
      /^(?:today\s+work|assigned\s+work)\s+(?:kholo|dikhao|open\s*karo)$/i,
    ],
  },
  {
    target: 'COSTS',
    label: 'Costs',
    reply: 'Opening Costs.',
    patterns: [
      /^(?:open|show|go\s*to|navigate(?:\s*to)?|kholo|dikhao)\s+(?:the\s+)?(?:costs?|costing)(?:\s+page)?$/i,
      /^(?:costs?|costing)\s+(?:kholo|dikhao|open\s*karo)$/i,
    ],
  },
  {
    target: 'SALES_TRACKING',
    label: 'Sales Tracking',
    reply: 'Opening Sales Tracking.',
    patterns: [
      /^(?:open|show|go\s*to|navigate(?:\s*to)?|kholo|dikhao)\s+(?:the\s+)?(?:sales|sales\s+tracking)(?:\s+page)?$/i,
      /^(?:sales\s+tracking)\s+(?:kholo|dikhao|open\s*karo)$/i,
    ],
  },
  {
    target: 'HIRING',
    label: 'Hiring Posts',
    reply: 'Opening Hiring Posts.',
    patterns: [
      /^(?:open|show|go\s*to|navigate(?:\s*to)?|kholo|dikhao)\s+(?:the\s+)?(?:hiring|hiring\s+posts|jobs)(?:\s+page)?$/i,
      /^(?:hiring|hiring\s+posts)\s+(?:kholo|dikhao|open\s*karo)$/i,
    ],
  },
];

const NAVIGATION_TARGET_PERMISSIONS = Object.freeze({
  CLIENTS: 'clients',
  COMPANY_LEADS: 'companyLeads',
});

const TARGET_LABELS = Object.freeze({
  CLIENTS: 'Client Management',
  COMPANY_LEADS: 'Company Leads',
});

const WRITE_VERB_RE = /\b(create|add|new|update|edit|modify|change|delete|remove|drop|clear|revert|approve|reject|assign|hatao|mitao|badlo|jodo)\b/i;
const BI_ANALYTICAL_RE = /\b(summary|report|count|total|pending|dues|due|balance|paid|revenue|income|expense|salary|kitne|kitna|kitni|stats|analytics|history|status|batao|bataiye)\b/i;
const CONCEPTUAL_QUESTION_RE = /\b(what|why|how|when|who|where|explain|meaning|define|difference|suggest|help|kya\s+hota|kaise|kyu|samjhao)\b/i;

const CLIENTS_NAV_PATTERNS = [
  /^(?:client|clients)$/i,
  /^(?:client|clients)\s+(?:page|management|section|screen|module|list)$/i,
  /^(?:open|show|view|go\s*to|navigate(?:\s*to)?|launch|visit)\s+(?:the\s+)?(?:client|clients)(?:\s+(?:page|management|section|screen|module|list))?(?:\s+please|\s+now)?$/i,
  /^(?:mujhe\s+)?(?:client|clients)(?:\s+(?:page|management|list))?\s+(?:dikhao|dikhaiye|batao\s+mat|kholo|kholiye|open\s*karo|chalu\s*karo)$/i,
  /^(?:open|kholo|dikhao)\s+(?:mujhe\s+)?(?:client|clients)(?:\s+(?:page|management|list))?(?:\s+karo)?$/i,
  /^क्लाइंट(?:्स)?$/i,
  /^(?:मुझे\s+)?क्लाइंट(?:्स)?\s*(?:पेज|मैनेजमेंट|प्रबंधन)?\s*(?:दिखाओ|दिखाइए|खोलो|खोलिए)$/i,
];

const COMPANY_LEADS_NAV_PATTERNS = [
  /^(?:lead|leads|company\s+leads|crm)$/i,
  /^(?:company\s+leads|leads|crm)\s+(?:page|management|section|screen|module|dashboard|list|crm)$/i,
  /^(?:open|show|view|go\s*to|navigate(?:\s*to)?|launch|visit)\s+(?:the\s+)?(?:company\s+leads|leads|crm)(?:\s+(?:page|management|section|screen|module|dashboard|list|crm))?(?:\s+please|\s+now)?$/i,
  /^(?:mujhe\s+)?(?:company\s+leads|leads|crm)(?:\s+(?:page|management|list|crm))?\s+(?:dikhao|dikhaiye|kholo|kholiye|open\s*karo|chalu\s*karo)$/i,
  /^(?:open|kholo|dikhao)\s+(?:mujhe\s+)?(?:company\s+leads|leads|crm)(?:\s+(?:page|management|list|crm))?(?:\s+karo)?$/i,
  /^(?:कंपनी\s+)?(?:लीड|लीड्स|सीआरएम)$/i,
  /^(?:मुझे\s+)?(?:कंपनी\s+)?(?:लीड|लीड्स|सीआरएम)\s*(?:पेज|मैनेजमेंट|प्रबंधन)?\s*(?:दिखाओ|दिखाइए|खोलो|खोलिए)$/i,
];

function createNavError(statusCode, message, code = 'NAVIGATION_ERROR') {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

function hasNavigationPermission(actor, target) {
  const permKey = NAVIGATION_TARGET_PERMISSIONS[target];
  if (!permKey) return false;
  if (!actor || actor.role !== 'admin') return false;
  if (actor.adminRole === 'superadmin') return true;
  const perms = Array.isArray(actor.permissions) ? actor.permissions : [];
  return perms.includes('all') || perms.includes(permKey);
}

function hasClientsPermission(actor) {
  return hasNavigationPermission(actor, ALLOWED_NAVIGATION_TARGETS.CLIENTS);
}

function hasCompanyLeadsPermission(actor) {
  return hasNavigationPermission(actor, ALLOWED_NAVIGATION_TARGETS.COMPANY_LEADS);
}

function getAllowedNavigationTargets(actor) {
  return Object.values(ALLOWED_NAVIGATION_TARGETS).filter((t) => hasNavigationPermission(actor, t));
}

/**
 * Normalize punctuation/whitespace and detect whether a message is a strictly safe
 * allowlisted navigation request in English, Hindi, or Hinglish.
 * Never treats write requests or BI metric questions as navigation commands.
 *
 * @param {string} message
 * @returns {{ target: 'CLIENTS' | 'COMPANY_LEADS', reply: string } | null}
 */
function detectNavigationIntent(message) {
  const raw = String(message || '').trim();
  if (!raw) return null;

  const cleaned = raw
    .replace(/[.!?।,]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (WRITE_VERB_RE.test(cleaned) || BI_ANALYTICAL_RE.test(cleaned) || CONCEPTUAL_QUESTION_RE.test(cleaned) || raw.endsWith('?')) {
    return null;
  }

  for (const pattern of CLIENTS_NAV_PATTERNS) {
    if (pattern.test(cleaned)) {
      return {
        target: ALLOWED_NAVIGATION_TARGETS.CLIENTS,
        reply: 'Opening Client Management.',
      };
    }
  }

  for (const pattern of COMPANY_LEADS_NAV_PATTERNS) {
    if (pattern.test(cleaned)) {
      return {
        target: ALLOWED_NAVIGATION_TARGETS.COMPANY_LEADS,
        reply: 'Opening Company Leads.',
      };
    }
  }

  for (const spec of PORTAL_TARGET_SPECS) {
    for (const pattern of spec.patterns) {
      if (pattern.test(cleaned)) {
        return {
          target: spec.target,
          reply: spec.reply,
        };
      }
    }
  }

  return null;
}

/**
 * Validate a navigation action strictly against the server allowlist and actor's DB permissions.
 * Rejects arbitrary URLs, JS expressions, or unknown targets.
 *
 * @param {{ type?: string, target?: string } | string} actionOrTarget
 * @param {object} actor
 * @returns {{ type: 'NAVIGATE', target: 'CLIENTS' | 'COMPANY_LEADS' }}
 */
function resolveSafeNavigationAction(actionOrTarget, actor) {
  const rawTarget =
    typeof actionOrTarget === 'string'
      ? actionOrTarget
      : actionOrTarget?.target;

  const rawType =
    typeof actionOrTarget === 'object' && actionOrTarget !== null && actionOrTarget.type !== undefined
      ? String(actionOrTarget.type).trim().toUpperCase()
      : 'NAVIGATE';

  if (rawType !== 'NAVIGATE') {
    throw createNavError(400, 'Unsupported AI action type.', 'INVALID_NAVIGATION_ACTION');
  }

  const normalizedTarget = String(rawTarget || '').trim().toUpperCase();
  const isCoreTarget = Object.prototype.hasOwnProperty.call(
    ALLOWED_NAVIGATION_TARGETS,
    normalizedTarget
  );
  const isPortalTarget = Object.prototype.hasOwnProperty.call(
    PORTAL_NAVIGATION_TARGETS,
    normalizedTarget
  );

  if (!isCoreTarget && !isPortalTarget) {
    throw createNavError(
      400,
      `Navigation target "${String(rawTarget || '')}" is not allowed.`,
      'UNKNOWN_NAVIGATION_TARGET'
    );
  }

  if (isCoreTarget && !hasNavigationPermission(actor, normalizedTarget)) {
    const label = TARGET_LABELS[normalizedTarget] || normalizedTarget;
    throw createNavError(
      403,
      `Access denied: You do not have permission to open ${label}.`,
      'NAVIGATION_FORBIDDEN'
    );
  }

  if (isPortalTarget && (!actor || actor.role !== 'admin')) {
    throw createNavError(403, 'Access denied: Admin privileges required.', 'NAVIGATION_FORBIDDEN');
  }

  return {
    type: 'NAVIGATE',
    target: isCoreTarget
      ? ALLOWED_NAVIGATION_TARGETS[normalizedTarget]
      : PORTAL_NAVIGATION_TARGETS[normalizedTarget],
  };
}

module.exports = {
  ALLOWED_NAVIGATION_TARGETS,
  PORTAL_NAVIGATION_TARGETS,
  NAVIGATION_TARGET_PERMISSIONS,
  hasNavigationPermission,
  hasClientsPermission,
  hasCompanyLeadsPermission,
  getAllowedNavigationTargets,
  detectNavigationIntent,
  resolveSafeNavigationAction,
  createNavError,
};
