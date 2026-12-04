const env = require('../config/env');
const AppError = require('../utils/AppError');
const store = require('../repositories/store');

/**
 * Atomic Credit & Ledger Service.
 *
 * WHY THIS DESIGN:
 * - Credits are a monetary/billable asset. Deducting BEFORE running expensive AI or
 *   extraction jobs and immediately issuing an idempotent refund on failure guarantees
 *   users cannot exploit parallel requests for free AI runs, nor lose credits when
 *   an upstream provider fails.
 */

async function deductCredits({
  userId,
  amount,
  action,
  referenceType = null,
  referenceId = null,
  idempotencyKey = null,
  metadata = {},
}) {
  if (!Number.isInteger(amount) || amount <= 0) {
    throw AppError.badRequest('Credit deduction amount must be a positive integer', 'INVALID_CREDIT_AMOUNT');
  }

  if (idempotencyKey) {
    const existingTx = await store.findTransactionByIdempotencyKey(idempotencyKey);
    if (existingTx) {
      const user = await store.findUserById(userId);
      return { user, transaction: existingTx, idempotentReplay: true };
    }
  }

  // Atomic conditional update: only succeeds if current credits >= amount
  const updatedUser = await store.deductUserCreditsAtomic(userId, amount);
  if (!updatedUser) {
    const currentUser = await store.findUserById(userId);
    if (!currentUser) {
      throw AppError.unauthorized('Account not found', 'UNAUTHENTICATED');
    }
    throw AppError.paymentRequired(
      `Insufficient credits for "${action}". Required: ${amount}, available: ${currentUser.credits}.`,
      'INSUFFICIENT_CREDITS',
      {
        action,
        required: amount,
        available: currentUser.credits,
      }
    );
  }

  const transaction = await store.createTransaction({
    userId,
    type: 'debit',
    action,
    amount,
    delta: -amount,
    balanceAfter: updatedUser.credits,
    referenceType,
    referenceId: referenceId ? String(referenceId) : null,
    idempotencyKey,
    metadata,
  });

  return { user: updatedUser, transaction, idempotentReplay: false };
}

async function refundCredits({
  userId,
  amount,
  action = 'refund',
  referenceType = null,
  referenceId = null,
  idempotencyKey = null,
  metadata = {},
}) {
  if (!Number.isInteger(amount) || amount <= 0) {
    throw AppError.badRequest('Credit refund amount must be a positive integer', 'INVALID_CREDIT_AMOUNT');
  }

  if (idempotencyKey) {
    const existingTx = await store.findTransactionByIdempotencyKey(idempotencyKey);
    if (existingTx) {
      const user = await store.findUserById(userId);
      return { user, transaction: existingTx, idempotentReplay: true };
    }
  }

  const updatedUser = await store.incrementUserCredits(userId, amount);
  if (!updatedUser) {
    throw AppError.notFound('User not found for credit refund', 'USER_NOT_FOUND');
  }

  const transaction = await store.createTransaction({
    userId,
    type: 'refund',
    action,
    amount,
    delta: amount,
    balanceAfter: updatedUser.credits,
    referenceType,
    referenceId: referenceId ? String(referenceId) : null,
    idempotencyKey,
    metadata,
  });

  return { user: updatedUser, transaction, idempotentReplay: false };
}

async function grantCredits({
  userId,
  amount,
  action = 'grant',
  type = 'grant',
  referenceType = null,
  referenceId = null,
  idempotencyKey = null,
  extraUserUpdates = {},
  metadata = {},
}) {
  if (!Number.isInteger(amount) || amount < 0) {
    throw AppError.badRequest('Credit grant amount must be a non-negative integer', 'INVALID_CREDIT_AMOUNT');
  }

  if (idempotencyKey) {
    const existingTx = await store.findTransactionByIdempotencyKey(idempotencyKey);
    if (existingTx) {
      const user = await store.findUserById(userId);
      return { user, transaction: existingTx, idempotentReplay: true };
    }
  }

  const updatedUser = await store.incrementUserCredits(userId, amount, extraUserUpdates);
  if (!updatedUser) {
    throw AppError.notFound('User not found for credit grant', 'USER_NOT_FOUND');
  }

  const transaction = await store.createTransaction({
    userId,
    type,
    action,
    amount,
    delta: amount,
    balanceAfter: updatedUser.credits,
    referenceType,
    referenceId: referenceId ? String(referenceId) : null,
    idempotencyKey,
    metadata,
  });

  return { user: updatedUser, transaction, idempotentReplay: false };
}

async function getUsageHistory(userId, { page = 1, limit = 20 } = {}) {
  const user = await store.findUserById(userId);
  if (!user) {
    throw AppError.unauthorized('Account not found', 'UNAUTHENTICATED');
  }
  const ledger = await store.listUserTransactions(userId, { page, limit });
  const planConfig = env.PLANS[user.plan] || env.PLANS.free;

  return {
    creditsRemaining: user.credits,
    plan: planConfig,
    creditCosts: env.CREDIT_COSTS,
    transactions: ledger.items,
    pagination: {
      page: ledger.page,
      limit: ledger.limit,
      total: ledger.total,
      totalPages: Math.max(1, Math.ceil(ledger.total / ledger.limit)),
    },
  };
}

module.exports = {
  deductCredits,
  refundCredits,
  grantCredits,
  getUsageHistory,
};
