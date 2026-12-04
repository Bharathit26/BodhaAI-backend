const env = require('../config/env');
const AppError = require('../utils/AppError');

/**
 * Fast-fail credit pre-check middleware.
 *
 * WHY THIS IS ONLY A PRE-CHECK (AND NOT THE SOLE ENFORCEMENT):
 * - Checking `req.user.credits >= cost` here immediately rejects obviously depleted
 *   accounts with `402 INSUFFICIENT_CREDITS` before hitting AI or storage layers.
 * - However, two parallel requests could pass this middleware simultaneously.
 *   Therefore, `usageService.deductCredits()` ALSO performs an atomic conditional
 *   database update (`credits >= cost`) so credits can never go negative or double-spend.
 */
function requireCredits(actionKey) {
  const cost = env.CREDIT_COSTS[actionKey];
  if (!cost) {
    throw new Error(`Unknown credit action key: ${actionKey}`);
  }

  return (req, _res, next) => {
    if (!req.user) {
      return next(AppError.unauthorized('Authentication required', 'UNAUTHENTICATED'));
    }

    if (req.user.credits < cost) {
      return next(
        AppError.paymentRequired(
          `Insufficient credits: "${actionKey}" requires ${cost} credit(s), you have ${req.user.credits}.`,
          'INSUFFICIENT_CREDITS',
          {
            action: actionKey,
            required: cost,
            available: req.user.credits,
          }
        )
      );
    }

    req.creditRequirement = { action: actionKey, cost };
    return next();
  };
}

module.exports = {
  requireCredits,
};
