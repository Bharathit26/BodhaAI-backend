const express = require('express');
const { z } = require('zod');
const authController = require('../controllers/authController');
const { requireAuth, optionalAuth } = require('../middleware/auth');
const { authLimiter } = require('../middleware/rateLimiter');
const { validateRequest } = require('../middleware/validateRequest');

const router = express.Router();

const registerSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(120),
  email: z.string().trim().email('Valid email is required').toLowerCase(),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(128),
  role: z.string().trim().optional().default('student'),
});

const loginSchema = z.object({
  email: z.string().trim().email('Valid email is required').toLowerCase(),
  password: z.string().min(1, 'Password is required'),
});

const updateMeSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    role: z.enum(['student', 'developer']).optional(),
    preferredProvider: z.enum(['gemini', 'openai', 'demo', 'auto']).optional(),
  })
  .refine(
    (data) =>
      data.name !== undefined ||
      data.role !== undefined ||
      data.preferredProvider !== undefined,
    {
      message: 'Provide at least one updatable field (name, role, or preferredProvider)',
    }
  );

const forgotPasswordSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
});

const resetPasswordSchema = z.object({
  token: z.string().trim().min(10),
  newPassword: z.string().min(8).max(128),
});

const verifyEmailSchema = z.object({
  token: z.string().trim().min(10),
});

router.post('/register', authLimiter, validateRequest({ body: registerSchema }), authController.register);
router.post('/login', authLimiter, validateRequest({ body: loginSchema }), authController.login);
router.post('/logout', authController.logout);

router.get('/session', optionalAuth, authController.getSession);
router.get('/me', requireAuth, authController.getMe);
router.patch('/me', requireAuth, validateRequest({ body: updateMeSchema }), authController.updateMe);
router.delete('/me', requireAuth, authController.deleteMe);

router.post('/forgot-password', authLimiter, validateRequest({ body: forgotPasswordSchema }), authController.forgotPassword);
router.post('/reset-password', authLimiter, validateRequest({ body: resetPasswordSchema }), authController.resetPassword);
router.post('/verify-email', validateRequest({ body: verifyEmailSchema }), authController.verifyEmail);

module.exports = router;
