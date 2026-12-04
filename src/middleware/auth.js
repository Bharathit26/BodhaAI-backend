const AppError = require('../utils/AppError');
const { AUTH_COOKIE_NAME, verifyAuthToken } = require('../utils/tokenUtils');
const store = require('../repositories/store');

/**
 * Authentication middleware reading the `sf_token` HTTP-only cookie.
 *
 * SECURITY:
 * - Reads JWT exclusively from the `httpOnly` cookie (`req.cookies.sf_token`) so XSS
 *   scripts cannot steal or forge credentials via `localStorage`.
 * - Fetches the latest user record from the database (without `passwordHash`), meaning
 *   deleted users, downgraded plans, or updated credit balances take effect immediately
 *   instead of relying on stale JWT claims.
 */
async function requireAuth(req, _res, next) {
  try {
    const token = req.cookies && req.cookies[AUTH_COOKIE_NAME];
    if (!token) {
      return next(AppError.unauthorized('Authentication required', 'UNAUTHENTICATED'));
    }

    let decoded;
    try {
      decoded = verifyAuthToken(token);
    } catch {
      return next(AppError.unauthorized('Invalid or expired session token', 'UNAUTHENTICATED'));
    }

    const userId = decoded && (decoded.sub || decoded.userId || decoded.id);
    if (!userId) {
      return next(AppError.unauthorized('Malformed session token', 'UNAUTHENTICATED'));
    }

    const user = await store.findUserById(userId);
    if (!user) {
      return next(AppError.unauthorized('Account not found or deactivated', 'UNAUTHENTICATED'));
    }

    req.user = user;
    return next();
  } catch (err) {
    return next(err);
  }
}

async function optionalAuth(req, _res, next) {
  try {
    const token = req.cookies && req.cookies[AUTH_COOKIE_NAME];
    if (!token) {
      req.user = null;
      return next();
    }

    const decoded = verifyAuthToken(token);
    const userId = decoded && (decoded.sub || decoded.userId || decoded.id);
    if (!userId) {
      req.user = null;
      return next();
    }

    const user = await store.findUserById(userId);
    req.user = user || null;
    return next();
  } catch {
    req.user = null;
    return next();
  }
}

module.exports = {
  requireAuth,
  optionalAuth,
};
