const { resolveProvider } = require('./providerResolver');
const geminiProvider = require('./geminiProvider');
const openaiProvider = require('./openaiProvider');
const demoProvider = require('./demoProvider');
const { validateQuizPayload, validateCodeReviewPayload } = require('./responseValidator');
const { buildQuizPrompt } = require('../../prompts/quizPrompt');
const { buildCodeReviewPrompt } = require('../../prompts/codeReviewPrompt');

/**
 * LLM Service Orchestrator.
 * Builds prompt-injection-safe prompts, resolves provider strictly (no silent fallback
 * on live failures), validates JSON outputs with Zod, and returns transparent
 * `logicInspector` telemetry for the UI.
 */

async function generateQuiz({
  studyText,
  topic = '',
  difficulty = 'medium',
  questionCount = 5,
  questionType = 'mcq',
  requestedProvider = null,
  groundedInDocument = false,
}) {
  const startedAt = Date.now();
  const resolved = resolveProvider({ requestedProvider });
  const { systemPrompt, userPrompt } = buildQuizPrompt({
    studyText,
    topic,
    difficulty,
    questionCount,
    questionType,
  });

  let rawOrObj;
  let usage = null;

  if (resolved.provider === 'demo') {
    rawOrObj = demoProvider.generateQuiz({
      studyText,
      topic,
      difficulty,
      questionCount,
      questionType,
    });
  } else if (resolved.provider === 'gemini') {
    const out = await geminiProvider.generateText({
      systemPrompt,
      userPrompt,
      model: resolved.model,
      expectJson: true,
    });
    rawOrObj = out.rawText;
    usage = out.usage;
  } else if (resolved.provider === 'openai') {
    const out = await openaiProvider.generateText({
      systemPrompt,
      userPrompt,
      model: resolved.model,
      expectJson: true,
    });
    rawOrObj = out.rawText;
    usage = out.usage;
  }

  const validated = validateQuizPayload(rawOrObj);
  const latencyMs = Date.now() - startedAt;

  return {
    quiz: validated,
    provider: resolved.provider,
    model: resolved.model,
    logicInspector: {
      provider: resolved.provider,
      model: resolved.model,
      demoMode: resolved.demoMode,
      latencyMs,
      groundedInDocument,
      delimiterProtected: true,
      validationPassed: true,
      fallbackUsed: false,
      usage,
    },
  };
}

async function reviewCode({
  language,
  code,
  focusArea = 'all',
  requestedProvider = null,
  image = null,
}) {
  const startedAt = Date.now();
  const resolved = resolveProvider({ requestedProvider });
  const hasImage = Boolean(image && image.buffer);
  const { systemPrompt, userPrompt } = buildCodeReviewPrompt({
    language,
    code,
    focusArea,
    hasImage,
  });

  let rawOrObj;
  let usage = null;

  if (resolved.provider === 'demo') {
    rawOrObj = demoProvider.reviewCode({ language, code, focusArea, image });
  } else if (resolved.provider === 'gemini') {
    const out = await geminiProvider.generateText({
      systemPrompt,
      userPrompt,
      image,
      model: resolved.model,
      expectJson: true,
    });
    rawOrObj = out.rawText;
    usage = out.usage;
  } else if (resolved.provider === 'openai') {
    const out = await openaiProvider.generateText({
      systemPrompt,
      userPrompt,
      image,
      model: resolved.model,
      expectJson: true,
    });
    rawOrObj = out.rawText;
    usage = out.usage;
  }

  const validated = validateCodeReviewPayload(rawOrObj);
  const latencyMs = Date.now() - startedAt;

  return {
    review: validated,
    provider: resolved.provider,
    model: resolved.model,
    logicInspector: {
      provider: resolved.provider,
      model: resolved.model,
      demoMode: resolved.demoMode,
      latencyMs,
      hasImage,
      delimiterProtected: true,
      executedUserCode: false,
      validationPassed: true,
      fallbackUsed: false,
      usage,
    },
  };
}

module.exports = {
  generateQuiz,
  reviewCode,
};
