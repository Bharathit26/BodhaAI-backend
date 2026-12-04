const codeAnalysisService = require('../services/codeAnalysisService');
const { sendSuccess } = require('../utils/responseFormatter');

async function createCodeReview(req, res, next) {
  try {
    const explicitProvider =
      req.body.provider ||
      (req.user.preferredProvider && req.user.preferredProvider !== 'auto'
        ? req.user.preferredProvider
        : null);

    const result = await codeAnalysisService.reviewCode({
      userId: req.user.id,
      userPlanId: req.user.plan,
      title: req.body.title || '',
      language: req.body.language || 'auto',
      code: req.body.code || '',
      focusArea: req.body.focusArea || req.body.focus || 'all',
      provider: explicitProvider,
      screenshotFile: req.file || null,
    });

    return sendSuccess(res, result, 201);
  } catch (err) {
    return next(err);
  }
}

async function listCodeReviews(req, res, next) {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));
    const result = await codeAnalysisService.listReviews(req.user.id, { page, limit });
    return sendSuccess(res, result);
  } catch (err) {
    return next(err);
  }
}

async function getCodeReview(req, res, next) {
  try {
    const review = await codeAnalysisService.getReviewById(req.user.id, req.params.id);
    return sendSuccess(res, { review });
  } catch (err) {
    return next(err);
  }
}

async function deleteCodeReview(req, res, next) {
  try {
    const deleted = await codeAnalysisService.deleteReviewById(req.user.id, req.params.id);
    return sendSuccess(res, { deletedId: deleted.id });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  createCodeReview,
  listCodeReviews,
  getCodeReview,
  deleteCodeReview,
};
