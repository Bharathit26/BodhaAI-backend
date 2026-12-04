const quizService = require('../services/quizService');
const { sendSuccess } = require('../utils/responseFormatter');

function resolveQuestionType(body) {
  if (body.questionType) return body.questionType;
  if (Array.isArray(body.questionTypes) && body.questionTypes.length > 0) {
    const unique = Array.from(new Set(body.questionTypes));
    return unique.length > 1 ? 'mixed' : unique[0];
  }
  return 'mcq';
}

async function generateQuiz(req, res, next) {
  try {
    const explicitProvider =
      req.body.provider ||
      (req.user.preferredProvider && req.user.preferredProvider !== 'auto'
        ? req.user.preferredProvider
        : null);

    const result = await quizService.generateQuiz({
      userId: req.user.id,
      documentId: req.body.documentId || null,
      text: req.body.text || req.body.notes || '',
      topic: req.body.topic || req.body.title || '',
      difficulty: req.body.difficulty,
      questionCount: req.body.questionCount,
      questionType: resolveQuestionType(req.body),
      provider: explicitProvider,
    });

    return sendSuccess(res, result, 201);
  } catch (err) {
    return next(err);
  }
}

async function submitQuiz(req, res, next) {
  try {
    const result = await quizService.submitQuiz({
      userId: req.user.id,
      quizSessionId: req.body.quizSessionId || req.body.sessionId || req.body.quizId,
      answers: req.body.answers,
    });

    return sendSuccess(res, result);
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  generateQuiz,
  submitQuiz,
};
