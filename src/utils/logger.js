/**
 * Structured JSON logger with recursive secret redaction.
 *
 * SECURITY: Logs often ship to third-party aggregators or local files.
 * Redacting keys matching password, token, secret, cookie, signature, or apiKey
 * ensures credentials and JWTs never accidentally end up in stdout/log storage.
 */

const SENSITIVE_KEY_PATTERN = /(password|pass|token|secret|apikey|api_key|authorization|cookie|signature|sf_token|x-goog-api-key|x-razorpay-signature|privatekey|private_key)/i;
const BEARER_OR_JWT_PATTERN = /(Bearer\s+[A-Za-z0-9\-._~+/]+=*|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)/g;

function redactString(value) {
  return value.replace(BEARER_OR_JWT_PATTERN, '[REDACTED]');
}

function sanitizeValue(value, depth = 0) {
  if (depth > 6) return '[MAX_DEPTH]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return redactString(value);
  if (typeof value !== 'object') return value;
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactString(value.message || ''),
      code: value.code,
    };
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item, depth + 1));
  }

  const out = {};
  for (const [key, val] of Object.entries(value)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      out[key] = '[REDACTED]';
    } else {
      out[key] = sanitizeValue(val, depth + 1);
    }
  }
  return out;
}

function writeLog(level, message, meta = {}) {
  // Keep test runner output clean unless explicitly debugging
  if (process.env.NODE_ENV === 'test' && process.env.LOG_IN_TEST !== 'true') {
    return;
  }

  const entry = {
    timestamp: new Date().toISOString(),
    level,
    message: typeof message === 'string' ? redactString(message) : String(message),
    ...sanitizeValue(meta),
  };

  const line = JSON.stringify(entry);
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
}

module.exports = {
  info: (message, meta) => writeLog('info', message, meta),
  warn: (message, meta) => writeLog('warn', message, meta),
  error: (message, meta) => writeLog('error', message, meta),
  debug: (message, meta) => writeLog('debug', message, meta),
  sanitizeValue,
};
