const crypto = require('crypto');

const CONFIRMABLE_CRM_OPERATIONS = Object.freeze({
  CREATE: 'CRM_CREATE_LEAD',
  UPDATE: 'CRM_UPDATE_LEAD',
  DELETE: 'CRM_DELETE_LEAD',
});

const CONFIRMABLE_OPERATIONS = Object.freeze({
  ...CONFIRMABLE_CRM_OPERATIONS,
  EMP_CREATE: 'EMP_CREATE',
  EMP_UPDATE: 'EMP_UPDATE',
  EMP_UPDATE_SALARY: 'EMP_UPDATE_SALARY',
  EMP_ADD_ADVANCE: 'EMP_ADD_ADVANCE',
  EMP_MARK_ATTENDANCE: 'EMP_MARK_ATTENDANCE',
  EMP_CLOCK_IN: 'EMP_CLOCK_IN',
  EMP_CLOCK_OUT: 'EMP_CLOCK_OUT',
  EMP_DELETE: 'EMP_DELETE',
  CLIENT_CREATE: 'CLIENT_CREATE',
  CLIENT_UPDATE: 'CLIENT_UPDATE',
  CLIENT_RECORD_PAYMENT: 'CLIENT_RECORD_PAYMENT',
  CLIENT_UPDATE_TASK: 'CLIENT_UPDATE_TASK',
  TX_CREATE: 'TX_CREATE',
  TX_DELETE: 'TX_DELETE',
});

const ALL_CONFIRMABLE_OPS = new Set(Object.values(CONFIRMABLE_OPERATIONS));
const DEFAULT_CONFIRMATION_TTL_MS = 5 * 60 * 1000; // 5 minutes

function createConfirmationError(statusCode, message, code = 'CONFIRMATION_ERROR') {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.publicMessage = message;
  err.code = code;
  return err;
}

function hasRequiredActorPermission(actor, requiredPermissions = []) {
  if (!Array.isArray(requiredPermissions) || requiredPermissions.length === 0) {
    return true;
  }
  if (!actor || actor.role !== 'admin') return false;
  if (actor.adminRole === 'superadmin') return true;
  const perms = Array.isArray(actor.permissions) ? actor.permissions : [];
  if (perms.includes('all')) return true;
  return requiredPermissions.some((p) => perms.includes(p));
}

/**
 * Safe structured audit logger for AI write operations across all modules.
 * Never logs passwords, JWTs, confirmation secrets, or unnecessary personal contact info.
 */
function auditCrmAction({
  actorId,
  role,
  operation,
  leadId,
  unicId,
  targetId,
  confirmationId,
  result,
  reason,
}) {
  const shortConf = confirmationId ? String(confirmationId).slice(0, 8) : 'none';
  const resolvedTarget = targetId || leadId || 'n/a';
  console.info(
    `[CRM-AI-AUDIT] ts=${new Date().toISOString()} actorId=${String(actorId || 'unknown')} role=${String(role || 'unknown')} op=${String(operation || 'unknown')} targetId=${String(resolvedTarget)} unicId=${String(unicId || 'n/a')} conf=${shortConf} result=${String(result)}${reason ? ` reason="${String(reason).replace(/"/g, "'")}"` : ''}`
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
    requiredPermissions = [],
    targetId = null,
    expectedUpdatedAt = null,
    leadId = null,
    unicId = null,
    validatedPayload = {},
    preview = {},
    ttlMs = defaultTtlMs,
  }) {
    if (!userId) {
      throw createConfirmationError(401, 'Authenticated user is required to create confirmation.', 'AUTH_REQUIRED');
    }
    if (!ALL_CONFIRMABLE_OPS.has(operation)) {
      throw createConfirmationError(400, `Unsupported confirmation operation "${String(operation)}".`, 'INVALID_OPERATION');
    }

    cleanupExpired();

    const confirmationId = crypto.randomBytes(24).toString('hex');
    const now = Date.now();
    const effectiveTtl = Math.max(1000, Number(ttlMs) || defaultTtlMs);
    const expiresAt = now + effectiveTtl;

    // Deep clone validatedPayload so external mutations cannot alter stored server intent
    const snapshot = JSON.parse(JSON.stringify(validatedPayload || {}));
    const resolvedTargetId = targetId || leadId || null;

    pendingMap.set(confirmationId, {
      confirmationId,
      userId: String(userId),
      operation,
      requiredPermissions: Array.isArray(requiredPermissions) ? [...requiredPermissions] : [],
      targetId: resolvedTargetId ? String(resolvedTargetId) : null,
      expectedUpdatedAt: expectedUpdatedAt ? String(expectedUpdatedAt) : null,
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
   * Rejects missing, other-user, permission-revoked, replayed, and expired confirmations cleanly.
   */
  function claimPendingConfirmation({ confirmationId, actorUserId, actorRole, actor = null }) {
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
        targetId: record.targetId,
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

    // Revalidate DB-backed permissions at execution time if actor context is provided
    if (actor && record.requiredPermissions.length > 0 && !hasRequiredActorPermission(actor, record.requiredPermissions)) {
      auditCrmAction({
        actorId: actorUserId,
        role: actorRole,
        operation: record.operation,
        targetId: record.targetId,
        leadId: record.leadId,
        unicId: record.unicId,
        confirmationId: cleanId,
        result: 'REJECTED',
        reason: 'permission_revoked',
      });
      throw createConfirmationError(
        403,
        'Access denied: Your permission for this operation is no longer active.',
        'CONFIRMATION_PERMISSION_REVOKED'
      );
    }

    if (record.consumed) {
      auditCrmAction({
        actorId: actorUserId,
        role: actorRole,
        operation: record.operation,
        targetId: record.targetId,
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
        targetId: record.targetId,
        leadId: record.leadId,
        unicId: record.unicId,
        confirmationId: cleanId,
        result: 'REJECTED',
        reason: 'expired',
      });
      throw createConfirmationError(
        410,
        'Confirmation has expired. Please request the operation again.',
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
        targetId: record.targetId,
        leadId: record.leadId,
        unicId: record.unicId,
        confirmationId: cleanId,
        result: 'REJECTED',
        reason: 'cross_user_cancel_forbidden',
      });
      throw createConfirmationError(
        403,
        'Access denied: This pending confirmation belongs to another administrator.',
        'CONFIRMATION_FORBIDDEN'
      );
    }

    if (record.consumed) {
      throw createConfirmationError(
        409,
        'This pending confirmation has already been completed or cancelled.',
        'CONFIRMATION_ALREADY_CLOSED'
      );
    }

    record.consumed = true;
    pendingMap.delete(cleanId);
    auditCrmAction({
      actorId: actorUserId,
      role: actorRole,
      operation: record.operation,
      targetId: record.targetId,
      leadId: record.leadId,
      unicId: record.unicId,
      confirmationId: cleanId,
      result: 'CANCELLED',
    });

    return {
      cancelled: true,
      operation: record.operation,
    };
  }

  return {
    createPendingConfirmation,
    claimPendingConfirmation,
    cancelPendingConfirmation,
    resetAll: () => pendingMap.clear(),
    _getRawForTest: (id) => pendingMap.get(id),
    _size: () => pendingMap.size,
  };
}

const defaultStore = createConfirmationStore();

module.exports = {
  CONFIRMABLE_CRM_OPERATIONS,
  CONFIRMABLE_OPERATIONS,
  DEFAULT_CONFIRMATION_TTL_MS,
  createConfirmationError,
  auditCrmAction,
  auditOperationAction: auditCrmAction,
  createConfirmationStore,
  createPendingConfirmation: defaultStore.createPendingConfirmation,
  claimPendingConfirmation: defaultStore.claimPendingConfirmation,
  cancelPendingConfirmation: defaultStore.cancelPendingConfirmation,
  resetConfirmationStore: defaultStore.resetAll,
  _getRawForTest: defaultStore._getRawForTest,
};
