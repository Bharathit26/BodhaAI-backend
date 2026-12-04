const env = require('../config/env');
const AppError = require('../utils/AppError');
const store = require('../repositories/store');
const usageService = require('./usageService');
const llmService = require('./ai/llmService');

async function generateQuiz({
  userId,
  documentId = null,
  text = '',
  topic = '',
  difficulty = 'medium',
  questionCount = 5,
  questionType = 'mcq',
  provider = null,
}) {
  let studyText = String(text || '').trim();
  let groundedInDocument = false;

  let docMeta = null;
  if (documentId) {
    // SECURITY: Ownership check ensures users cannot generate quizzes from another user's private document
    const doc = await store.findDocumentByIdForUser(documentId, userId);
    if (!doc) {
      throw AppError.notFound('Document not found', 'DOCUMENT_NOT_FOUND');
    }
    if (doc.status !== 'completed') {
      throw AppError.badRequest(
        `Document is currently "${doc.status}". Wait until extraction completes before generating a quiz.`,
        'DOCUMENT_NOT_READY',
        { status: doc.status }
      );
    }
    studyText = String(doc.editedText !== null && doc.editedText !== undefined ? doc.editedText : doc.extractedText || '').trim();
    groundedInDocument = true;
    docMeta = {
      originalName: doc.originalName,
      mimeType: doc.mimeType,
      sizeBytes: doc.sizeBytes,
      pageCount: doc.pageCount,
    };
  }

  if (studyText.length < 20) {
    throw AppError.badRequest(
      'Study material must contain at least 20 characters to generate a quiz.',
      'INSUFFICIENT_STUDY_MATERIAL'
    );
  }

  const cost = env.CREDIT_COSTS.quiz_generate;

  // Atomic deduction BEFORE AI call prevents race-condition double spending
  const deduction = await usageService.deductCredits({
    userId,
    amount: cost,
    action: 'quiz_generate',
    referenceType: documentId ? 'Document' : 'QuizPrompt',
    referenceId: documentId || null,
    metadata: { difficulty, questionCount, questionType },
  });

  let aiResult;
  try {
    aiResult = await llmService.generateQuiz({
      studyText,
      topic,
      difficulty,
      questionCount,
      questionType,
      requestedProvider: provider,
      groundedInDocument,
    });
  } catch (err) {
    // Refund credits automatically if live AI call or JSON validation fails
    await usageService.refundCredits({
      userId,
      amount: cost,
      action: 'ai_failure_refund',
      referenceType: 'UsageTransaction',
      referenceId: deduction.transaction.id,
      idempotencyKey: `refund:quiz:${deduction.transaction.id}`,
      metadata: { reason: err.code || 'AI_FAILURE' },
    });
    throw err;
  }

  const enrichedInspector = {
    ...aiResult.logicInspector,
    fileMeta: docMeta,
    extractedTextPreview: studyText.slice(0, 400),
    promptTemplateVersion: 'quiz-v1.0',
    sanitizedRequestSummary: {
      difficulty,
      questionCount,
      questionType,
      inputChars: studyText.length,
    },
    processingSteps: [
      { step: 'credit_deduct', status: 'ok' },
      { step: 'ai_generate', status: 'ok', durationMs: aiResult.logicInspector.latencyMs },
      { step: 'zod_validate', status: 'ok' },
      { step: 'db_save', status: 'ok' },
    ],
    dbSaveStatus: 'saved',
    creditsCharged: cost,
    remainingCredits: deduction.user.credits,
  };

  const quizSession = await store.createQuizSession({
    userId,
    documentId: documentId || null,
    title: aiResult.quiz.title,
    topic: topic || aiResult.quiz.questions[0]?.topicTag || 'General',
    difficulty,
    questionType,
    sourceTextPreview: studyText.slice(0, 280),
    questions: aiResult.quiz.questions,
    provider: aiResult.provider,
    model: aiResult.model,
    logicInspector: enrichedInspector,
    creditsCharged: cost,
  });

  return {
    quiz: quizSession,
    quizSession,
    sessionId: quizSession.id,
    logicInspector: enrichedInspector,
    creditsRemaining: deduction.user.credits,
  };
}

function normalizeAnswer(value) {
  return String(value ?? '').trim().toLowerCase();
}

async function submitQuiz({ userId, quizSessionId, answers }) {
  const session = await store.findQuizSessionByIdForUser(quizSessionId, userId);
  if (!session) {
    throw AppError.notFound('Quiz session not found', 'QUIZ_NOT_FOUND');
  }

  const answerMap = Array.isArray(answers)
    ? answers.reduce((acc, item) => {
        if (item && item.questionId) acc[item.questionId] = item.answer;
        return acc;
      }, {})
    : answers || {};

  let score = 0;
  const topicBuckets = {};
  const results = session.questions.map((q) => {
    const userAnswer = answerMap[q.id] ?? '';
    const normUser = normalizeAnswer(userAnswer);
    const normCorrect = normalizeAnswer(q.correctAnswer);

    let isCorrect = false;
    if (q.type === 'short_answer') {
      isCorrect = Boolean(normUser) && (normUser === normCorrect || normUser.includes(normCorrect) || normCorrect.includes(normUser));
    } else {
      isCorrect = normUser === normCorrect;
    }

    if (isCorrect) score += 1;

    const topicName = q.topicTag || session.topic || 'General';
    if (!topicBuckets[topicName]) {
      topicBuckets[topicName] = { topic: topicName, correct: 0, total: 0 };
    }
    topicBuckets[topicName].total += 1;
    if (isCorrect) topicBuckets[topicName].correct += 1;

    return {
      questionId: q.id,
      userAnswer: String(userAnswer),
      correctAnswer: q.correctAnswer,
      isCorrect,
      explanation: q.explanation,
      topic: topicName,
    };
  });

  const topicBreakdown = Object.values(topicBuckets).map((b) => ({
    ...b,
    percentage: b.total > 0 ? Math.round((b.correct / b.total) * 100) : 0,
  }));

  const totalQuestions = session.questions.length;
  const percentage = totalQuestions > 0 ? Math.round((score / totalQuestions) * 100) : 0;

  const submission = {
    submittedAt: new Date(),
    answers: answerMap,
    score,
    totalQuestions,
    percentage,
    topicBreakdown,
    results,
  };

  const bestScore = session.bestScore === null ? percentage : Math.max(session.bestScore, percentage);

  const updated = await store.updateQuizSessionByIdForUser(quizSessionId, userId, {
    $push: { submissions: submission },
    $set: { bestScore, lastScore: percentage },
  });

  return {
    quizSessionId: updated.id,
    score,
    totalQuestions,
    percentage,
    bestScore: updated.bestScore,
    lastScore: updated.lastScore,
    topicBreakdown,
    results,
  };
}

module.exports = {
  generateQuiz,
  submitQuiz,
};
