const env = require('../config/env');
const AppError = require('../utils/AppError');
const store = require('../repositories/store');
const usageService = require('./usageService');

function getPlans() {
  return Object.values(env.PLANS);
}

async function getUserSubscription(userId) {
  const user = await store.findUserById(userId);
  if (!user) {
    throw AppError.unauthorized('Account not found', 'UNAUTHENTICATED');
  }

  let subscription = await store.findSubscriptionByUserId(userId);
  if (!subscription) {
    subscription = await store.upsertSubscriptionForUser(userId, {
      plan: user.plan || 'free',
      status: 'active',
      provider: 'internal',
      currentPeriodStart: user.createdAt || new Date(),
      currentPeriodEnd: null,
      cancelAtPeriodEnd: false,
    });
  }

  const planConfig = env.PLANS[user.plan] || env.PLANS.free;

  return {
    subscription,
    plan: planConfig,
    creditsRemaining: user.credits,
  };
}

/**
 * Activates a paid subscription plan and grants monthly credits idempotently.
 * Using `idempotencyKey` prevents duplicate credit grants if both client-side
 * `verify-payment` AND asynchronous Razorpay `webhook` fire for the same payment.
 */
async function activatePlan({
  userId,
  planId,
  provider = 'razorpay',
  razorpayOrderId = null,
  razorpayPaymentId = null,
  eventId = null,
}) {
  const plan = env.PLANS[planId];
  if (!plan || planId === 'free') {
    throw AppError.badRequest('Invalid paid subscription plan', 'INVALID_PLAN');
  }

  const existingSub = await store.findSubscriptionByUserId(userId);
  const processedIds = Array.isArray(existingSub?.processedEventIds)
    ? [...existingSub.processedEventIds]
    : [];

  const dedupeKey = eventId || razorpayPaymentId || razorpayOrderId;
  const idempotencyKey = dedupeKey ? `sub_grant:${dedupeKey}` : null;

  const now = new Date();
  const periodEnd = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

  if (dedupeKey && !processedIds.includes(dedupeKey)) {
    processedIds.push(dedupeKey);
  }

  const grantResult = await usageService.grantCredits({
    userId,
    amount: plan.monthlyCredits,
    action: `plan_upgrade_${planId}`,
    type: 'subscription_grant',
    referenceType: 'Subscription',
    referenceId: razorpayPaymentId || razorpayOrderId || planId,
    idempotencyKey,
    extraUserUpdates: { plan: planId },
    metadata: { planId, provider, razorpayOrderId, razorpayPaymentId },
  });

  const subscription = await store.upsertSubscriptionForUser(userId, {
    plan: planId,
    status: 'active',
    provider,
    razorpayOrderId: razorpayOrderId || existingSub?.razorpayOrderId || null,
    razorpayPaymentId: razorpayPaymentId || existingSub?.razorpayPaymentId || null,
    currentPeriodStart: now,
    currentPeriodEnd: periodEnd,
    cancelAtPeriodEnd: false,
    processedEventIds: processedIds,
  });

  return {
    subscription,
    plan,
    user: grantResult.user,
    creditsGranted: grantResult.idempotentReplay ? 0 : plan.monthlyCredits,
    idempotentReplay: grantResult.idempotentReplay,
  };
}

async function cancelSubscription(userId) {
  const user = await store.findUserById(userId);
  if (!user) {
    throw AppError.unauthorized('Account not found', 'UNAUTHENTICATED');
  }

  const existing = await store.findSubscriptionByUserId(userId);
  if (!existing || existing.plan === 'free') {
    throw AppError.badRequest('You are currently on the Free plan with no active paid subscription.', 'NO_ACTIVE_PAID_SUBSCRIPTION');
  }

  const updated = await store.upsertSubscriptionForUser(userId, {
    cancelAtPeriodEnd: true,
    status: 'cancelled',
  });

  return {
    subscription: updated,
    message: 'Subscription scheduled for cancellation; remaining credits stay available.',
  };
}

module.exports = {
  getPlans,
  getUserSubscription,
  activatePlan,
  cancelSubscription,
};
