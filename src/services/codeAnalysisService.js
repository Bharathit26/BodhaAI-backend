const env = require('../config/env');
const AppError = require('../utils/AppError');
const store = require('../repositories/store');
const storageService = require('./storage');
const usageService = require('./usageService');
const llmService = require('./ai/llmService');
const { validateUploadedFile } = require('../utils/fileValidation');

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp']);

function parseLineRange(lineRange, approximate) {
  const match = String(lineRange || '1').match(/(\d+)(?:\s*-\s*(\d+))?/);
  const startLine = match ? Number(match[1]) : 1;
  const endLine = match && match[2] ? Math.max(startLine, Number(match[2])) : startLine;
  return { startLine, endLine, approximate: Boolean(approximate) };
}

function mapIssuesToFindings(issues, isScreenshotOnly) {
  return (issues || []).map((issue, idx) => ({
    id: issue.id || `finding-${idx + 1}`,
    title: issue.title,
    severity: issue.severity,
    category: issue.category,
    location: parseLineRange(issue.lineRange, isScreenshotOnly),
    problem: issue.title || issue.description,
    explanation: issue.description,
    recommendation: issue.suggestion,
    confidence: isScreenshotOnly ? 0.72 : 0.9,
  }));
}

async function reviewCode({
  userId,
  userPlanId = 'free',
  title = '',
  language = 'auto',
  code = '',
  focusArea = 'all',
  provider = null,
  screenshotFile = null,
}) {
  const trimmedCode = String(code || '').trim();
  if (!trimmedCode && !screenshotFile) {
    throw AppError.badRequest(
      'Provide source code (at least 10 characters) or upload a code screenshot image.',
      'EMPTY_CODE_INPUT'
    );
  }
  if (trimmedCode && trimmedCode.length < 10 && !screenshotFile) {
    throw AppError.badRequest(
      'Code snippet must be at least 10 characters when no screenshot is attached.',
      'CODE_TOO_SHORT'
    );
  }

  let validatedImage = null;
  let storedScreenshot = null;
  if (screenshotFile) {
    const userPlan = env.PLANS[userPlanId] || env.PLANS.free;
    validatedImage = validateUploadedFile(screenshotFile, userPlan.maxFileSizeBytes);
    if (!IMAGE_EXTENSIONS.has(validatedImage.fileExtension)) {
      throw AppError.unsupportedMedia(
        'Code review screenshots must be PNG, JPEG, or WebP images.',
        'UNSUPPORTED_SCREENSHOT_TYPE'
      );
    }
    storedScreenshot = await storageService.putObject({
      userId,
      filename: validatedImage.sanitizedName,
      buffer: screenshotFile.buffer,
      contentType: validatedImage.canonicalMimeType,
    });
  }

  const cost = env.CREDIT_COSTS.code_review;
  const isScreenshotOnly = Boolean(validatedImage && !trimmedCode);

  // Atomic credit deduction BEFORE calling AI provider
  const deduction = await usageService.deductCredits({
    userId,
    amount: cost,
    action: 'code_review',
    referenceType: 'CodeReviewPrompt',
    referenceId: null,
    metadata: { language, focusArea, hasScreenshot: Boolean(validatedImage) },
  });

  let aiResult;
  try {
    aiResult = await llmService.reviewCode({
      language,
      code: trimmedCode,
      focusArea,
      requestedProvider: provider,
      image: validatedImage
        ? {
            buffer: screenshotFile.buffer,
            mimeType: validatedImage.canonicalMimeType,
            originalName: validatedImage.sanitizedName,
          }
        : null,
    });
  } catch (err) {
    if (storedScreenshot) {
      await storageService.deleteObject(storedScreenshot).catch(() => {});
    }
    await usageService.refundCredits({
      userId,
      amount: cost,
      action: 'ai_failure_refund',
      referenceType: 'UsageTransaction',
      referenceId: deduction.transaction.id,
      idempotencyKey: `refund:code:${deduction.transaction.id}`,
      metadata: { reason: err.code || 'AI_FAILURE' },
    });
    throw err;
  }

  const reviewTitle = title.trim() || `${language} Review (${focusArea})`;
  const findings = mapIssuesToFindings(aiResult.review.issues, isScreenshotOnly);

  const enrichedInspector = {
    ...aiResult.logicInspector,
    fileMeta: validatedImage
      ? {
          originalName: validatedImage.sanitizedName,
          mimeType: validatedImage.canonicalMimeType,
          sizeBytes: screenshotFile.buffer.length,
        }
      : null,
    extractedTextPreview: trimmedCode ? trimmedCode.slice(0, 400) : '[Code screenshot image]',
    promptTemplateVersion: 'code-review-v1.0',
    sanitizedRequestSummary: {
      language,
      focus: focusArea,
      codeChars: trimmedCode.length,
      hasScreenshot: Boolean(validatedImage),
      isScreenshotOnly,
    },
    processingSteps: [
      { step: 'credit_deduct', status: 'ok' },
      ...(validatedImage ? [{ step: 'screenshot_validate_store', status: 'ok' }] : []),
      { step: 'ai_review', status: 'ok', durationMs: aiResult.logicInspector.latencyMs },
      { step: 'zod_validate', status: 'ok' },
      { step: 'db_save', status: 'ok' },
    ],
    dbSaveStatus: 'saved',
    creditsCharged: cost,
    remainingCredits: deduction.user.credits,
  };

  const session = await store.createCodeReviewSession({
    userId,
    title: reviewTitle,
    language,
    codeSnippet: trimmedCode,
    originalCode: trimmedCode,
    focusArea,
    focus: focusArea,
    isScreenshotOnly,
    screenshotStorageProvider: storedScreenshot ? storedScreenshot.storageProvider : null,
    screenshotStorageKey: storedScreenshot ? storedScreenshot.storageKey : null,
    summary: aiResult.review.summary,
    overallScore: aiResult.review.overallScore,
    complexity: aiResult.review.complexity,
    complexityNotes: aiResult.review.complexity,
    issues: aiResult.review.issues,
    findings,
    refactoredCode: aiResult.review.refactoredCode,
    improvedCode: aiResult.review.refactoredCode,
    positiveHighlights: aiResult.review.positiveHighlights,
    strengths: aiResult.review.positiveHighlights,
    provider: aiResult.provider,
    model: aiResult.model,
    logicInspector: enrichedInspector,
    creditsCharged: cost,
  });

  return {
    review: session,
    logicInspector: enrichedInspector,
    creditsRemaining: deduction.user.credits,
  };
}

async function listReviews(userId, { page = 1, limit = 20 } = {}) {
  const result = await store.listCodeReviewsForUser(userId, { page, limit });
  return {
    items: result.items,
    pagination: {
      page: result.page,
      limit: result.limit,
      total: result.total,
      totalPages: Math.max(1, Math.ceil(result.total / result.limit)),
    },
  };
}

async function getReviewById(userId, reviewId) {
  const review = await store.findCodeReviewByIdForUser(reviewId, userId);
  if (!review) {
    throw AppError.notFound('Code review session not found', 'CODE_REVIEW_NOT_FOUND');
  }
  return review;
}

async function deleteReviewById(userId, reviewId) {
  const deleted = await store.deleteCodeReviewForUser(reviewId, userId);
  if (!deleted) {
    throw AppError.notFound('Code review session not found', 'CODE_REVIEW_NOT_FOUND');
  }
  if (deleted.screenshotStorageKey) {
    await storageService
      .deleteObject({
        storageProvider: deleted.screenshotStorageProvider || 'local',
        storageKey: deleted.screenshotStorageKey,
      })
      .catch(() => {});
  }
  return deleted;
}

module.exports = {
  reviewCode,
  listReviews,
  getReviewById,
  deleteReviewById,
};
