const rateLimit = require('express-rate-limit');
const env = require('../config/env');

function buildLimiter({ windowMs, max, code, message }) {
  return rateLimit({
    windowMs,
    // Relax limits during automated test runs unless explicitly testing rate limits
    max: env.IS_TEST && process.env.ENABLE_RATE_LIMIT_IN_TEST !== 'true' ? 10000 : max,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, res) => {
      res.status(429).json({
        success: false,
        error: {
          code,
          message,
          details: null,
        },
      });
    },
  });
}

const apiLimiter = buildLimiter({
  windowMs: 60 * 1000,
  max: 120,
  code: 'RATE_LIMITED',
  message: 'Too many API requests, please slow down.',
});

const authLimiter = buildLimiter({
  windowMs: 15 * 60 * 1000,
  max: 25,
  code: 'AUTH_RATE_LIMITED',
  message: 'Too many authentication attempts. Please try again in 15 minutes.',
});

const aiLimiter = buildLimiter({
  windowMs: 60 * 1000,
  max: 20,
  code: 'AI_RATE_LIMITED',
  message: 'AI processing rate limit exceeded. Please wait a minute before retrying.',
});

module.exports = {
  apiLimiter,
  authLimiter,
  aiLimiter,
};
