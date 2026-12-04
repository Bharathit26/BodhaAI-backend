const express = require('express');
const { z } = require('zod');
const documentController = require('../controllers/documentController');
const { requireAuth } = require('../middleware/auth');
const { uploadSingleFile } = require('../middleware/upload');
const { aiLimiter } = require('../middleware/rateLimiter');
const { requireCredits } = require('../middleware/requireCredits');
const { validateRequest } = require('../middleware/validateRequest');

const router = express.Router();

const idParamsSchema = z.object({
  id: z.string().trim().min(1),
});

const updateContentSchema = z.object({
  content: z.string().trim().min(1, 'Document content cannot be empty').max(250000),
});

const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(50).optional().default(20),
});

router.use(requireAuth);

router.post(
  '/upload',
  aiLimiter,
  requireCredits('document_extract'),
  uploadSingleFile('file'),
  documentController.uploadDocument
);

router.get('/', validateRequest({ query: paginationQuerySchema }), documentController.listDocuments);
router.get('/:id', validateRequest({ params: idParamsSchema }), documentController.getDocument);
router.get('/:id/status', validateRequest({ params: idParamsSchema }), documentController.getDocumentStatus);
router.get('/:id/content', validateRequest({ params: idParamsSchema }), documentController.getDocumentContent);
router.patch(
  '/:id/content',
  validateRequest({ params: idParamsSchema, body: updateContentSchema }),
  documentController.updateDocumentContent
);
router.delete('/:id', validateRequest({ params: idParamsSchema }), documentController.deleteDocument);

module.exports = router;
