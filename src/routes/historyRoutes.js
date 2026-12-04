const express = require('express');
const { z } = require('zod');
const historyController = require('../controllers/historyController');
const { requireAuth } = require('../middleware/auth');
const { validateRequest } = require('../middleware/validateRequest');

const router = express.Router();

const historyQuerySchema = z.object({
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(50).optional().default(20),
  search: z.string().trim().max(120).optional().default(''),
  q: z.string().trim().max(120).optional().default(''),
  module: z.enum(['all', 'document', 'quiz', 'study', 'code', 'code_review']).optional().default('all'),
  type: z.enum(['all', 'document', 'quiz', 'study', 'code', 'code_review']).optional(),
  from: z.string().trim().optional().nullable(),
  to: z.string().trim().optional().nullable(),
  startDate: z.string().trim().optional().nullable(),
  endDate: z.string().trim().optional().nullable(),
});

const idParamsSchema = z.object({
  id: z.string().trim().min(1),
});

router.use(requireAuth);

router.get('/', validateRequest({ query: historyQuerySchema }), historyController.getHistory);
router.get('/:id', validateRequest({ params: idParamsSchema }), historyController.getHistoryItem);
router.delete('/:id', validateRequest({ params: idParamsSchema }), historyController.deleteHistoryItem);

module.exports = router;
