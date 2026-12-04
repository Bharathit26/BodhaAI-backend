const path = require('path');
const dotenv = require('dotenv');

// Load .env from backend root without overriding already-set process environment variables
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const NODE_ENV = process.env.NODE_ENV || 'development';
const IS_PRODUCTION = NODE_ENV === 'production';

// SECURITY: Never hardcode a production JWT secret.
// In production, fail fast if JWT_SECRET is missing or left as a placeholder.
// In local dev/test, provide a deterministic fallback so developers can boot without setup friction.
const rawJwtSecret = process.env.JWT_SECRET || '';
if (IS_PRODUCTION && (!rawJwtSecret || rawJwtSecret.includes('replace-with') || rawJwtSecret.length < 32)) {
  throw new Error('FATAL: JWT_SECRET must be set to a strong (>=32 chars) secret in production.');
}

const JWT_SECRET = rawJwtSecret || 'bodha-dev-only-jwt-secret-do-not-use-in-prod';

/**
 * Commercial Plan Catalog.
 * Security rule: Plan limits, pricing, and credit allowances live strictly on the server.
 * Never trust plan limits or credit balances sent by the frontend.
 */
const PLANS = Object.freeze({
  free: {
    id: 'free',
    name: 'Free',
    monthlyCredits: 50,
    maxFileSizeMB: 5,
    maxFileSizeBytes: 5 * 1024 * 1024,
    maxPages: 50,
    priceINR: 0,
    pricePaise: 0,
    features: [
      '50 monthly AI credits',
      'Up to 5 MB document uploads',
      'Up to 50 PDF pages per document',
      'Quiz generation & code review',
    ],
  },
  student_pro: {
    id: 'student_pro',
    name: 'Student Pro',
    monthlyCredits: 400,
    maxFileSizeMB: 15,
    maxFileSizeBytes: 15 * 1024 * 1024,
    maxPages: 100,
    priceINR: 149,
    pricePaise: 14900,
    features: [
      '400 monthly AI credits',
      'Up to 15 MB document uploads',
      'Up to 100 PDF pages per document',
      'Priority AI extraction & OCR',
    ],
  },
  premium: {
    id: 'premium',
    name: 'Premium',
    monthlyCredits: 1500,
    maxFileSizeMB: 15,
    maxFileSizeBytes: 15 * 1024 * 1024,
    maxPages: 100,
    priceINR: 349,
    pricePaise: 34900,
    features: [
      '1,500 monthly AI credits',
      'Up to 15 MB document uploads',
      'Up to 100 PDF pages per document',
      'Full study & engineering workflow capacity',
    ],
  },
});

/**
 * Authoritative credit cost table per billable action.
 */
const CREDIT_COSTS = Object.freeze({
  document_extract: 1,
  quiz_generate: 2,
  code_review: 2,
});

const FRONTEND_URL = process.env.FRONTEND_URL || process.env.CORS_ORIGIN || 'http://localhost:3000';
const ALLOWED_ORIGINS = FRONTEND_URL.split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

const env = Object.freeze({
  NODE_ENV,
  IS_PRODUCTION,
  IS_TEST: NODE_ENV === 'test',
  PORT: Number(process.env.PORT) || 5001,
  FRONTEND_URL,
  ALLOWED_ORIGINS,
  MONGODB_URI: process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/bodha_ai',
  JWT_SECRET,
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || '7d',
  GEMINI_API_KEY: (process.env.GEMINI_API_KEY || '').trim(),
  GEMINI_MODEL: (process.env.GEMINI_MODEL || 'gemini-2.0-flash').trim(),
  OPENAI_API_KEY: (process.env.OPENAI_API_KEY || '').trim(),
  OPENAI_MODEL: (process.env.OPENAI_MODEL || 'gpt-4o-mini').trim(),
  OPENAI_BASE_URL: (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').trim().replace(/\/+$/, ''),
  DEFAULT_AI_PROVIDER: (process.env.DEFAULT_AI_PROVIDER || 'gemini').trim().toLowerCase(),
  DEMO_MODE: (process.env.DEMO_MODE || 'auto').trim().toLowerCase(),
  LLM_TIMEOUT_MS: Number(process.env.LLM_TIMEOUT_MS) || 25000,
  R2_ENDPOINT: (process.env.R2_ENDPOINT || '').trim().replace(/\/+$/, ''),
  R2_REGION: (process.env.R2_REGION || 'auto').trim(),
  R2_BUCKET: (process.env.R2_BUCKET || '').trim(),
  R2_ACCESS_KEY_ID: (process.env.R2_ACCESS_KEY_ID || '').trim(),
  R2_SECRET_ACCESS_KEY: (process.env.R2_SECRET_ACCESS_KEY || '').trim(),
  STORAGE_LOCAL_DIR: path.resolve(__dirname, '../../storage/uploads'),
  REDIS_URL: (process.env.REDIS_URL || '').trim(),
  RAZORPAY_KEY_ID: (process.env.RAZORPAY_KEY_ID || '').trim(),
  RAZORPAY_KEY_SECRET: (process.env.RAZORPAY_KEY_SECRET || '').trim(),
  RAZORPAY_WEBHOOK_SECRET: (process.env.RAZORPAY_WEBHOOK_SECRET || '').trim(),
  BILLING_TEST_MODE: (process.env.BILLING_TEST_MODE || 'auto').trim().toLowerCase(),
  PLANS,
  CREDIT_COSTS,
});

module.exports = env;
