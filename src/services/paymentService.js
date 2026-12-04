const crypto = require('crypto');
const env = require('../config/env');
const AppError = require('../utils/AppError');
const store = require('../repositories/store');
const subscriptionService = require('./subscriptionService');

const LOCAL_TEST_KEY_SECRET = 'bodha_local_test_razorpay_secret';
const LOCAL_TEST_WEBHOOK_SECRET = 'bodha_local_test_webhook_secret';

/**
 * Payment Service (Razorpay REST Checkout + HMAC-SHA256 Verification + Test Mode).
 *
 * SECURITY:
 * - Plan prices (in paise) are read exclusively from `env.PLANS` on the server;
 *   never accept an `amount` from the client.
 * - Payment signatures and webhook signatures are verified using `crypto.timingSafeEqual`
 *   on HMAC-SHA256 digests to prevent timing side-channel attacks.
 * - Webhook verification operates on the raw `Buffer` body captured BEFORE `express.json()`.
 */

function isBillingTestMode() {
  if (env.BILLING_TEST_MODE === 'true') return true;
  if (env.BILLING_TEST_MODE === 'false') return false;
  return !(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET);
}

function getKeySecret() {
  if (env.RAZORPAY_KEY_SECRET) return env.RAZORPAY_KEY_SECRET;
  if (isBillingTestMode()) return LOCAL_TEST_KEY_SECRET;
  throw AppError.serviceUnavailable('Razorpay key secret is not configured', 'BILLING_NOT_CONFIGURED');
}

function getWebhookSecret() {
  if (env.RAZORPAY_WEBHOOK_SECRET) return env.RAZORPAY_WEBHOOK_SECRET;
  if (isBillingTestMode()) return LOCAL_TEST_WEBHOOK_SECRET;
  throw AppError.serviceUnavailable('Razorpay webhook secret is not configured', 'BILLING_NOT_CONFIGURED');
}

function timingSafeHexEquals(hexA, hexB) {
  if (typeof hexA !== 'string' || typeof hexB !== 'string') return false;
  const bufA = Buffer.from(hexA, 'utf8');
  const bufB = Buffer.from(hexB, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function computePaymentSignature(orderId, paymentId, secret) {
  return crypto
    .createHmac('sha256', secret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');
}

function computeWebhookSignature(rawBody, secret) {
  return crypto
    .createHmac('sha256', secret)
    .update(rawBody)
    .digest('hex');
}

async function createCheckoutOrder({ userId, planId }) {
  const plan = env.PLANS[planId];
  if (!plan || planId === 'free') {
    throw AppError.badRequest('Choose a paid plan ("student_pro" or "premium") to checkout.', 'INVALID_PLAN');
  }

  const testMode = isBillingTestMode();
  const receipt = `sf_${String(userId).slice(-8)}_${Date.now()}`;

  if (testMode) {
    const orderId = `order_test_${crypto.randomBytes(6).toString('hex')}`;
    const mockPaymentId = `pay_test_${crypto.randomBytes(6).toString('hex')}`;
    const mockSignature = computePaymentSignature(orderId, mockPaymentId, getKeySecret());

    await store.upsertSubscriptionForUser(userId, {
      razorpayOrderId: orderId,
      provider: 'test_mode',
    });

    return {
      mode: 'test',
      testMode: true,
      orderId,
      amountPaise: plan.pricePaise,
      currency: 'INR',
      keyId: env.RAZORPAY_KEY_ID || 'rzp_test_bodhaai',
      plan,
      // Returned strictly in non-live billing test mode so local dev/QA can verify HMAC flow
      testPaymentPayload: env.IS_PRODUCTION
        ? undefined
        : {
            planId,
            razorpayOrderId: orderId,
            razorpayPaymentId: mockPaymentId,
            razorpaySignature: mockSignature,
          },
    };
  }

  // Live Razorpay REST Orders API call
  const authHeader = Buffer.from(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`).toString('base64');
  let response;
  try {
    response = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Basic ${authHeader}`,
      },
      body: JSON.stringify({
        amount: plan.pricePaise,
        currency: 'INR',
        receipt,
        notes: {
          userId: String(userId),
          planId,
        },
      }),
      signal: AbortSignal.timeout(15000),
    });
  } catch (err) {
    throw AppError.badGateway(`Razorpay order creation failed: ${err.message}`, 'BILLING_GATEWAY_ERROR');
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.id) {
    const msg = data?.error?.description || 'Failed to create Razorpay order';
    throw AppError.badGateway(msg, 'BILLING_GATEWAY_ERROR');
  }

  await store.upsertSubscriptionForUser(userId, {
    razorpayOrderId: data.id,
    provider: 'razorpay',
  });

  return {
    mode: 'live',
    testMode: false,
    orderId: data.id,
    amountPaise: data.amount,
    currency: data.currency || 'INR',
    keyId: env.RAZORPAY_KEY_ID,
    plan,
  };
}

async function verifyPayment({
  userId,
  planId,
  razorpayOrderId,
  razorpayPaymentId,
  razorpaySignature,
}) {
  const secret = getKeySecret();
  const expectedSignature = computePaymentSignature(razorpayOrderId, razorpayPaymentId, secret);

  if (!timingSafeHexEquals(expectedSignature, razorpaySignature)) {
    throw AppError.badRequest('Invalid payment signature', 'INVALID_PAYMENT_SIGNATURE');
  }

  const result = await subscriptionService.activatePlan({
    userId,
    planId,
    provider: isBillingTestMode() ? 'test_mode' : 'razorpay',
    razorpayOrderId,
    razorpayPaymentId,
    eventId: `payment:${razorpayPaymentId}`,
  });

  return result;
}

async function handleWebhook({ rawBody, signature, eventIdHeader = null }) {
  if (!Buffer.isBuffer(rawBody) || rawBody.length === 0) {
    throw AppError.badRequest('Empty webhook body', 'INVALID_WEBHOOK_BODY');
  }
  if (!signature) {
    throw AppError.badRequest('Missing x-razorpay-signature header', 'INVALID_WEBHOOK_SIGNATURE');
  }

  const secret = getWebhookSecret();
  const expectedSignature = computeWebhookSignature(rawBody, secret);

  if (!timingSafeHexEquals(expectedSignature, String(signature))) {
    throw AppError.badRequest('Invalid webhook signature', 'INVALID_WEBHOOK_SIGNATURE');
  }

  let payload;
  try {
    payload = JSON.parse(rawBody.toString('utf8'));
  } catch {
    throw AppError.badRequest('Malformed JSON webhook payload', 'INVALID_WEBHOOK_BODY');
  }

  const event = payload.event;
  const paymentEntity = payload?.payload?.payment?.entity || {};
  const orderEntity = payload?.payload?.order?.entity || {};
  const notes = paymentEntity.notes || orderEntity.notes || {};

  const userId = notes.userId;
  const planId = notes.planId;
  const razorpayOrderId = paymentEntity.order_id || orderEntity.id || null;
  const razorpayPaymentId = paymentEntity.id || null;
  // Deduplicate by payment ID first so verify-payment and webhook never double-grant credits
  const eventId = razorpayPaymentId
    ? `payment:${razorpayPaymentId}`
    : eventIdHeader || payload.id || null;

  if ((event === 'payment.captured' || event === 'order.paid') && userId && planId) {
    const activated = await subscriptionService.activatePlan({
      userId,
      planId,
      provider: isBillingTestMode() ? 'test_mode' : 'razorpay',
      razorpayOrderId,
      razorpayPaymentId,
      eventId,
    });
    return {
      processed: true,
      event,
      idempotentReplay: activated.idempotentReplay,
    };
  }

  if (event === 'subscription.cancelled' && userId) {
    await store.upsertSubscriptionForUser(userId, {
      status: 'cancelled',
      cancelAtPeriodEnd: true,
    });
    return { processed: true, event };
  }

  return { processed: false, event, reason: 'Unhandled or informational event' };
}

module.exports = {
  LOCAL_TEST_KEY_SECRET,
  LOCAL_TEST_WEBHOOK_SECRET,
  isBillingTestMode,
  computePaymentSignature,
  computeWebhookSignature,
  createCheckoutOrder,
  verifyPayment,
  handleWebhook,
};
