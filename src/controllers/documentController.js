const env = require('../config/env');
const AppError = require('../utils/AppError');
const store = require('../repositories/store');
const storageService = require('../services/storage');
const usageService = require('../services/usageService');
const queue = require('../jobs/queue');
const { validateUploadedFile } = require('../utils/fileValidation');
const { sendSuccess } = require('../utils/responseFormatter');

async function uploadDocument(req, res, next) {
  let storedObject = null;

  try {
    const userPlan = env.PLANS[req.user.plan] || env.PLANS.free;
    const validatedFile = validateUploadedFile(req.file, userPlan.maxFileSizeBytes);

    // 1. Store file binary in R2/S3 or local disk (NEVER in MongoDB)
    storedObject = await storageService.putObject({
      userId: req.user.id,
      filename: validatedFile.sanitizedName,
      buffer: req.file.buffer,
      contentType: validatedFile.canonicalMimeType,
    });

    // 2. Atomically deduct 1 credit before creating/enqueuing extraction job
    const cost = env.CREDIT_COSTS.document_extract;
    const deduction = await usageService.deductCredits({
      userId: req.user.id,
      amount: cost,
      action: 'document_extract',
      referenceType: 'Document',
      metadata: {
        filename: validatedFile.sanitizedName,
        mimeType: validatedFile.canonicalMimeType,
      },
    });

    // 3. Persist Document metadata & ProcessingJob
    const document = await store.createDocument({
      userId: req.user.id,
      originalName: validatedFile.sanitizedName,
      mimeType: validatedFile.canonicalMimeType,
      fileExtension: validatedFile.fileExtension,
      sizeBytes: req.file.buffer.length,
      storageProvider: storedObject.storageProvider,
      storageKey: storedObject.storageKey,
      status: 'pending',
    });

    const job = await store.createProcessingJob({
      userId: req.user.id,
      documentId: document.id,
      type: 'document_extract',
      status: 'pending',
      creditsCharged: cost,
    });

    const updatedDoc = await store.updateDocumentById(document.id, {
      latestJobId: job.id,
    });

    // 4. Enqueue async extraction job (returns immediately with 202 Accepted)
    queue.enqueueDocumentExtraction({
      jobId: job.id,
      documentId: document.id,
      userId: req.user.id,
      buffer: req.file.buffer,
      mimeType: validatedFile.canonicalMimeType,
      fileExtension: validatedFile.fileExtension,
      originalName: validatedFile.sanitizedName,
      maxPages: userPlan.maxPages,
    });

    return sendSuccess(
      res,
      {
        document: updatedDoc,
        job,
        creditsRemaining: deduction.user.credits,
      },
      202
    );
  } catch (err) {
    // Clean up orphaned file if credit deduction or DB insert failed
    if (storedObject) {
      await storageService.deleteObject(storedObject).catch(() => {});
    }
    return next(err);
  }
}

async function listDocuments(req, res, next) {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));
    const result = await store.listDocumentsForUser(req.user.id, { page, limit });

    return sendSuccess(res, {
      items: result.items,
      pagination: {
        page: result.page,
        limit: result.limit,
        total: result.total,
        totalPages: Math.max(1, Math.ceil(result.total / result.limit)),
      },
    });
  } catch (err) {
    return next(err);
  }
}

async function getDocument(req, res, next) {
  try {
    const doc = await store.findDocumentByIdForUser(req.params.id, req.user.id);
    if (!doc) {
      throw AppError.notFound('Document not found', 'DOCUMENT_NOT_FOUND');
    }
    return sendSuccess(res, { document: doc });
  } catch (err) {
    return next(err);
  }
}

async function getDocumentStatus(req, res, next) {
  try {
    const doc = await store.findDocumentByIdForUser(req.params.id, req.user.id);
    if (!doc) {
      throw AppError.notFound('Document not found', 'DOCUMENT_NOT_FOUND');
    }

    const job = doc.latestJobId
      ? await store.findProcessingJobByIdForUser(doc.latestJobId, req.user.id)
      : null;

    return sendSuccess(res, {
      documentId: doc.id,
      status: doc.status,
      errorMessage: doc.errorMessage,
      job,
    });
  } catch (err) {
    return next(err);
  }
}

async function getDocumentContent(req, res, next) {
  try {
    const doc = await store.findDocumentByIdForUser(req.params.id, req.user.id);
    if (!doc) {
      throw AppError.notFound('Document not found', 'DOCUMENT_NOT_FOUND');
    }

    const effectiveContent = doc.editedText !== null && doc.editedText !== undefined
      ? doc.editedText
      : doc.extractedText || '';

    return sendSuccess(res, {
      documentId: doc.id,
      originalName: doc.originalName,
      status: doc.status,
      extractedText: doc.extractedText,
      editedText: doc.editedText,
      content: effectiveContent,
      pageCount: doc.pageCount,
      wordCount: doc.wordCount,
      extractionMethod: doc.extractionMethod,
      ocrNotice: doc.ocrNotice,
    });
  } catch (err) {
    return next(err);
  }
}

async function updateDocumentContent(req, res, next) {
  try {
    const doc = await store.findDocumentByIdForUser(req.params.id, req.user.id);
    if (!doc) {
      throw AppError.notFound('Document not found', 'DOCUMENT_NOT_FOUND');
    }

    const editedText = req.body.content;
    const wordCount = editedText.trim().split(/\s+/).filter(Boolean).length;

    const updated = await store.updateDocumentById(doc.id, {
      editedText,
      wordCount,
      ...(doc.status === 'failed' ? { status: 'completed', errorMessage: null } : {}),
    });

    return sendSuccess(res, {
      document: updated,
      content: updated.editedText,
    });
  } catch (err) {
    return next(err);
  }
}

async function deleteDocument(req, res, next) {
  try {
    const deleted = await store.deleteDocumentForUser(req.params.id, req.user.id);
    if (!deleted) {
      throw AppError.notFound('Document not found', 'DOCUMENT_NOT_FOUND');
    }

    await storageService.deleteObject({
      storageProvider: deleted.storageProvider,
      storageKey: deleted.storageKey,
    });

    return sendSuccess(res, { deletedId: deleted.id });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  uploadDocument,
  listDocuments,
  getDocument,
  getDocumentStatus,
  getDocumentContent,
  updateDocumentContent,
  deleteDocument,
};
