const bcrypt = require('bcryptjs');
const env = require('../config/env');
const AppError = require('../utils/AppError');
const logger = require('../utils/logger');
const store = require('../repositories/store');
const { getAIReadiness } = require('../services/ai/providerResolver');
const { sendSuccess } = require('../utils/responseFormatter');
const {
  signAuthToken,
  generateRandomToken,
  hashToken,
  setAuthCookie,
  clearAuthCookie,
} = require('../utils/tokenUtils');

const BCRYPT_ROUNDS = env.IS_TEST ? 6 : 10;

async function register(req, res, next) {
  try {
    const { name, email, password, role = 'student' } = req.body;
    const existing = await store.findUserByEmail(email);
    if (existing) {
      throw AppError.conflict('An account with this email already exists', 'EMAIL_ALREADY_EXISTS');
    }

    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    const rawVerifyToken = generateRandomToken(24);
    const initialCredits = env.PLANS.free.monthlyCredits;

    const user = await store.createUser({
      name,
      email,
      passwordHash,
      // SECURITY: Never allow self-registration as 'admin'
      role: role === 'developer' ? 'developer' : 'student',
      plan: 'free',
      credits: initialCredits,
      emailVerified: false,
      emailVerificationTokenHash: hashToken(rawVerifyToken),
      emailVerificationExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      lastLoginAt: new Date(),
    });

    await store.upsertSubscriptionForUser(user.id, {
      plan: 'free',
      status: 'active',
      provider: 'internal',
      currentPeriodStart: new Date(),
    });

    await store.createTransaction({
      userId: user.id,
      type: 'signup_bonus',
      action: 'free_plan_signup',
      amount: initialCredits,
      delta: initialCredits,
      balanceAfter: initialCredits,
      referenceType: 'User',
      referenceId: user.id,
      idempotencyKey: `signup:${user.id}`,
      metadata: { plan: 'free' },
    });

    const jwt = signAuthToken({ sub: user.id, role: user.role });
    setAuthCookie(res, jwt);

    return sendSuccess(res, { user }, 201);
  } catch (err) {
    return next(err);
  }
}

async function login(req, res, next) {
  try {
    const { email, password } = req.body;
    const userWithSecrets = await store.findUserByEmail(email, { includeSecrets: true });
    if (!userWithSecrets) {
      throw AppError.unauthorized('Invalid email or password', 'INVALID_CREDENTIALS');
    }

    const valid = await bcrypt.compare(password, userWithSecrets.passwordHash);
    if (!valid) {
      throw AppError.unauthorized('Invalid email or password', 'INVALID_CREDENTIALS');
    }

    const updatedUser = await store.updateUserById(userWithSecrets.id, {
      lastLoginAt: new Date(),
    });

    const jwt = signAuthToken({ sub: updatedUser.id, role: updatedUser.role });
    setAuthCookie(res, jwt);

    return sendSuccess(res, { user: updatedUser });
  } catch (err) {
    return next(err);
  }
}

async function logout(_req, res) {
  clearAuthCookie(res);
  return sendSuccess(res, { loggedOut: true });
}

function buildAvailableProviders() {
  const readiness = getAIReadiness();
  const availableProviders = [];
  if (readiness.providers.gemini.configured) availableProviders.push('gemini');
  if (readiness.providers.openai.configured) availableProviders.push('openai');
  if (readiness.providers.demo.enabled) availableProviders.push('demo');
  return availableProviders;
}

async function getSession(req, res) {
  return sendSuccess(res, {
    authenticated: Boolean(req.user),
    user: req.user || null,
    availableProviders: buildAvailableProviders(),
  });
}

async function getMe(req, res) {
  return sendSuccess(res, {
    user: req.user,
    availableProviders: buildAvailableProviders(),
  });
}

async function updateMe(req, res, next) {
  try {
    const allowedUpdates = {};
    if (req.body.name !== undefined) allowedUpdates.name = req.body.name;
    if (req.body.role !== undefined) allowedUpdates.role = req.body.role;
    if (req.body.preferredProvider !== undefined) {
      allowedUpdates.preferredProvider = req.body.preferredProvider;
    }

    const updated = await store.updateUserById(req.user.id, allowedUpdates);
    return sendSuccess(res, { user: updated });
  } catch (err) {
    return next(err);
  }
}

async function deleteMe(req, res, next) {
  try {
    await store.updateUserById(req.user.id, {
      deletedAt: new Date(),
      emailVerificationTokenHash: null,
      passwordResetTokenHash: null,
    });
    clearAuthCookie(res);
    return sendSuccess(res, { deleted: true });
  } catch (err) {
    return next(err);
  }
}

async function forgotPassword(req, res, next) {
  try {
    const { email } = req.body;
    const user = await store.findUserByEmail(email);

    if (user) {
      const rawToken = generateRandomToken(24);
      await store.updateUserById(user.id, {
        passwordResetTokenHash: hashToken(rawToken),
        passwordResetExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
      });
      logger.info('Password reset token generated', { userId: user.id });
    }

    // Never reveal whether an email address is registered
    return sendSuccess(res, {
      message: 'If an account with that email exists, password reset instructions have been sent.',
    });
  } catch (err) {
    return next(err);
  }
}

async function resetPassword(req, res, next) {
  try {
    const { token, newPassword } = req.body;
    const tokenHash = hashToken(token);
    const user = await store.findUserByResetTokenHash(tokenHash);
    if (!user) {
      throw AppError.badRequest('Invalid or expired password reset token', 'INVALID_RESET_TOKEN');
    }

    const passwordHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
    await store.updateUserById(user.id, {
      passwordHash,
      passwordResetTokenHash: null,
      passwordResetExpiresAt: null,
    });

    return sendSuccess(res, { message: 'Password has been reset successfully.' });
  } catch (err) {
    return next(err);
  }
}

async function verifyEmail(req, res, next) {
  try {
    const { token } = req.body;
    const tokenHash = hashToken(token);
    const user = await store.findUserByVerificationTokenHash(tokenHash);
    if (!user) {
      throw AppError.badRequest('Invalid or expired email verification token', 'INVALID_VERIFICATION_TOKEN');
    }

    const updated = await store.updateUserById(user.id, {
      emailVerified: true,
      emailVerificationTokenHash: null,
      emailVerificationExpiresAt: null,
    });

    return sendSuccess(res, { user: updated, verified: true });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  register,
  login,
  logout,
  getSession,
  getMe,
  updateMe,
  deleteMe,
  forgotPassword,
  resetPassword,
  verifyEmail,
};
