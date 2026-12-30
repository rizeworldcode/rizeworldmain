const mongoose = require('mongoose');

/**
 * Normalize a numeric value to integer paise (1 INR = 100 paise)
 * to avoid IEEE-754 floating-point drift in financial calculations.
 * @param {number|string|null|undefined} value
 * @returns {number}
 */
function toPaise(value) {
  if (value === null || value === undefined || value === '') return 0;
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}

/**
 * Convert integer paise back to 2-decimal INR Number.
 * @param {number} paise
 * @returns {number}
 */
function fromPaise(paise) {
  if (!Number.isFinite(paise)) return 0;
  return Math.round(paise) / 100;
}

/**
 * Normalize any monetary value to 2-decimal INR Number.
 * @param {number|string|null|undefined} value
 * @returns {number}
 */
function toMoney(value) {
  return fromPaise(toPaise(value));
}

function addMoney(a, b) {
  return fromPaise(toPaise(a) + toPaise(b));
}

function subMoney(a, b) {
  return fromPaise(toPaise(a) - toPaise(b));
}

function sumMoney(items, selector) {
  if (!Array.isArray(items) || items.length === 0) return 0;
  let totalPaise = 0;
  for (let i = 0; i < items.length; i++) {
    const raw = typeof selector === 'function' ? selector(items[i], i) : items[i];
    totalPaise += toPaise(raw);
  }
  return fromPaise(totalPaise);
}

function clampNonNegative(value) {
  const paise = toPaise(value);
  return paise > 0 ? fromPaise(paise) : 0;
}

/**
 * Normalize client/payment mode capitalization for Client schemas ('Online' | 'Cash' | 'Cheque').
 * @param {string|undefined} mode
 * @returns {'Online'|'Cash'|'Cheque'}
 */
function normalizeClientPaymentMode(mode) {
  const lower = String(mode || '').trim().toLowerCase();
  if (lower === 'cash') return 'Cash';
  if (lower === 'cheque' || lower === 'cheq') return 'Cheque';
  return 'Online';
}

/**
 * Normalize transaction payment mode ('cash' | 'online' | 'cheque').
 * @param {string|undefined} mode
 * @returns {'cash'|'online'|'cheque'}
 */
function normalizeTransactionMode(mode) {
  const lower = String(mode || '').trim().toLowerCase();
  if (lower === 'cash') return 'cash';
  if (lower === 'cheque' || lower === 'cheq') return 'cheque';
  return 'online';
}

function normalizeUtr(utr) {
  return String(utr || '').trim();
}

/**
 * Validate Online mode UTR format (12 to 16 chars after trim).
 * @param {string|undefined} mode
 * @param {string|undefined} utr
 * @returns {{ valid: boolean, utr: string, message?: string }}
 */
function validateOnlineUtr(mode, utr) {
  const lowerMode = String(mode || '').trim().toLowerCase();
  const cleanUtr = normalizeUtr(utr);
  if (lowerMode === 'online') {
    if (!cleanUtr || cleanUtr.length < 12 || cleanUtr.length > 16) {
      return {
        valid: false,
        utr: cleanUtr,
        message: 'UTR number must be between 12 and 16 characters for online mode.'
      };
    }
  }
  return { valid: true, utr: lowerMode === 'cash' ? '' : cleanUtr };
}

function getDateDayKey(dateInput) {
  if (!dateInput) return '';
  const d = new Date(dateInput);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

/**
 * Detect whether the active Mongoose connection supports replica-set multi-document transactions.
 * Standalone mongod and in-memory test mocks return false cleanly without throwing.
 * @param {import('mongoose').Connection} conn
 * @returns {boolean}
 */
function isReplicaSetSupported(conn = mongoose.connection) {
  try {
    if (!conn || conn.readyState !== 1) return false;
    const client = typeof conn.getClient === 'function' ? conn.getClient() : conn.client;
    const topologyType = client?.topology?.description?.type;
    return (
      topologyType === 'ReplicaSetWithPrimary' ||
      topologyType === 'Sharded' ||
      topologyType === 'LoadBalanced'
    );
  } catch {
    return false;
  }
}

/**
 * Execute multi-document financial writes inside a MongoDB ACID transaction when supported
 * by a replica set / mongos, or fall back to sequential execution with best-effort compensating
 * rollback on standalone MongoDB / unit test mocks.
 *
 * @template T
 * @param {(session: import('mongoose').ClientSession | null) => Promise<T>} workFn
 * @param {{ mongooseConnection?: import('mongoose').Connection, compensate?: (err: Error) => Promise<void> }} [options]
 * @returns {Promise<{ result: T, atomic: boolean }>}
 */
async function runWithOptionalTransaction(workFn, options = {}) {
  const conn = options.mongooseConnection || mongoose.connection;
  const compensate = typeof options.compensate === 'function' ? options.compensate : null;

  if (isReplicaSetSupported(conn) && typeof conn.startSession === 'function') {
    const session = await conn.startSession();
    try {
      let result;
      await session.withTransaction(async () => {
        result = await workFn(session);
      });
      return { result, atomic: true };
    } catch (err) {
      const msg = String(err?.message || '');
      const isUnsupportedTopology =
        msg.includes('Transaction numbers are only allowed on a replica set member or mongos') ||
        msg.includes('does not support transactions');
      if (!isUnsupportedTopology) {
        throw err;
      }
      // Fall through cleanly to standalone non-atomic execution + compensation
    } finally {
      await session.endSession().catch(() => {});
    }
  }

  try {
    const result = await workFn(null);
    return { result, atomic: false };
  } catch (err) {
    if (compensate) {
      await compensate(err).catch(() => {});
    }
    throw err;
  }
}

module.exports = {
  toPaise,
  fromPaise,
  toMoney,
  addMoney,
  subMoney,
  sumMoney,
  clampNonNegative,
  normalizeClientPaymentMode,
  normalizeTransactionMode,
  normalizeUtr,
  validateOnlineUtr,
  getDateDayKey,
  isReplicaSetSupported,
  runWithOptionalTransaction,
};
