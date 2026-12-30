const activeStores = [];

/**
 * Creates a lightweight in-memory sliding-window rate limiter middleware.
 * Helps mitigate brute-force attempts on login, OTP, password reset, and salary gate endpoints.
 */
function createRateLimiter({
  windowMs = 15 * 60 * 1000,
  max = 10,
  message = 'Too many attempts. Please try again later.',
  keyGenerator = (req) => {
    const ip = req.ip || req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown';
    return String(ip).split(',')[0].trim();
  },
} = {}) {
  const hits = new Map();
  activeStores.push(hits);

  return function rateLimitMiddleware(req, res, next) {
    const now = Date.now();
    const key = String(keyGenerator(req) || 'unknown');
    let record = hits.get(key);

    if (!record || now >= record.resetAt) {
      record = { count: 0, resetAt: now + windowMs };
      hits.set(key, record);
    }

    record.count += 1;

    // Periodic cleanup of expired buckets to keep memory bounded
    if (hits.size > 5000) {
      for (const [k, v] of hits.entries()) {
        if (now >= v.resetAt) hits.delete(k);
      }
    }

    if (record.count > max) {
      const retryAfterSec = Math.max(1, Math.ceil((record.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({
        success: false,
        message,
      });
    }

    return next();
  };
}

/**
 * Resets all active rate limiter buckets (used in automated tests).
 */
function resetRateLimiters() {
  activeStores.forEach((store) => store.clear());
}

module.exports = {
  createRateLimiter,
  resetRateLimiters,
};
