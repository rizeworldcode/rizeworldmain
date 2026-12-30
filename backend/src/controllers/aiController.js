const { defaultAiEngine } = require('../services/ai/engine/aiEngine');
const {
  hasToolPermission,
} = require('../services/ai/aiToolRegistry');
const companyLeadService = require('../services/companyLeadService');
const {
  CONFIRMABLE_CRM_OPERATIONS,
  auditCrmAction,
  claimPendingConfirmation,
  cancelPendingConfirmation,
} = require('../services/ai/aiConfirmationService');
const { executeConfirmedOperation } = require('../services/ai/operations/operationExecutor');

const MAX_MESSAGE_LENGTH = 2000;
const MAX_RAW_HISTORY_ITEMS = 20;
const ALLOWED_BODY_KEYS = new Set(['message', 'history']);

function createAiChatHandler({ provider, engine = defaultAiEngine } = {}) {
  return async function chat(req, res) {
    try {
      const body = req.body;
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return res.status(400).json({
          success: false,
          message: 'Request body must be a valid JSON object.',
        });
      }

      for (const key of Object.keys(body)) {
        if (!ALLOWED_BODY_KEYS.has(key)) {
          return res.status(400).json({
            success: false,
            message: `Unsupported request field "${key}". Only "message" and optional "history" are allowed.`,
          });
        }
      }

      if (typeof body.message !== 'string') {
        return res.status(400).json({
          success: false,
          message: 'Message must be a non-empty text string.',
        });
      }

      const trimmedMessage = body.message.trim();
      if (!trimmedMessage) {
        return res.status(400).json({
          success: false,
          message: 'Message cannot be empty.',
        });
      }

      if (trimmedMessage.length > MAX_MESSAGE_LENGTH) {
        return res.status(400).json({
          success: false,
          message: `Message is too long. Maximum allowed length is ${MAX_MESSAGE_LENGTH} characters.`,
        });
      }

      let history = [];
      if (body.history !== undefined) {
        if (!Array.isArray(body.history)) {
          return res.status(400).json({
            success: false,
            message: 'Conversation history must be an array.',
          });
        }
        if (body.history.length > MAX_RAW_HISTORY_ITEMS) {
          return res.status(400).json({
            success: false,
            message: `Conversation history cannot exceed ${MAX_RAW_HISTORY_ITEMS} messages.`,
          });
        }
        history = body.history;
      }

      // Build trusted server-side actor context solely from verified auth middleware
      const actor = {
        userId: req.user?._id,
        role: req.role,
        adminRole: req.adminRole,
        permissions: Array.isArray(req.permissions) ? req.permissions : [],
      };

      const responseData = await engine.processAdminRequest({
        message: trimmedMessage,
        history,
        actor,
        providerOverride: provider,
      });

      return res.status(200).json({
        success: true,
        data: responseData,
      });
    } catch (error) {
      const statusCode =
        error?.statusCode && [400, 401, 403, 429, 502, 503, 504].includes(error.statusCode)
          ? error.statusCode
          : 500;
      const safeMessage =
        statusCode === 500
          ? 'Unable to process AI request right now. Please try again later.'
          : error.message;

      return res.status(statusCode).json({
        success: false,
        message: safeMessage,
      });
    }
  };
}

function createConfirmCrmHandler() {
  return async function confirmCrm(req, res) {
    const actor = {
      userId: req.user?._id,
      name: req.user?.name || 'Admin',
      role: req.role,
      adminRole: req.adminRole,
      permissions: Array.isArray(req.permissions) ? req.permissions : [],
    };

    try {
      if (!hasToolPermission(actor, ['companyLeads'])) {
        auditCrmAction({
          actorId: actor.userId,
          role: actor.adminRole || actor.role,
          operation: 'CRM_CONFIRM',
          result: 'REJECTED',
          reason: 'missing_companyLeads_permission',
        });
        return res.status(403).json({
          success: false,
          message: 'Access denied: Missing companyLeads permission.',
        });
      }

      const body = req.body;
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return res.status(400).json({ success: false, message: 'Request body must be a JSON object.' });
      }

      // Strictly forbid client-supplied payloads/overrides on confirmation
      for (const key of Object.keys(body)) {
        if (key !== 'confirmationId') {
          return res.status(400).json({
            success: false,
            message: `Unsupported field "${key}". Only confirmationId is accepted.`,
          });
        }
      }

      const record = claimPendingConfirmation({
        confirmationId: body.confirmationId,
        actorUserId: actor.userId,
        actorRole: actor.adminRole || actor.role,
      });

      if (record.operation === CONFIRMABLE_CRM_OPERATIONS.CREATE) {
        const revalidated = await companyLeadService.validateAiLeadCreateInput(record.validatedPayload);
        if (!revalidated.valid) {
          throw companyLeadService.createServiceError?.(400, 'Stored lead creation data is incomplete.') || new Error('Invalid stored payload');
        }
        const createdLead = await companyLeadService.createLeadRecord(revalidated.payload, actor);
        auditCrmAction({
          actorId: actor.userId,
          role: actor.adminRole || actor.role,
          operation: record.operation,
          leadId: createdLead._id,
          unicId: createdLead.unicId,
          confirmationId: record.confirmationId,
          result: 'SUCCESS',
        });
        return res.status(201).json({
          success: true,
          data: {
            operation: record.operation,
            message: `Lead created successfully (${createdLead.unicId}).`,
            lead: companyLeadService.formatLeadSummary(createdLead),
          },
        });
      }

      if (record.operation === CONFIRMABLE_CRM_OPERATIONS.UPDATE) {
        const cleanedUpdates = await companyLeadService.validateAiLeadUpdateInput(record.validatedPayload?.updates);
        const updatedLead = await companyLeadService.updateLeadRecord(record.leadId, cleanedUpdates, actor);
        auditCrmAction({
          actorId: actor.userId,
          role: actor.adminRole || actor.role,
          operation: record.operation,
          leadId: updatedLead._id,
          unicId: updatedLead.unicId,
          confirmationId: record.confirmationId,
          result: 'SUCCESS',
        });
        return res.status(200).json({
          success: true,
          data: {
            operation: record.operation,
            message: `Lead updated successfully (${updatedLead.unicId}).`,
            lead: companyLeadService.formatLeadSummary(updatedLead),
          },
        });
      }

      if (record.operation === CONFIRMABLE_CRM_OPERATIONS.DELETE) {
        const deleted = await companyLeadService.deleteLeadRecord(record.leadId);
        auditCrmAction({
          actorId: actor.userId,
          role: actor.adminRole || actor.role,
          operation: record.operation,
          leadId: deleted._id,
          unicId: deleted.unicId,
          confirmationId: record.confirmationId,
          result: 'SUCCESS',
        });
        return res.status(200).json({
          success: true,
          data: {
            operation: record.operation,
            message: `Lead deleted successfully (${deleted.unicId}).`,
            lead: { id: String(deleted._id), unicId: deleted.unicId, name: deleted.name },
          },
        });
      }

      return res.status(400).json({ success: false, message: 'Unsupported pending operation.' });
    } catch (error) {
      auditCrmAction({
        actorId: actor.userId,
        role: actor.adminRole || actor.role,
        operation: 'CRM_CONFIRM',
        result: 'FAILED',
        reason: error?.code || error?.message,
      });
      const statusCode =
        error?.statusCode && [400, 401, 403, 404, 409, 410, 429].includes(error.statusCode)
          ? error.statusCode
          : 500;
      return res.status(statusCode).json({
        success: false,
        message: statusCode === 500 ? 'Unable to complete CRM confirmation.' : error.message,
      });
    }
  };
}

function createCancelCrmHandler() {
  return async function cancelCrm(req, res) {
    const actor = {
      userId: req.user?._id,
      role: req.role,
      adminRole: req.adminRole,
      permissions: Array.isArray(req.permissions) ? req.permissions : [],
    };

    try {
      if (!hasToolPermission(actor, ['companyLeads'])) {
        return res.status(403).json({
          success: false,
          message: 'Access denied: Missing companyLeads permission.',
        });
      }

      const body = req.body;
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return res.status(400).json({ success: false, message: 'Request body must be a JSON object.' });
      }

      for (const key of Object.keys(body)) {
        if (key !== 'confirmationId') {
          return res.status(400).json({
            success: false,
            message: `Unsupported field "${key}". Only confirmationId is accepted.`,
          });
        }
      }

      const result = cancelPendingConfirmation({
        confirmationId: body.confirmationId,
        actorUserId: actor.userId,
        actorRole: actor.adminRole || actor.role,
      });

      return res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error) {
      const statusCode =
        error?.statusCode && [400, 401, 403, 404, 409, 410].includes(error.statusCode)
          ? error.statusCode
          : 500;
      return res.status(statusCode).json({
        success: false,
        message: statusCode === 500 ? 'Unable to cancel pending operation.' : error.message,
      });
    }
  };
}

function createConfirmOperationHandler() {
  return async function confirmOperation(req, res) {
    const actor = {
      userId: req.user?._id,
      name: req.user?.name || 'Admin',
      role: req.role,
      adminRole: req.adminRole,
      permissions: Array.isArray(req.permissions) ? req.permissions : [],
    };

    try {
      if (actor.role !== 'admin') {
        return res.status(403).json({
          success: false,
          message: 'Access denied: Admin privileges required.',
        });
      }

      const body = req.body;
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return res.status(400).json({ success: false, message: 'Request body must be a JSON object.' });
      }

      for (const key of Object.keys(body)) {
        if (key !== 'confirmationId') {
          return res.status(400).json({
            success: false,
            message: `Unsupported field "${key}". Only confirmationId is accepted.`,
          });
        }
      }

      const record = claimPendingConfirmation({
        confirmationId: body.confirmationId,
        actorUserId: actor.userId,
        actorRole: actor.adminRole || actor.role,
        actor,
      });

      const result = await executeConfirmedOperation(record, actor);
      return res.status(result.statusCode || 200).json({
        success: true,
        data: result.data,
      });
    } catch (error) {
      auditCrmAction({
        actorId: actor.userId,
        role: actor.adminRole || actor.role,
        operation: 'OPS_CONFIRM',
        result: 'FAILED',
        reason: error?.code || error?.message,
      });
      const statusCode =
        error?.statusCode && [400, 401, 403, 404, 409, 410, 429].includes(error.statusCode)
          ? error.statusCode
          : 500;
      return res.status(statusCode).json({
        success: false,
        message: statusCode === 500 ? 'Unable to complete confirmed operation.' : error.message,
      });
    }
  };
}

function createCancelOperationHandler() {
  return async function cancelOperation(req, res) {
    const actor = {
      userId: req.user?._id,
      role: req.role,
      adminRole: req.adminRole,
      permissions: Array.isArray(req.permissions) ? req.permissions : [],
    };

    try {
      if (actor.role !== 'admin') {
        return res.status(403).json({
          success: false,
          message: 'Access denied: Admin privileges required.',
        });
      }

      const body = req.body;
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return res.status(400).json({ success: false, message: 'Request body must be a JSON object.' });
      }

      for (const key of Object.keys(body)) {
        if (key !== 'confirmationId') {
          return res.status(400).json({
            success: false,
            message: `Unsupported field "${key}". Only confirmationId is accepted.`,
          });
        }
      }

      const result = cancelPendingConfirmation({
        confirmationId: body.confirmationId,
        actorUserId: actor.userId,
        actorRole: actor.adminRole || actor.role,
      });

      return res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error) {
      const statusCode =
        error?.statusCode && [400, 401, 403, 404, 409, 410].includes(error.statusCode)
          ? error.statusCode
          : 500;
      return res.status(statusCode).json({
        success: false,
        message: statusCode === 500 ? 'Unable to cancel pending operation.' : error.message,
      });
    }
  };
}

module.exports = {
  MAX_MESSAGE_LENGTH,
  MAX_RAW_HISTORY_ITEMS,
  createAiChatHandler,
  createConfirmCrmHandler,
  createCancelCrmHandler,
  createConfirmOperationHandler,
  createCancelOperationHandler,
  chat: createAiChatHandler(),
  confirmCrm: createConfirmCrmHandler(),
  cancelCrm: createCancelCrmHandler(),
  confirmOperation: createConfirmOperationHandler(),
  cancelOperation: createCancelOperationHandler(),
};
