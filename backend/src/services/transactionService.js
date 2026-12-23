const mongoose = require('mongoose');
const Transaction = require('../models/Transaction');
const Client = require('../models/Client');
const OldClient = require('../models/OldClient');
const cache = require('../utils/cache');
const { extractClientPayments } = require('../utils/paymentExtractor');
const {
  toPaise,
  toMoney,
  subMoney,
  normalizeClientPaymentMode,
  normalizeTransactionMode,
  normalizeUtr,
  validateOnlineUtr,
  getDateDayKey,
  runWithOptionalTransaction,
} = require('../utils/money');
const {
  findClientAccountById,
  resolveBillingTarget,
  applyBalanceDelta,
} = require('./clientAccountService');
const {
  flushFinanceCaches,
  createHttpError,
  ensureUniqueOnlineUtr,
  assertAndTrackIdempotencyKey,
} = require('./paymentService');

const IDEMPOTENCY_TTL_SECONDS = 600;

/**
 * Deduplicate extracted Client/OldClient payment rows against existing Transaction documents
 * that represent the same linked client payment, preventing historical or API double-counting.
 * Uses 1-to-1 multiset consumption so genuinely distinct payments on the same day are preserved.
 */
function deduplicateLedgerEntries(dbTransactions = [], extractedClientPayments = []) {
  const txBucketsByUtr = new Map();
  const txBucketsByDay = new Map();
  const txBucketsByAmount = new Map();

  const pushBucket = (map, key, idx) => {
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(idx);
  };

  const normalizedTx = dbTransactions.map((tx, idx) => {
    const tObj = {
      ...tx,
      source: tx.type,
    };

    const isClientIncome =
      (tx.type === 'client_payment' || tx.type === 'income') &&
      tx.referenceId &&
      tx.referenceModel === 'Client';

    if (isClientIncome) {
      const refId = String(tx.referenceId);
      const amtPaise = toPaise(tx.amount);
      const cleanUtr = normalizeUtr(tx.utrNumber).toLowerCase();
      const dayKey = getDateDayKey(tx.date);

      if (cleanUtr) {
        pushBucket(txBucketsByUtr, `${refId}|${amtPaise}|${cleanUtr}`, idx);
      }
      if (dayKey) {
        pushBucket(txBucketsByDay, `${refId}|${amtPaise}|${dayKey}`, idx);
      }
      pushBucket(txBucketsByAmount, `${refId}|${amtPaise}`, idx);
    }

    return tObj;
  });

  const consumedTxIndices = new Set();

  const takeUnconsumed = (map, key) => {
    const arr = map.get(key);
    if (!arr || arr.length === 0) return -1;
    while (arr.length > 0) {
      const idx = arr.shift();
      if (!consumedTxIndices.has(idx)) {
        consumedTxIndices.add(idx);
        return idx;
      }
    }
    return -1;
  };

  const nonDuplicateClientPayments = [];

  for (const cp of extractedClientPayments) {
    const refId = cp.referenceId ? String(cp.referenceId) : '';
    const amtPaise = toPaise(cp.amount);
    const cleanUtr = normalizeUtr(cp.utrNumber).toLowerCase();
    const dayKey = getDateDayKey(cp.date);

    let matchedIdx = -1;
    if (refId) {
      if (cleanUtr) {
        matchedIdx = takeUnconsumed(txBucketsByUtr, `${refId}|${amtPaise}|${cleanUtr}`);
      }
      if (matchedIdx === -1 && dayKey) {
        matchedIdx = takeUnconsumed(txBucketsByDay, `${refId}|${amtPaise}|${dayKey}`);
      }
      // Note: only use amount-day or UTR matching so distinct historical payments on different dates are preserved
    }

    if (matchedIdx !== -1) {
      const targetTx = normalizedTx[matchedIdx];
      if (!targetTx.projectPeriod && cp.projectPeriod) targetTx.projectPeriod = cp.projectPeriod;
      if (!targetTx.month && cp.month) targetTx.month = cp.month;
      if (!targetTx.periodFrom && cp.periodFrom) targetTx.periodFrom = cp.periodFrom;
      if (!targetTx.periodTo && cp.periodTo) targetTx.periodTo = cp.periodTo;
    } else {
      nonDuplicateClientPayments.push(cp);
    }
  }

  return [...normalizedTx, ...nonDuplicateClientPayments];
}

/**
 * Canonical unified ledger across Transactions, Clients, and OldClients.
 * Enforces date range & type filters and eliminates double-counting.
 */
async function getUnifiedLedger({ type, startDate, endDate } = {}) {
  const [transactions, clients, oldClients] = await Promise.all([
    Transaction.find().sort({ date: -1, createdAt: -1 }).lean(),
    Client.find().lean(),
    OldClient.find().lean(),
  ]);

  let filteredDbTransactions = transactions;
  if (startDate || endDate) {
    const start = startDate ? new Date(startDate) : new Date(0);
    const end = endDate ? new Date(endDate) : new Date();
    if (endDate) end.setHours(23, 59, 59, 999);
    filteredDbTransactions = transactions.filter((t) => {
      if (!t.date) return false;
      const d = new Date(t.date);
      return d >= start && d <= end;
    });
  }

  const clientPayments = extractClientPayments(clients, 'Client', startDate, endDate);
  const oldClientPayments = extractClientPayments(oldClients, 'OldClient', startDate, endDate);

  let combined = deduplicateLedgerEntries(filteredDbTransactions, [
    ...clientPayments,
    ...oldClientPayments,
  ]);

  if (type && type !== 'all') {
    if (type === 'income') {
      combined = combined.filter((t) => t.type === 'income' || t.type === 'client_payment');
    } else if (type === 'expense') {
      combined = combined.filter((t) => t.type === 'salary' || t.type === 'other_expenses');
    } else {
      combined = combined.filter((t) => t.type === type);
    }
  }

  combined.sort((a, b) => {
    const dateA = new Date(a.date || a.createdAt || 0).getTime();
    const dateB = new Date(b.date || b.createdAt || 0).getTime();
    return dateB - dateA;
  });

  return combined;
}

/**
 * Locate embedded or synthetic client payment by ObjectId or cp_* composite ID.
 */
async function findClientAndPayment(id) {
  let client = null;
  let payment = null;
  let paymentIndex = -1;
  let isDirectPayment = false;

  if (!id) {
    return {
      client: null,
      payment: null,
      paymentIndex: -1,
      isHistory: false,
      historyIndex: -1,
      modelName: 'Client',
      isDirectPayment: false,
    };
  }

  const idStr = String(id).trim();

  if (mongoose.Types.ObjectId.isValid(idStr) && idStr.length === 24) {
    const objId = new mongoose.Types.ObjectId(idStr);

    client = await Client.findOne({
      $or: [
        { 'payments._id': idStr },
        { 'payments._id': objId },
        { 'history.payments._id': idStr },
        { 'history.payments._id': objId },
      ],
    });

    if (client) {
      paymentIndex = (client.payments || []).findIndex((p) => p._id && p._id.toString() === idStr);
      if (paymentIndex !== -1) {
        return {
          client,
          payment: client.payments[paymentIndex],
          paymentIndex,
          isHistory: false,
          historyIndex: -1,
          modelName: 'Client',
          isDirectPayment: false,
        };
      }

      for (let i = 0; i < (client.history || []).length; i++) {
        const hpIdx = (client.history[i].payments || []).findIndex((p) => p._id && p._id.toString() === idStr);
        if (hpIdx !== -1) {
          return {
            client,
            payment: client.history[i].payments[hpIdx],
            paymentIndex: hpIdx,
            isHistory: true,
            historyIndex: i,
            modelName: 'Client',
            isDirectPayment: false,
          };
        }
      }
    }

    const oldClient = await OldClient.findOne({
      $or: [
        { 'payments._id': idStr },
        { 'payments._id': objId },
        { 'history.payments._id': idStr },
        { 'history.payments._id': objId },
      ],
    });

    if (oldClient) {
      paymentIndex = (oldClient.payments || []).findIndex((p) => p._id && p._id.toString() === idStr);
      if (paymentIndex !== -1) {
        return {
          client: oldClient,
          payment: oldClient.payments[paymentIndex],
          paymentIndex,
          isHistory: false,
          historyIndex: -1,
          modelName: 'OldClient',
          isDirectPayment: false,
        };
      }

      for (let i = 0; i < (oldClient.history || []).length; i++) {
        const hpIdx = (oldClient.history[i].payments || []).findIndex((p) => p._id && p._id.toString() === idStr);
        if (hpIdx !== -1) {
          return {
            client: oldClient,
            payment: oldClient.history[i].payments[hpIdx],
            paymentIndex: hpIdx,
            isHistory: true,
            historyIndex: i,
            modelName: 'OldClient',
            isDirectPayment: false,
          };
        }
      }
    }
  }

  if (idStr.includes('_curr_') || idStr.includes('_hist_') || idStr.endsWith('_direct') || idStr.endsWith('_direct_payment')) {
    if (idStr.includes('_curr_')) {
      const parts = idStr.split('_curr_');
      const targetClientId = parts[0].replace(/^cp_|^client_payment_/, '');
      const pIdx = parseInt(parts[1], 10);

      client = (await Client.findById(targetClientId)) || (await OldClient.findById(targetClientId));
      if (client) {
        const mName = client.constructor?.modelName || (client.totalPrice !== undefined ? 'Client' : 'OldClient');
        if (client.payments && client.payments[pIdx]) {
          return {
            client,
            payment: client.payments[pIdx],
            paymentIndex: pIdx,
            isHistory: false,
            historyIndex: -1,
            modelName: mName,
            isDirectPayment: false,
          };
        }
      }
    } else if (idStr.includes('_hist_')) {
      const parts = idStr.split('_hist_');
      const targetClientId = parts[0].replace(/^cp_|^client_payment_/, '');
      const indices = parts[1].split('_');
      const hIdx = parseInt(indices[0], 10);
      const pIdx = parseInt(indices[1], 10);

      client = (await Client.findById(targetClientId)) || (await OldClient.findById(targetClientId));
      if (client) {
        const mName = client.constructor?.modelName || (client.totalPrice !== undefined ? 'Client' : 'OldClient');
        if (client.history && client.history[hIdx] && client.history[hIdx].payments && client.history[hIdx].payments[pIdx]) {
          return {
            client,
            payment: client.history[hIdx].payments[pIdx],
            paymentIndex: pIdx,
            isHistory: true,
            historyIndex: hIdx,
            modelName: mName,
            isDirectPayment: false,
          };
        }
      }
    } else if (idStr.endsWith('_direct') || idStr.endsWith('_direct_payment')) {
      const targetClientId = idStr.replace(/^cp_|^client_payment_/, '').replace(/_direct_payment$|_direct$/, '');
      client = (await Client.findById(targetClientId)) || (await OldClient.findById(targetClientId));
      if (client && client.paidAmount > 0) {
        const mName = client.constructor?.modelName || (client.totalPrice !== undefined ? 'Client' : 'OldClient');
        payment = {
          _id: idStr,
          amount: client.paidAmount,
          date: client.updatedAt || client.startDate || client.createdAt,
          mode: 'Online',
          utr: '',
          isDirectPayment: true,
        };
        isDirectPayment = true;
        return {
          client,
          payment,
          paymentIndex: -1,
          isHistory: false,
          historyIndex: -1,
          modelName: mName,
          isDirectPayment,
        };
      }
    }
  }

  return {
    client: null,
    payment: null,
    paymentIndex: -1,
    isHistory: false,
    historyIndex: -1,
    modelName: 'Client',
    isDirectPayment: false,
  };
}

/**
 * Create a Transaction and, when linked to Client/OldClient, synchronize balances atomically (or via compensating rollback).
 */
async function createTransaction(payload, options = {}) {
  const {
    type,
    source,
    name,
    amount: rawAmount,
    date,
    mode,
    method,
    utrNumber,
    referenceId,
    referenceModel,
    description,
    historyIndex,
    idempotencyKey,
  } = payload || {};

  const transactionType = type || source;
  const amount = toMoney(rawAmount);

  if (!transactionType) {
    throw createHttpError(400, 'Transaction type is required.');
  }
  if (!Number.isFinite(Number(rawAmount)) || toPaise(amount) <= 0) {
    throw createHttpError(400, 'Transaction amount must be a positive number.');
  }

  const idemKey = idempotencyKey || options.idempotencyKey;
  const idemCacheKey = assertAndTrackIdempotencyKey(idemKey);

  const utrCheck = validateOnlineUtr(mode, utrNumber);
  if (!utrCheck.valid) {
    throw createHttpError(400, utrCheck.message);
  }

  await ensureUniqueOnlineUtr({
    utr: utrCheck.utr,
    mode,
  });

  let clientAccount = null;
  let billing = null;

  if (referenceId && (referenceModel === 'Client' || referenceModel === 'OldClient')) {
    clientAccount = await findClientAccountById(referenceId);
    if (!clientAccount) {
      throw createHttpError(404, 'Client not found');
    }
    billing = resolveBillingTarget(clientAccount.doc, clientAccount.modelName, historyIndex);
    if (toPaise(amount) > toPaise(billing.summary.pendingAmount)) {
      throw createHttpError(
        400,
        `Transaction amount (₹${amount}) cannot exceed the client's pending amount (₹${billing.summary.pendingAmount})`
      );
    }
  }

  let savedTxId = null;

  const { result: transaction } = await runWithOptionalTransaction(
    async (session) => {
      const txDoc = new Transaction({
        type: transactionType,
        name,
        amount,
        date,
        mode: mode ? normalizeTransactionMode(mode) : undefined,
        method,
        utrNumber: String(mode || '').toLowerCase() === 'online' ? utrCheck.utr : undefined,
        referenceId,
        referenceModel: referenceModel === 'OldClient' ? 'Client' : referenceModel,
        description,
      });

      await txDoc.save(session ? { session } : undefined);
      savedTxId = txDoc._id;

      if (clientAccount && billing) {
        const freshAccount = await findClientAccountById(referenceId, { session });
        const freshBilling = resolveBillingTarget(freshAccount.doc, freshAccount.modelName, historyIndex);
        if (!Array.isArray(freshBilling.target.payments)) {
          freshBilling.target.payments = [];
        }
        freshBilling.target.payments.push({
          date: date || new Date(),
          amount,
          mode: normalizeClientPaymentMode(mode),
          utr: utrCheck.utr,
        });
        applyBalanceDelta(freshBilling.target, amount, freshBilling.options);
        if (freshBilling.isHistory) {
          freshAccount.doc.markModified('history');
        }
        await freshAccount.doc.save(session ? { session } : undefined);
      }

      return txDoc;
    },
    {
      compensate: async () => {
        if (savedTxId) {
          await Transaction.findByIdAndDelete(savedTxId).catch(() => {});
        }
      },
    }
  );

  if (idemCacheKey) {
    cache.set(idemCacheKey, { transactionId: String(transaction._id), amount }, IDEMPOTENCY_TTL_SECONDS);
  }

  flushFinanceCaches();
  return transaction;
}

async function getAllTransactions(query = {}) {
  const { type, startDate, endDate } = query;
  const cacheKey = `transactions:${type || 'all'}:${startDate || ''}:${endDate || ''}`;
  return cache.fetchOrCompute(
    cacheKey,
    () => getUnifiedLedger({ type, startDate, endDate }),
    60
  );
}

async function getTransactionById(id) {
  let transaction = null;
  if (mongoose.Types.ObjectId.isValid(id)) {
    transaction = await Transaction.findById(id).lean();
  }
  if (transaction) {
    return transaction;
  }

  const { client, payment } = await findClientAndPayment(id);
  if (client && payment) {
    return {
      _id: payment._id || id,
      type: 'client_payment',
      name: client.name,
      amount: payment.amount,
      date: payment.date,
      mode: payment.mode,
      method:
        (payment.mode || '').toLowerCase() === 'online'
          ? 'bank_transfer'
          : (payment.mode || '').toLowerCase() === 'cheque'
            ? 'cheque'
            : 'cash',
      utrNumber: payment.utr || null,
      referenceId: client._id,
      referenceModel: 'Client',
      description: 'Client payment',
    };
  }

  throw createHttpError(404, 'Transaction not found');
}

/**
 * Helper to match and synchronize a Client/OldClient embedded payment when its linked Transaction is edited/deleted.
 */
function findMatchingPaymentInTarget(target, txDoc) {
  if (!target || !Array.isArray(target.payments)) return -1;
  const txUtr = normalizeUtr(txDoc.utrNumber).toLowerCase();
  const txAmtPaise = toPaise(txDoc.amount);
  const txDay = getDateDayKey(txDoc.date);

  if (txUtr) {
    const idx = target.payments.findIndex(
      (p) => normalizeUtr(p?.utr).toLowerCase() === txUtr && toPaise(p?.amount) === txAmtPaise
    );
    if (idx !== -1) return idx;
  }
  return target.payments.findIndex(
    (p) => toPaise(p?.amount) === txAmtPaise && getDateDayKey(p?.date) === txDay
  );
}

async function updateTransaction(id, payload = {}) {
  const { name, amount: rawAmount, date, mode, method, utrNumber, description } = payload;

  let existingTx = null;
  if (mongoose.Types.ObjectId.isValid(id)) {
    existingTx = await Transaction.findById(id);
  }

  if (existingTx) {
    const effectiveMode = mode || existingTx.mode;
    const effectiveUtr = utrNumber !== undefined ? utrNumber : existingTx.utrNumber;
    const utrCheck = validateOnlineUtr(effectiveMode, effectiveUtr);
    if (!utrCheck.valid) {
      throw createHttpError(400, utrCheck.message);
    }

    await ensureUniqueOnlineUtr({
      utr: utrCheck.utr,
      mode: effectiveMode,
      excludeTransactionId: String(existingTx._id),
    });

    const oldAmount = toMoney(existingTx.amount);
    const newAmount = rawAmount !== undefined ? toMoney(rawAmount) : oldAmount;
    if (rawAmount !== undefined && (!Number.isFinite(Number(rawAmount)) || toPaise(newAmount) <= 0)) {
      throw createHttpError(400, 'Transaction amount must be positive.');
    }
    const diff = subMoney(newAmount, oldAmount);

    const { result: updatedTransaction } = await runWithOptionalTransaction(async (session) => {
      if (existingTx.referenceId && existingTx.referenceModel === 'Client') {
        const account = await findClientAccountById(existingTx.referenceId, { session });
        if (account) {
          const pIdx = findMatchingPaymentInTarget(account.doc, existingTx);
          if (pIdx !== -1) {
            const currentPending = toMoney(account.doc.pendingAmount);
            if (toPaise(diff) > toPaise(currentPending)) {
              throw createHttpError(
                400,
                `Updated payment amount exceeds pending client amount by ₹${subMoney(diff, currentPending)}`
              );
            }
            const p = account.doc.payments[pIdx];
            p.amount = newAmount;
            if (date) p.date = new Date(date);
            if (mode) p.mode = normalizeClientPaymentMode(mode);
            if (utrNumber !== undefined) p.utr = p.mode === 'Cash' ? '' : utrCheck.utr;
            applyBalanceDelta(account.doc, diff, { modelName: account.modelName });
            await account.doc.save(session ? { session } : undefined);
          }
        }
      }

      if (name !== undefined) existingTx.name = name;
      if (rawAmount !== undefined) existingTx.amount = newAmount;
      if (date !== undefined) existingTx.date = date;
      if (mode !== undefined) existingTx.mode = normalizeTransactionMode(mode);
      if (method !== undefined) existingTx.method = method;
      if (utrNumber !== undefined || mode !== undefined) {
        existingTx.utrNumber = String(existingTx.mode || '').toLowerCase() === 'cash' ? '' : utrCheck.utr;
      }
      if (description !== undefined) existingTx.description = description;

      await existingTx.save(session ? { session } : undefined);
      return existingTx;
    });

    flushFinanceCaches();
    return updatedTransaction;
  }

  // Fallback: synthetic / embedded client payment
  const { client, payment, isHistory, historyIndex, modelName, isDirectPayment } =
    await findClientAndPayment(id);

  if (!client || !payment) {
    throw createHttpError(404, 'Transaction not found');
  }

  const oldAmount = toMoney(payment.amount || 0);
  const newAmount = rawAmount !== undefined ? toMoney(rawAmount) : oldAmount;
  if (rawAmount !== undefined && (!Number.isFinite(Number(rawAmount)) || toPaise(newAmount) <= 0)) {
    throw createHttpError(400, 'Payment amount must be positive.');
  }
  const diff = subMoney(newAmount, oldAmount);

  if (isDirectPayment) {
    const totalAmt = toMoney(client.totalPrice !== undefined ? client.totalPrice : client.totalAmount);
    if (toPaise(newAmount) > toPaise(totalAmt)) {
      throw createHttpError(400, `Updated payment amount exceeds client total by ₹${subMoney(newAmount, totalAmt)}`);
    }
    client.paidAmount = newAmount;
    client.pendingAmount = Math.max(0, subMoney(totalAmt, newAmount));
    await client.save();
  } else {
    const target = isHistory ? client.history[historyIndex] : client;
    const targetOptions = { modelName: isHistory ? 'History' : modelName };
    const billing = resolveBillingTarget(client, modelName, isHistory ? historyIndex : undefined);
    const currentPending = billing.summary.pendingAmount;

    if (toPaise(diff) > toPaise(currentPending)) {
      throw createHttpError(
        400,
        `Updated payment amount exceeds pending client amount by ₹${subMoney(diff, currentPending)}`
      );
    }

    const effectiveMode = mode !== undefined ? mode : payment.mode;
    const effectiveUtr = utrNumber !== undefined ? utrNumber : payment.utr;
    const utrCheck = validateOnlineUtr(effectiveMode, effectiveUtr);
    if (!utrCheck.valid) {
      throw createHttpError(400, utrCheck.message);
    }

    await ensureUniqueOnlineUtr({
      utr: utrCheck.utr,
      mode: effectiveMode,
      excludePaymentId: payment._id ? String(payment._id) : undefined,
    });

    applyBalanceDelta(target, diff, targetOptions);
    payment.amount = newAmount;
    if (date) payment.date = new Date(date);
    if (mode) payment.mode = normalizeClientPaymentMode(mode);
    if (utrNumber !== undefined || mode !== undefined) {
      payment.utr = payment.mode === 'Cash' ? '' : utrCheck.utr;
    }

    if (isHistory) client.markModified('history');
    await client.save();
  }

  flushFinanceCaches();

  return {
    _id: payment._id || id,
    type: 'client_payment',
    name: client.name,
    amount: payment.amount,
    date: payment.date,
    mode: payment.mode,
    method:
      (payment.mode || '').toLowerCase() === 'online'
        ? 'bank_transfer'
        : (payment.mode || '').toLowerCase() === 'cheque'
          ? 'cheque'
          : 'cash',
    utrNumber: payment.utr || null,
    referenceId: client._id,
    referenceModel: 'Client',
    description: 'Client payment',
  };
}

async function deleteTransaction(id) {
  let existingTx = null;
  if (mongoose.Types.ObjectId.isValid(id)) {
    existingTx = await Transaction.findById(id);
  }

  if (existingTx) {
    await runWithOptionalTransaction(async (session) => {
      if (existingTx.referenceId && existingTx.referenceModel === 'Client') {
        const account = await findClientAccountById(existingTx.referenceId, { session });
        if (account) {
          const pIdx = findMatchingPaymentInTarget(account.doc, existingTx);
          if (pIdx !== -1) {
            const removed = account.doc.payments[pIdx];
            account.doc.payments.splice(pIdx, 1);
            applyBalanceDelta(account.doc, -toMoney(removed.amount || existingTx.amount), {
              modelName: account.modelName,
            });
            await account.doc.save(session ? { session } : undefined);
          }
        }
      }
      await Transaction.findByIdAndDelete(existingTx._id, session ? { session } : undefined);
    });

    flushFinanceCaches();
    return { message: 'Transaction deleted successfully' };
  }

  const { client, payment, paymentIndex, isHistory, historyIndex, modelName, isDirectPayment } =
    await findClientAndPayment(id);

  if (!client || !payment) {
    throw createHttpError(404, 'Transaction not found');
  }

  if (isDirectPayment) {
    const totalAmt = toMoney(client.totalPrice !== undefined ? client.totalPrice : client.totalAmount);
    client.paidAmount = 0;
    client.pendingAmount = totalAmt;
    await client.save();
  } else if (isHistory && historyIndex >= 0 && paymentIndex >= 0) {
    const histItem = client.history[historyIndex];
    const removedAmount = toMoney(payment.amount || 0);
    histItem.payments.splice(paymentIndex, 1);
    applyBalanceDelta(histItem, -removedAmount, { modelName: 'History' });
    client.markModified('history');
    await client.save();
  } else if (paymentIndex >= 0) {
    const removedAmount = toMoney(payment.amount || 0);
    client.payments.splice(paymentIndex, 1);
    applyBalanceDelta(client, -removedAmount, { modelName });
    await client.save();
  }

  flushFinanceCaches();
  return { message: 'Client payment deleted successfully' };
}

module.exports = {
  deduplicateLedgerEntries,
  getUnifiedLedger,
  findClientAndPayment,
  createTransaction,
  getAllTransactions,
  getTransactionById,
  updateTransaction,
  deleteTransaction,
};
