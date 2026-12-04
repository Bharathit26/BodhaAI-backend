const express = require('express');
const { z } = require('zod');
const codeController = require('../controllers/codeController');
const { requireAuth } = require('../middleware/auth');
const { uploadOptionalMultipart } = require('../middleware/upload');
const { aiLimiter } = require('../middleware/rateLimiter');
const { requireCredits } = require('../middleware/requireCredits');
const { validateRequest } = require('../middleware/validateRequest');

const router = express.Router();

const focusEnum = z.enum(['all', 'bugs', 'security', 'performance', 'readability', 'maintainability']);

const codeReviewSchema = z.object({
  title: z.string().trim().max(150).optional().default(''),
  language: z.string().trim().min(1).max(50).optional().default('auto'),
  code: z.string().trim().max(25000).optional().default(''),
  focusArea: focusEnum.optional(),
  focus: focusEnum.optional(),
  provider: z.enum(['gemini', 'openai', 'demo']).optional().nullable(),
});

const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(50).optional().default(20),
});

const idParamsSchema = z.object({
  id: z.string().trim().min(1),
});

router.use(requireAuth);

router.post(
  '/review',
  aiLimiter,
  uploadOptionalMultipart(['screenshot', 'image']),
  validateRequest({ body: codeReviewSchema }),
  requireCredits('code_review'),
  codeController.createCodeReview
);

router.get('/reviews', validateRequest({ query: paginationQuerySchema }), codeController.listCodeReviews);
router.get('/reviews/:id', validateRequest({ params: idParamsSchema }), codeController.getCodeReview);
router.delete('/reviews/:id', validateRequest({ params: idParamsSchema }), codeController.deleteCodeReview);

module.exports = router;
