const Transaction = require('../models/Transaction');
const Client = require('../models/Client');
const OldClient = require('../models/OldClient');
const cache = require('../utils/cache');
const {
  toPaise,
  toMoney,
  normalizeClientPaymentMode,
  normalizeUtr,
  validateOnlineUtr,
} = require('../utils/money');
const {
  findClientAccountById,
  resolveBillingTarget,
  applyBalanceDelta,
} = require('./clientAccountService');

const IDEMPOTENCY_TTL_SECONDS = 600;

function flushFinanceCaches() {
  cache.flushByPrefix('transactions');
  cache.flushByPrefix('dashboard:');
  cache.flushByPrefix('clients:');
  cache.flushByPrefix('old-clients');
}

function createHttpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

/**
 * Check whether an Online UTR already exists on the given client/old-client payments or Transactions.
 * @param {{ utr: string, excludeTransactionId?: string, excludePaymentId?: string }} params
 */
async function ensureUniqueOnlineUtr({ utr, mode, excludeTransactionId, excludePaymentId, session }) {
  const lowerMode = String(mode || '').trim().toLowerCase();
  const cleanUtr = normalizeUtr(utr);
  if (lowerMode !== 'online' || !cleanUtr) return;

  const esc = cleanUtr.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`^${esc}$`, 'i');

  const txFilter = { utrNumber: regex };
  if (excludeTransactionId) {
    txFilter._id = { $ne: excludeTransactionId };
  }
  let txQuery = Transaction.findOne(txFilter).lean();
  if (session && typeof txQuery?.session === 'function') txQuery = txQuery.session(session);
  const existingTx = await txQuery;
  if (existingTx) {
    throw createHttpError(409, `Duplicate payment rejected: UTR "${cleanUtr}" has already been recorded.`);
  }

  let clientQuery = Client.findOne({
    $or: [{ 'payments.utr': regex }, { 'history.payments.utr': regex }],
  }).lean();
  if (session && typeof clientQuery?.session === 'function') clientQuery = clientQuery.session(session);
  const existingClient = await clientQuery;

  const checkDocPayments = (doc) => {
    if (!doc) return false;
    const activeMatch = (doc.payments || []).some(
      (p) => regex.test(normalizeUtr(p?.utr)) && (!excludePaymentId || String(p?._id) !== String(excludePaymentId))
    );
    if (activeMatch) return true;
    return (doc.history || []).some((h) =>
      (h.payments || []).some(
        (p) => regex.test(normalizeUtr(p?.utr)) && (!excludePaymentId || String(p?._id) !== String(excludePaymentId))
      )
    );
  };

  if (checkDocPayments(existingClient)) {
    throw createHttpError(409, `Duplicate payment rejected: UTR "${cleanUtr}" has already been recorded.`);
  }

  let oldQuery = OldClient.findOne({
    $or: [{ 'payments.utr': regex }, { 'history.payments.utr': regex }],
  }).lean();
  if (session && typeof oldQuery?.session === 'function') oldQuery = oldQuery.session(session);
  const existingOld = await oldQuery;

  if (checkDocPayments(existingOld)) {
    throw createHttpError(409, `Duplicate payment rejected: UTR "${cleanUtr}" has already been recorded.`);
  }
}

/**
 * Guard against duplicate requests supplying the same idempotencyKey.
 */
function assertAndTrackIdempotencyKey(idempotencyKey) {
  if (!idempotencyKey) return null;
  const cleanKey = String(idempotencyKey).trim();
  if (!cleanKey) return null;
  const cacheKey = `idem:payment:${cleanKey}`;
  if (cache.get(cacheKey)) {
    throw createHttpError(409, 'Duplicate payment submission detected (idempotency key already used).');
  }
  return cacheKey;
}

/**
 * Canonical client payment recording service.
 * Supports active Client, OldClient, and archived history[historyIndex] cycles.
 */
async function recordClientPayment(input) {
  const {
    clientId,
    payingAmount,
    amount: rawAmount,
    mode,
    date,
    utr,
    utrNumber,
    month,
    periodFrom,
    periodTo,
    projectPeriod,
    historyIndex,
    idempotencyKey,
    session = null,
    skipCacheFlush = false,
  } = input || {};

  const amountVal = payingAmount !== undefined ? payingAmount : rawAmount;
  const normalizedAmount = toMoney(amountVal);
  if (!Number.isFinite(Number(amountVal)) || toPaise(normalizedAmount) <= 0) {
    throw createHttpError(400, 'Valid positive paying amount is required.');
  }

  const idemCacheKey = assertAndTrackIdempotencyKey(idempotencyKey);

  const rawUtr = utr !== undefined ? utr : utrNumber;
  const utrCheck = validateOnlineUtr(mode, rawUtr);
  if (!utrCheck.valid) {
    throw createHttpError(400, utrCheck.message);
  }

  await ensureUniqueOnlineUtr({
    utr: utrCheck.utr,
    mode,
    session,
  });

  const found = await findClientAccountById(clientId, { session });
  if (!found) {
    throw createHttpError(404, 'Client not found');
  }

  const { doc, modelName } = found;
  const billing = resolveBillingTarget(doc, modelName, historyIndex);
  const currentPending = billing.summary.pendingAmount;

  if (toPaise(normalizedAmount) > toPaise(currentPending)) {
    throw createHttpError(
      400,
      `Paying amount (₹${normalizedAmount}) cannot exceed the pending amount (₹${currentPending})`
    );
  }

  const paymentEntry = {
    date: date ? new Date(date) : new Date(),
    amount: normalizedAmount,
    mode: normalizeClientPaymentMode(mode),
    utr: utrCheck.utr,
    month: month || '',
    periodFrom: periodFrom || undefined,
    periodTo: periodTo || undefined,
    projectPeriod: projectPeriod || '',
  };

  if (!Array.isArray(billing.target.payments)) {
    billing.target.payments = [];
  }
  billing.target.payments.push(paymentEntry);
  applyBalanceDelta(billing.target, normalizedAmount, billing.options);

  if (billing.isHistory) {
    doc.markModified('history');
  }

  await doc.save(session ? { session } : undefined);

  if (idemCacheKey) {
    cache.set(idemCacheKey, { clientId: String(doc._id), amount: normalizedAmount }, IDEMPOTENCY_TTL_SECONDS);
  }

  if (!skipCacheFlush) {
    flushFinanceCaches();
  }

  const recordedPayment = billing.target.payments[billing.target.payments.length - 1];
  return {
    client: doc,
    modelName,
    payment: recordedPayment,
    isHistory: billing.isHistory,
    historyIndex: billing.historyIndex,
  };
}

module.exports = {
  flushFinanceCaches,
  createHttpError,
  ensureUniqueOnlineUtr,
  assertAndTrackIdempotencyKey,
  recordClientPayment,
};
