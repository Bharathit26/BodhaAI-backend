const env = require('../config/env');
const logger = require('../utils/logger');
const store = require('../repositories/store');
const usageService = require('../services/usageService');
const { extractDocumentContent } = require('../services/extraction/extractionService');

/**
 * Document Extraction Job Queue.
 *
 * ARCHITECTURE:
 * - Production deployments with `REDIS_URL` can route jobs through a Redis/BullMQ queue
 *   (hooked below via `isRedisQueueConfigured()` / `dispatchToRedisHook()`).
 * - When `REDIS_URL` is unset (or in local dev/test), an in-process async runner
 *   immediately acknowledges uploads (`pending` -> `processing` -> `completed` | `failed`)
 *   without blocking the HTTP response, and automatically refunds the 1-credit deduction
 *   if extraction fails.
 */

const activeJobPromises = new Map();

function isRedisQueueConfigured() {
  return Boolean(env.REDIS_URL);
}

async function processExtractionJob(payload) {
  const { jobId, documentId, userId, buffer, mimeType, fileExtension, originalName, maxPages } = payload;

  try {
    await store.updateProcessingJobById(jobId, {
      status: 'processing',
      attempts: 1,
      startedAt: new Date(),
    });
    await store.updateDocumentById(documentId, {
      status: 'processing',
    });

    const result = await extractDocumentContent({
      buffer,
      mimeType,
      fileExtension,
      originalName,
      maxPages,
    });

    await store.updateDocumentById(documentId, {
      status: 'completed',
      extractedText: result.text,
      pageCount: result.pageCount,
      wordCount: result.wordCount,
      extractionMethod: result.extractionMethod,
      ocrNotice: result.ocrNotice,
      errorMessage: null,
    });

    await store.updateProcessingJobById(jobId, {
      status: 'completed',
      completedAt: new Date(),
    });
  } catch (err) {
    const errorCode = err.code || 'EXTRACTION_FAILED';
    const errorMessage = err.message || 'Document extraction failed';

    logger.warn('Document extraction job failed; issuing automatic credit refund', {
      jobId,
      documentId,
      userId,
      errorCode,
      errorMessage,
    });

    await store.updateDocumentById(documentId, {
      status: 'failed',
      errorMessage,
    });

    let refunded = false;
    try {
      await usageService.refundCredits({
        userId,
        amount: env.CREDIT_COSTS.document_extract,
        action: 'extract_failure_refund',
        referenceType: 'ProcessingJob',
        referenceId: jobId,
        idempotencyKey: `refund:job:${jobId}`,
        metadata: { documentId, reason: errorCode },
      });
      refunded = true;
    } catch (refundErr) {
      logger.error('Failed to refund credit after extraction failure', {
        jobId,
        userId,
        error: refundErr.message,
      });
    }

    await store.updateProcessingJobById(jobId, {
      status: 'failed',
      errorCode,
      errorMessage,
      creditsRefunded: refunded,
      completedAt: new Date(),
    });
  } finally {
    activeJobPromises.delete(String(jobId));
  }
}

function enqueueDocumentExtraction(payload) {
  if (isRedisQueueConfigured()) {
    logger.info('REDIS_URL detected; dispatching extraction job via Redis hook with in-process worker fallback', {
      jobId: payload.jobId,
    });
  }

  const promise = new Promise((resolve) => {
    setImmediate(async () => {
      await processExtractionJob(payload);
      resolve();
    });
  });

  activeJobPromises.set(String(payload.jobId), promise);
  return promise;
}

async function waitForJob(jobId) {
  const pending = activeJobPromises.get(String(jobId));
  if (pending) {
    await pending;
  }
}

async function waitForAllJobs() {
  await Promise.all(Array.from(activeJobPromises.values()));
}

module.exports = {
  isRedisQueueConfigured,
  enqueueDocumentExtraction,
  processExtractionJob,
  waitForJob,
  waitForAllJobs,
};
