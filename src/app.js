const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');

const env = require('./config/env');
const logger = require('./utils/logger');
const { apiLimiter } = require('./middleware/rateLimiter');
const { notFoundHandler, errorHandler } = require('./middleware/errorHandler');

const billingController = require('./controllers/billingController');
const healthRoutes = require('./routes/healthRoutes');
const authRoutes = require('./routes/authRoutes');
const documentRoutes = require('./routes/documentRoutes');
const studyRoutes = require('./routes/studyRoutes');
const codeRoutes = require('./routes/codeRoutes');
const historyRoutes = require('./routes/historyRoutes');
const billingRoutes = require('./routes/billingRoutes');

const app = express();

// Trust first reverse-proxy hop for accurate rate-limiting IP & secure cookie flags
app.set('trust proxy', 1);

// Security HTTP headers (CSP, X-Frame-Options, X-Content-Type-Options, etc.)
app.use(helmet());

// CORS configured with credentials: true so the browser sends/receives the `sf_token` HTTP-only cookie
app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || env.ALLOWED_ORIGINS.includes(origin)) {
        return callback(null, true);
      }
      return callback(null, false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
  })
);

/**
 * CRITICAL MIDDLEWARE ORDERING FOR WEBHOOKS:
 * Razorpay signs webhook payloads using HMAC-SHA256 over the exact raw request bytes.
 * If `express.json()` runs first, `JSON.parse` + `JSON.stringify` alters whitespace/key
 * order and invalidates the HMAC signature. Mounting `express.raw()` here guarantees
 * `req.body` is the untouched `Buffer` for `/api/billing/webhook`.
 */
app.post(
  '/api/billing/webhook',
  express.raw({ type: 'application/json', limit: '1mb' }),
  billingController.webhook
);

// Standard body & cookie parsers for all other endpoints
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));
app.use(cookieParser());

// Redacted structured request logger
app.use((req, res, next) => {
  const started = Date.now();
  res.on('finish', () => {
    logger.info('HTTP request', {
      method: req.method,
      path: req.originalUrl,
      statusCode: res.statusCode,
      durationMs: Date.now() - started,
    });
  });
  next();
});

// General API rate limiter
app.use('/api', apiLimiter);

// API Routes
app.use('/api/health', healthRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/documents', documentRoutes);
app.use('/api/study', studyRoutes);
app.use('/api/code', codeRoutes);
app.use('/api/history', historyRoutes);
app.use('/api/billing', billingRoutes);

// 404 & centralized error handler
app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
