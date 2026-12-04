const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const env = require('../config/env');

const AUTH_COOKIE_NAME = 'sf_token';

/**
 * Parses duration strings like "7d", "24h", "30m" into milliseconds for cookie maxAge.
 */
function parseDurationToMs(durationStr) {
  if (typeof durationStr === 'number') return durationStr * 1000;
  const match = String(durationStr || '7d').trim().match(/^(\d+)([smhd])$/i);
  if (!match) return 7 * 24 * 60 * 60 * 1000;
  const value = Number(match[1]);
  const unit = match[2].toLowerCase();
  const multipliers = {
    s: 1000,
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000,
  };
  return value * (multipliers[unit] || multipliers.d);
}

function signAuthToken(payload) {
  return jwt.sign(payload, env.JWT_SECRET, {
    expiresIn: env.JWT_EXPIRES_IN,
    issuer: 'bodha-ai',
  });
}

function verifyAuthToken(token) {
  return jwt.verify(token, env.JWT_SECRET, {
    issuer: 'bodha-ai',
  });
}

/**
 * Generates a high-entropy random token (for email verification / password reset).
 * Only the SHA-256 hash is persisted in the database so a DB dump cannot be used
 * to reset accounts or forge verifications.
 */
function generateRandomToken(byteLength = 32) {
  return crypto.randomBytes(byteLength).toString('hex');
}

function hashToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}

/**
 * Sets the `sf_token` authentication cookie.
 *
 * SECURITY:
 * - httpOnly: true -> prevents client-side JavaScript (and XSS payloads) from reading the JWT.
 * - sameSite: 'lax' -> mitigates CSRF on cross-origin POST requests while allowing top-level navigation.
 * - secure: true in production -> ensures the cookie is only transmitted over HTTPS.
 */
function setAuthCookie(res, token) {
  res.cookie(AUTH_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.IS_PRODUCTION,
    path: '/',
    maxAge: parseDurationToMs(env.JWT_EXPIRES_IN),
  });
}

function clearAuthCookie(res) {
  res.clearCookie(AUTH_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.IS_PRODUCTION,
    path: '/',
  });
}

module.exports = {
  AUTH_COOKIE_NAME,
  signAuthToken,
  verifyAuthToken,
  generateRandomToken,
  hashToken,
  setAuthCookie,
  clearAuthCookie,
};
