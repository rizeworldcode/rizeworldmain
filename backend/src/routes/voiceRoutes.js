const express = require('express');
const multer = require('multer');
const { protect, requireAdmin, requirePermission } = require('../middleware/authMiddleware');
const { createRateLimiter } = require('../middleware/rateLimiter');
const { MAX_VOICE_AUDIO_BYTES } = require('../services/ai/voice/audioValidation');
const voiceController = require('../controllers/voiceController');

function createVoiceRouter({
  controller = voiceController,
  rateLimitMax = 12,
  rateLimitWindowMs = 60 * 1000,
} = {}) {
  const router = express.Router();

  const buildUserKey = (prefix) => (req) => {
    if (req.user && req.user._id) return `${prefix}:user:${String(req.user._id)}`;
    const ip = req.ip || req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown';
    return `${prefix}:ip:${String(ip).split(',')[0].trim()}`;
  };

  const voiceRateLimiter = createRateLimiter({
    windowMs: rateLimitWindowMs,
    max: rateLimitMax,
    message: 'Too many voice requests. Please wait a minute before trying again.',
    keyGenerator: buildUserKey('voice-interact'),
  });

  // Strictly memory-only audio upload (never writes to disk)
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: MAX_VOICE_AUDIO_BYTES,
      files: 1,
      fields: 4,
    },
  });

  const handleAudioUpload = (req, res, next) => {
    upload.single('audio')(req, res, (err) => {
      if (!err) return next();
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return res.status(413).json({
            success: false,
            message: 'Audio recording exceeds the 10 MB maximum size limit.',
          });
        }
        return res.status(400).json({
          success: false,
          message: 'Invalid audio upload payload.',
        });
      }
      return res.status(400).json({
        success: false,
        message: 'Unable to parse audio upload.',
      });
    });
  };

  router.use(
    protect,
    requireAdmin,
    requirePermission(['ai', 'dashboard', 'wallet', 'clients', 'companyLeads', 'staffDetail', 'salarySheet', 'hrHearings', 'todayWork'])
  );

  const interactHandler = controller.interact || voiceController.interact;
  const synthesizeHandler = controller.synthesize || voiceController.synthesize;
  const ttsStatusHandler = controller.ttsStatus || voiceController.ttsStatus;
  router.post('/interact', voiceRateLimiter, handleAudioUpload, interactHandler);
  router.post('/synthesize', voiceRateLimiter, synthesizeHandler);
  router.get('/tts-status', ttsStatusHandler);

  return router;
}

module.exports = createVoiceRouter();
module.exports.createVoiceRouter = createVoiceRouter;
