const express = require('express');
const { z } = require('zod');
const studyController = require('../controllers/studyController');
const { requireAuth } = require('../middleware/auth');
const { aiLimiter } = require('../middleware/rateLimiter');
const { requireCredits } = require('../middleware/requireCredits');
const { validateRequest } = require('../middleware/validateRequest');

const router = express.Router();

const generateQuizSchema = z
  .object({
    documentId: z.string().trim().min(1).optional().nullable(),
    text: z.string().trim().max(30000).optional(),
    notes: z.string().trim().max(30000).optional(),
    title: z.string().trim().max(200).optional().default(''),
    topic: z.string().trim().max(200).optional().default(''),
    difficulty: z.enum(['easy', 'medium', 'hard']).optional().default('medium'),
    questionCount: z.coerce.number().int().min(1).max(15).optional().default(5),
    questionType: z.enum(['mcq', 'true_false', 'short_answer', 'mixed']).optional(),
    questionTypes: z.array(z.enum(['mcq', 'true_false', 'short_answer'])).optional(),
    provider: z.enum(['gemini', 'openai', 'demo']).optional().nullable(),
  })
  .refine(
    (data) => {
      const combinedText = (data.text || data.notes || '').trim();
      return Boolean(data.documentId) || combinedText.length >= 20;
    },
    {
      message: 'Provide either a valid documentId or study text of at least 20 characters',
    }
  );

const submitQuizSchema = z
  .object({
    quizSessionId: z.string().trim().min(1).optional(),
    sessionId: z.string().trim().min(1).optional(),
    quizId: z.string().trim().min(1).optional(),
    answers: z.union([
      z.record(z.string(), z.string()),
      z.array(
        z.object({
          questionId: z.string().min(1),
          answer: z.string(),
        })
      ),
    ]),
  })
  .refine((data) => Boolean(data.quizSessionId || data.sessionId || data.quizId), {
    message: 'quizSessionId or sessionId is required',
  });

router.use(requireAuth);

router.post(
  '/generate-quiz',
  aiLimiter,
  validateRequest({ body: generateQuizSchema }),
  requireCredits('quiz_generate'),
  studyController.generateQuiz
);

router.post(
  '/submit-quiz',
  validateRequest({ body: submitQuizSchema }),
  studyController.submitQuiz
);

module.exports = router;
