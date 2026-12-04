const subscriptionService = require('../services/subscriptionService');
const paymentService = require('../services/paymentService');
const usageService = require('../services/usageService');
const { sendSuccess } = require('../utils/responseFormatter');

function getPlans(_req, res) {
  return sendSuccess(res, { plans: subscriptionService.getPlans() });
}

async function getSubscription(req, res, next) {
  try {
    const data = await subscriptionService.getUserSubscription(req.user.id);
    return sendSuccess(res, data);
  } catch (err) {
    return next(err);
  }
}

async function checkout(req, res, next) {
  try {
    const order = await paymentService.createCheckoutOrder({
      userId: req.user.id,
      planId: req.body.planId,
    });
    return sendSuccess(res, order, 201);
  } catch (err) {
    return next(err);
  }
}

async function verifyPayment(req, res, next) {
  try {
    const result = await paymentService.verifyPayment({
      userId: req.user.id,
      planId: req.body.planId,
      razorpayOrderId: req.body.razorpayOrderId,
      razorpayPaymentId: req.body.razorpayPaymentId,
      razorpaySignature: req.body.razorpaySignature,
    });
    return sendSuccess(res, result);
  } catch (err) {
    return next(err);
  }
}

async function webhook(req, res, next) {
  try {
    const signature = req.headers['x-razorpay-signature'];
    const eventIdHeader = req.headers['x-razorpay-event-id'] || null;

    const result = await paymentService.handleWebhook({
      rawBody: req.body, // Raw Buffer provided by express.raw()
      signature,
      eventIdHeader,
    });

    return sendSuccess(res, result);
  } catch (err) {
    return next(err);
  }
}

async function getUsage(req, res, next) {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));
    const data = await usageService.getUsageHistory(req.user.id, { page, limit });
    return sendSuccess(res, data);
  } catch (err) {
    return next(err);
  }
}

async function cancelSubscription(req, res, next) {
  try {
    const result = await subscriptionService.cancelSubscription(req.user.id);
    return sendSuccess(res, result);
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  getPlans,
  getSubscription,
  checkout,
  verifyPayment,
  webhook,
  getUsage,
  cancelSubscription,
};
