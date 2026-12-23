const Client = require('../models/Client');
const OldClient = require('../models/OldClient');
const {
  toMoney,
  addMoney,
  subMoney,
  sumMoney,
  clampNonNegative,
  toPaise,
} = require('../utils/money');

/**
 * Normalize departmentAmounts payload (Map, JSON string, or plain object) into INR Numbers.
 * Preserves existing clientController behavior with paise-safe parsing.
 */
function normalizeDepartmentAmounts(raw) {
  if (!raw) return {};
  let obj = raw;
  if (typeof obj === 'string') {
    try {
      obj = JSON.parse(obj);
    } catch {
      return {};
    }
  }
  if (obj instanceof Map) {
    obj = Object.fromEntries(obj.entries());
  }
  if (typeof obj !== 'object' || Array.isArray(obj)) return {};

  const cleaned = {};
  for (const [dept, val] of Object.entries(obj)) {
    const key = String(dept || '').trim();
    if (!key) continue;
    const num = Number(val);
    cleaned[key] = Number.isFinite(num) && num >= 0 ? toMoney(num) : 0;
  }
  return cleaned;
}

/**
 * Determine canonical total amount for an active client, OldClient, or archived history cycle.
 * @param {object} target - Client doc, OldClient doc, or history cycle item
 * @param {{ modelName?: 'Client'|'OldClient'|'History' }} [options]
 * @returns {number}
 */
function resolveTargetTotalAmount(target, options = {}) {
  if (!target) return 0;
  const modelName = options.modelName;
  if (modelName === 'OldClient') {
    const raw = target.totalAmount !== undefined ? target.totalAmount : target.totalPrice;
    return clampNonNegative(raw);
  }
  const raw = target.totalPrice !== undefined ? target.totalPrice : target.totalAmount;
  return clampNonNegative(raw);
}

/**
 * Canonical client account / cycle financial summary:
 * - totalAmount: contract price for the cycle/account
 * - grossPaid: sum of recorded payments[] (or legacy stored paidAmount when payments[] is empty)
 * - refunds: reversal/refund total (0 when no explicit reversals exist)
 * - netPaid: stored paidAmount when maintained incrementally, else paymentsTotal
 * - pendingAmount: max(0, totalAmount - netPaid)
 *
 * @param {object} target
 * @param {{ modelName?: 'Client'|'OldClient'|'History' }} [options]
 */
function calculateAccountSummary(target, options = {}) {
  if (!target) {
    return {
      totalAmount: 0,
      grossPaid: 0,
      refunds: 0,
      netPaid: 0,
      pendingAmount: 0,
      paymentsCount: 0,
      paymentsSum: 0,
      storedPaidMatchesPayments: true,
    };
  }

  const totalAmount = resolveTargetTotalAmount(target, options);
  const payments = Array.isArray(target.payments) ? target.payments : [];
  const paymentsSum = sumMoney(payments, (p) => Math.max(0, Number(p?.amount) || 0));

  const hasStoredPaid = target.paidAmount !== undefined && target.paidAmount !== null;
  const storedPaid = hasStoredPaid ? clampNonNegative(target.paidAmount) : paymentsSum;

  // Preserve compatibility with legacy accounts that had advance paidAmount set at creation
  // with an empty payments[] array, while keeping incremental payment updates canonical.
  const netPaid = payments.length > 0 ? storedPaid : storedPaid;
  const grossPaid = payments.length > 0 ? Math.max(paymentsSum, netPaid) : netPaid;
  const pendingAmount = clampNonNegative(subMoney(totalAmount, netPaid));
  const storedPaidMatchesPayments =
    payments.length === 0 || toPaise(storedPaid) === toPaise(paymentsSum);

  return {
    totalAmount,
    grossPaid: toMoney(grossPaid),
    refunds: 0,
    netPaid: toMoney(netPaid),
    pendingAmount,
    paymentsCount: payments.length,
    paymentsSum,
    storedPaidMatchesPayments,
  };
}

/**
 * Recompute and apply updated paidAmount/pendingAmount after adding or adjusting a payment.
 * Uses Pending = max(0, TotalAmount - NetPaid).
 *
 * @param {object} target - Mutable Client, OldClient, or history cycle item
 * @param {number} deltaAmount - Signed delta (positive for payment, negative for reversal/delete)
 * @param {{ modelName?: 'Client'|'OldClient'|'History' }} [options]
 * @returns {{ totalAmount: number, paidAmount: number, pendingAmount: number }}
 */
function applyBalanceDelta(target, deltaAmount, options = {}) {
  const totalAmount = resolveTargetTotalAmount(target, options);
  const currentPaid = clampNonNegative(target.paidAmount || 0);
  const nextPaid = clampNonNegative(addMoney(currentPaid, deltaAmount));
  const nextPending = clampNonNegative(subMoney(totalAmount, nextPaid));

  target.paidAmount = nextPaid;
  target.pendingAmount = nextPending;

  return {
    totalAmount,
    paidAmount: nextPaid,
    pendingAmount: nextPending,
  };
}

/**
 * Locate a Client or OldClient document by ID (checking Client first, then OldClient).
 * @param {string} clientId
 * @param {{ session?: any }} [options]
 * @returns {Promise<{ doc: any, modelName: 'Client'|'OldClient', Model: any } | null>}
 */
async function findClientAccountById(clientId, options = {}) {
  if (!clientId) return null;
  const session = options.session || null;

  let query = Client.findById(clientId);
  if (session && typeof query?.session === 'function') query = query.session(session);
  const client = await query;
  if (client) {
    return { doc: client, modelName: 'Client', Model: Client };
  }

  let oldQuery = OldClient.findById(clientId);
  if (session && typeof oldQuery?.session === 'function') oldQuery = oldQuery.session(session);
  const oldClient = await oldQuery;
  if (oldClient) {
    return { doc: oldClient, modelName: 'OldClient', Model: OldClient };
  }

  return null;
}

/**
 * Resolve target cycle object (active document or history[historyIndex]) and its balances.
 */
function resolveBillingTarget(doc, modelName, historyIndex) {
  const hasHistoryIdx =
    historyIndex !== undefined &&
    historyIndex !== null &&
    historyIndex !== '' &&
    !Number.isNaN(Number(historyIndex));

  if (hasHistoryIdx) {
    const idx = Number(historyIndex);
    if (!Array.isArray(doc.history) || idx < 0 || idx >= doc.history.length) {
      const err = new Error('Client history cycle not found');
      err.statusCode = 404;
      throw err;
    }
    const target = doc.history[idx];
    const summary = calculateAccountSummary(target, { modelName: 'History' });
    return {
      isHistory: true,
      historyIndex: idx,
      target,
      summary,
      options: { modelName: 'History' },
    };
  }

  const summary = calculateAccountSummary(doc, { modelName });
  return {
    isHistory: false,
    historyIndex: null,
    target: doc,
    summary,
    options: { modelName },
  };
}

/**
 * Compute initial financial fields when creating/updating/renewing a Client or OldClient cycle.
 */
function computeInitialBalances(totalRaw, paidRaw = 0) {
  const totalAmount = clampNonNegative(totalRaw);
  const paidAmount = clampNonNegative(paidRaw);
  const pendingAmount = clampNonNegative(subMoney(totalAmount, paidAmount));
  return { totalAmount, paidAmount, pendingAmount };
}

module.exports = {
  normalizeDepartmentAmounts,
  resolveTargetTotalAmount,
  calculateAccountSummary,
  applyBalanceDelta,
  findClientAccountById,
  resolveBillingTarget,
  computeInitialBalances,
};
