const { z } = require('zod');
const AppError = require('../../utils/AppError');

const quizQuestionSchema = z.object({
  id: z.string().min(1),
  type: z.enum(['mcq', 'true_false', 'short_answer']),
  question: z.string().min(5),
  options: z.array(z.string()).default([]),
  correctAnswer: z.string().min(1),
  explanation: z.string().default(''),
  topicTag: z.string().default('General'),
});

const quizResponseSchema = z.object({
  title: z.string().min(1).default('BodhaAI Practice Quiz'),
  questions: z.array(quizQuestionSchema).min(1).max(30),
});

const codeIssueSchema = z.object({
  id: z.string().min(1),
  severity: z.enum(['critical', 'high', 'medium', 'low', 'info']).default('medium'),
  category: z.enum(['bug', 'security', 'performance', 'maintainability', 'style']).default('maintainability'),
  title: z.string().min(1),
  lineRange: z.string().default('1'),
  description: z.string().min(1),
  suggestion: z.string().default(''),
});

const codeReviewResponseSchema = z.object({
  summary: z.string().min(1),
  overallScore: z.number().min(0).max(100),
  complexity: z
    .object({
      time: z.string().default('N/A'),
      space: z.string().default('N/A'),
      notes: z.string().default(''),
    })
    .default({ time: 'N/A', space: 'N/A', notes: '' }),
  issues: z.array(codeIssueSchema).default([]),
  refactoredCode: z.string().default(''),
  positiveHighlights: z.array(z.string()).default([]),
});

/**
 * Strips markdown code fences, extracts the outermost JSON object, repairs common
 * trailing commas, and parses JSON cleanly.
 */
function repairAndParseJson(rawText) {
  let cleaned = String(rawText || '').trim();

  // Strip ```json ... ``` fences if model emitted them despite instructions
  cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();

  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  }

  // Repair trailing commas before } or ]
  cleaned = cleaned.replace(/,\s*([}\]])/g, '$1');

  try {
    return JSON.parse(cleaned);
  } catch (err) {
    throw AppError.badGateway(
      `AI provider returned malformed JSON: ${err.message}`,
      'AI_INVALID_JSON'
    );
  }
}

function validateQuizPayload(rawOrObject) {
  const obj = typeof rawOrObject === 'string' ? repairAndParseJson(rawOrObject) : rawOrObject;
  const parsed = quizResponseSchema.safeParse(obj);
  if (!parsed.success) {
    throw AppError.badGateway(
      'AI quiz response failed schema validation',
      'AI_SCHEMA_MISMATCH',
      parsed.error.issues
    );
  }
  return parsed.data;
}

function validateCodeReviewPayload(rawOrObject) {
  const obj = typeof rawOrObject === 'string' ? repairAndParseJson(rawOrObject) : rawOrObject;
  const parsed = codeReviewResponseSchema.safeParse(obj);
  if (!parsed.success) {
    throw AppError.badGateway(
      'AI code review response failed schema validation',
      'AI_SCHEMA_MISMATCH',
      parsed.error.issues
    );
  }
  return parsed.data;
}

module.exports = {
  quizResponseSchema,
  codeReviewResponseSchema,
  repairAndParseJson,
  validateQuizPayload,
  validateCodeReviewPayload,
};
