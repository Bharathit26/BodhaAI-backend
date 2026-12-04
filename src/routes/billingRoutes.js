const express = require('express');
const { z } = require('zod');
const billingController = require('../controllers/billingController');
const { requireAuth } = require('../middleware/auth');
const { validateRequest } = require('../middleware/validateRequest');

const router = express.Router();

const checkoutSchema = z.object({
  planId: z.enum(['student_pro', 'premium']),
});

const verifyPaymentSchema = z
  .object({
    planId: z.enum(['student_pro', 'premium']),
    razorpayOrderId: z.string().trim().min(1).optional(),
    razorpayPaymentId: z.string().trim().min(1).optional(),
    razorpaySignature: z.string().trim().min(1).optional(),
    razorpay_order_id: z.string().trim().min(1).optional(),
    razorpay_payment_id: z.string().trim().min(1).optional(),
    razorpay_signature: z.string().trim().min(1).optional(),
  })
  .transform((data) => ({
    planId: data.planId,
    razorpayOrderId: data.razorpayOrderId || data.razorpay_order_id || '',
    razorpayPaymentId: data.razorpayPaymentId || data.razorpay_payment_id || '',
    razorpaySignature: data.razorpaySignature || data.razorpay_signature || '',
  }))
  .refine(
    (data) => Boolean(data.razorpayOrderId && data.razorpayPaymentId && data.razorpaySignature),
    {
      message: 'razorpayOrderId, razorpayPaymentId, and razorpaySignature are required',
    }
  );

const usageQuerySchema = z.object({
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(50).optional().default(20),
});

router.get('/plans', billingController.getPlans);

router.get('/subscription', requireAuth, billingController.getSubscription);
router.post('/checkout', requireAuth, validateRequest({ body: checkoutSchema }), billingController.checkout);
router.post(
  '/verify-payment',
  requireAuth,
  validateRequest({ body: verifyPaymentSchema }),
  billingController.verifyPayment
);
router.get('/usage', requireAuth, validateRequest({ query: usageQuerySchema }), billingController.getUsage);
router.post('/cancel', requireAuth, billingController.cancelSubscription);

// Note: `/api/billing/webhook` is mounted directly in `src/app.js` BEFORE `express.json()`
// with `express.raw({ type: 'application/json' })` so HMAC verification sees exact raw bytes.

module.exports = router;
