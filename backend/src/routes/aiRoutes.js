const express = require('express');
const { protect, requireAdmin, requirePermission } = require('../middleware/authMiddleware');
const { createRateLimiter } = require('../middleware/rateLimiter');
const aiController = require('../controllers/aiController');

function createAiRouter({
  controller = aiController,
  rateLimitMax = 20,
  rateLimitWriteMax = 15,
  rateLimitWindowMs = 60 * 1000,
} = {}) {
  const router = express.Router();

  const buildUserKey = (prefix) => (req) => {
    if (req.user && req.user._id) return `${prefix}:user:${String(req.user._id)}`;
    const ip = req.ip || req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown';
    return `${prefix}:ip:${String(ip).split(',')[0].trim()}`;
  };

  const aiChatLimiter = createRateLimiter({
    windowMs: rateLimitWindowMs,
    max: rateLimitMax,
    message: 'Too many AI requests. Please wait a minute before trying again.',
    keyGenerator: buildUserKey('ai-chat'),
  });

  const aiWriteLimiter = createRateLimiter({
    windowMs: rateLimitWindowMs,
    max: rateLimitWriteMax,
    message: 'Too many AI CRM write attempts. Please wait a minute before trying again.',
    keyGenerator: buildUserKey('ai-write'),
  });

  router.use(protect, requireAdmin, requirePermission(['ai', 'dashboard', 'wallet', 'clients', 'companyLeads']));

  const chatHandler = controller.chat || aiController.chat;
  const confirmHandler = controller.confirmCrm || aiController.confirmCrm;
  const cancelHandler = controller.cancelCrm || aiController.cancelCrm;

  router.post('/chat', aiChatLimiter, chatHandler);
  router.post('/crm/confirm', requirePermission('companyLeads'), aiWriteLimiter, confirmHandler);
  router.post('/crm/cancel', requirePermission('companyLeads'), aiWriteLimiter, cancelHandler);

  return router;
}

module.exports = createAiRouter();
module.exports.createAiRouter = createAiRouter;
