const crypto = require('crypto');

const CONFIRMABLE_CRM_OPERATIONS = Object.freeze({
  CREATE: 'CRM_CREATE_LEAD',
  UPDATE: 'CRM_UPDATE_LEAD',
  DELETE: 'CRM_DELETE_LEAD',
});

const DEFAULT_CONFIRMATION_TTL_MS = 5 * 60 * 1000; // 5 minutes

function createConfirmationError(statusCode, message, code = 'CONFIRMATION_ERROR') {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.publicMessage = message;
  err.code = code;
  return err;
}

/**
 * Safe structured audit logger for AI CRM operations.
 * Never logs passwords, JWTs, confirmation secrets, or unnecessary personal contact info.
 */
function auditCrmAction({ actorId, role, operation, leadId, unicId, confirmationId, result, reason }) {
  const shortConf = confirmationId ? String(confirmationId).slice(0, 8) : 'none';
  console.info(
    `[CRM-AI-AUDIT] ts=${new Date().toISOString()} actorId=${String(actorId || 'unknown')} role=${String(role || 'unknown')} op=${String(operation || 'unknown')} leadId=${String(leadId || 'n/a')} unicId=${String(unicId || 'n/a')} conf=${shortConf} result=${String(result)}${reason ? ` reason="${String(reason).replace(/"/g, "'")}"` : ''}`
  );
}

function createConfirmationStore({ defaultTtlMs = DEFAULT_CONFIRMATION_TTL_MS } = {}) {
  const pendingMap = new Map();

  function cleanupExpired(now = Date.now()) {
    if (pendingMap.size < 200) return;
    for (const [key, item] of pendingMap.entries()) {
      if (item.consumed || now > item.expiresAt) {
        pendingMap.delete(key);
      }
    }
  }

  function createPendingConfirmation({
    userId,
    operation,
    leadId = null,
    unicId = null,
    validatedPayload = {},
    preview = {},
    ttlMs = defaultTtlMs,
  }) {
    if (!userId) {
      throw createConfirmationError(401, 'Authenticated user is required to create confirmation.', 'AUTH_REQUIRED');
    }
    if (!Object.values(CONFIRMABLE_CRM_OPERATIONS).includes(operation)) {
      throw createConfirmationError(400, `Unsupported confirmation operation "${String(operation)}".`, 'INVALID_OPERATION');
    }

    cleanupExpired();

    const confirmationId = crypto.randomBytes(24).toString('hex');
    const now = Date.now();
    const effectiveTtl = Math.max(1000, Number(ttlMs) || defaultTtlMs);
    const expiresAt = now + effectiveTtl;

    // Deep clone validatedPayload so external mutations cannot alter stored server intent
    const snapshot = JSON.parse(JSON.stringify(validatedPayload || {}));

    pendingMap.set(confirmationId, {
      confirmationId,
      userId: String(userId),
      operation,
      leadId: leadId ? String(leadId) : null,
      unicId: unicId || null,
      validatedPayload: snapshot,
      preview: JSON.parse(JSON.stringify(preview || {})),
      createdAt: now,
      expiresAt,
      consumed: false,
    });

    return {
      confirmationId,
      operation,
      expiresAt: new Date(expiresAt).toISOString(),
      ttlSeconds: Math.round(effectiveTtl / 1000),
      preview,
    };
  }

  /**
   * Peek and atomically claim a pending confirmation for execution.
   * Rejects missing, other-user, replayed, and expired confirmations cleanly.
   */
  function claimPendingConfirmation({ confirmationId, actorUserId, actorRole }) {
    if (!confirmationId || typeof confirmationId !== 'string' || !confirmationId.trim()) {
      throw createConfirmationError(400, 'A valid confirmationId is required.', 'INVALID_CONFIRMATION_ID');
    }

    const cleanId = confirmationId.trim();
    const record = pendingMap.get(cleanId);

    if (!record) {
      auditCrmAction({
        actorId: actorUserId,
        role: actorRole,
        operation: 'UNKNOWN',
        confirmationId: cleanId,
        result: 'REJECTED',
        reason: 'not_found',
      });
      throw createConfirmationError(
        404,
        'Pending confirmation was not found or has already been cleared.',
        'CONFIRMATION_NOT_FOUND'
      );
    }

    // Check ownership BEFORE modifying state so another user cannot replay/invalidate an owner's token
    if (record.userId !== String(actorUserId || '')) {
      auditCrmAction({
        actorId: actorUserId,
        role: actorRole,
        operation: record.operation,
        leadId: record.leadId,
        unicId: record.unicId,
        confirmationId: cleanId,
        result: 'REJECTED',
        reason: 'cross_user_forbidden',
      });
      throw createConfirmationError(
        403,
        'Access denied: This pending confirmation belongs to another administrator.',
        'CONFIRMATION_FORBIDDEN'
      );
    }

    if (record.consumed) {
      auditCrmAction({
        actorId: actorUserId,
        role: actorRole,
        operation: record.operation,
        leadId: record.leadId,
        unicId: record.unicId,
        confirmationId: cleanId,
        result: 'REJECTED',
        reason: 'replayed',
      });
      throw createConfirmationError(
        409,
        'This confirmation has already been used or cancelled.',
        'CONFIRMATION_REPLAYED'
      );
    }

    if (Date.now() > record.expiresAt) {
      record.consumed = true;
      pendingMap.delete(cleanId);
      auditCrmAction({
        actorId: actorUserId,
        role: actorRole,
        operation: record.operation,
        leadId: record.leadId,
        unicId: record.unicId,
        confirmationId: cleanId,
        result: 'REJECTED',
        reason: 'expired',
      });
      throw createConfirmationError(
        410,
        'Confirmation has expired. Please request the CRM operation again.',
        'CONFIRMATION_EXPIRED'
      );
    }

    // Mark consumed atomically BEFORE DB write to prevent concurrent double execution
    record.consumed = true;
    return record;
  }

  function cancelPendingConfirmation({ confirmationId, actorUserId, actorRole }) {
    if (!confirmationId || typeof confirmationId !== 'string' || !confirmationId.trim()) {
      throw createConfirmationError(400, 'A valid confirmationId is required.', 'INVALID_CONFIRMATION_ID');
    }

    const cleanId = confirmationId.trim();
    const record = pendingMap.get(cleanId);

    if (!record) {
      throw createConfirmationError(
        404,
        'Pending confirmation was not found or already closed.',
        'CONFIRMATION_NOT_FOUND'
      );
    }

    if (record.userId !== String(actorUserId || '')) {
      auditCrmAction({
        actorId: actorUserId,
        role: actorRole,
        operation: record.operation,
        leadId: record.leadId,
        unicId: record.unicId,
        confirmationId: cleanId,
        result: 'REJECTED',
        reason: 'cancel_cross_user_forbidden',
      });
      throw createConfirmationError(
        403,
        'Access denied: Cannot cancel another user confirmation.',
        'CONFIRMATION_FORBIDDEN'
      );
    }

    if (record.consumed) {
      throw createConfirmationError(
        409,
        'This confirmation has already been used or cancelled.',
        'CONFIRMATION_REPLAYED'
      );
    }

    record.consumed = true;
    pendingMap.delete(cleanId);
    auditCrmAction({
      actorId: actorUserId,
      role: actorRole,
      operation: record.operation,
      leadId: record.leadId,
      unicId: record.unicId,
      confirmationId: cleanId,
      result: 'CANCELLED',
    });

    return {
      cancelled: true,
      operation: record.operation,
      leadId: record.leadId,
      unicId: record.unicId,
    };
  }

  function resetAll() {
    pendingMap.clear();
  }

  function _getRawForTest(confirmationId) {
    return pendingMap.get(confirmationId);
  }

  return {
    createPendingConfirmation,
    claimPendingConfirmation,
    cancelPendingConfirmation,
    resetAll,
    _getRawForTest,
  };
}

const defaultConfirmationStore = createConfirmationStore();

module.exports = {
  CONFIRMABLE_CRM_OPERATIONS,
  DEFAULT_CONFIRMATION_TTL_MS,
  auditCrmAction,
  createConfirmationStore,
  defaultConfirmationStore,
  createPendingConfirmation: defaultConfirmationStore.createPendingConfirmation,
  claimPendingConfirmation: defaultConfirmationStore.claimPendingConfirmation,
  cancelPendingConfirmation: defaultConfirmationStore.cancelPendingConfirmation,
  resetConfirmationStore: defaultConfirmationStore.resetAll,
  _getRawForTest: defaultConfirmationStore._getRawForTest,
};
