/**
 * Deterministic Demo Mode Provider.
 *
 * Used ONLY when DEMO_MODE=true or DEMO_MODE=auto (with no live API keys configured)
 * or when explicitly requested (`provider: 'demo'`). Never used as a silent fallback
 * when a live provider call fails.
 */

function extractKeyTerms(text) {
  const stopWords = new Set([
    'which', 'their', 'there', 'these', 'those', 'about', 'after', 'before', 'could',
    'would', 'should', 'using', 'based', 'between', 'where', 'while', 'through',
    'other', 'every', 'first', 'second', 'system', 'process', 'within', 'because',
  ]);

  const words = String(text || '')
    .replace(/[^a-zA-Z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 5 && !stopWords.has(w.toLowerCase()));

  const freq = new Map();
  for (const w of words) {
    const key = w.toLowerCase();
    freq.set(key, { word: w, count: (freq.get(key)?.count || 0) + 1 });
  }

  const sorted = Array.from(freq.values())
    .sort((a, b) => b.count - a.count)
    .map((entry) => entry.word);

  return sorted.length > 0 ? sorted : ['Concept', 'Architecture', 'Algorithm', 'Complexity', 'Verification'];
}

function extractSentences(text) {
  return String(text || '')
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 25);
}

function generateQuiz({ studyText, topic = '', difficulty = 'medium', questionCount = 5, questionType = 'mcq' }) {
  const terms = extractKeyTerms(studyText);
  const sentences = extractSentences(studyText);
  const primaryTopic = topic || terms[0] || 'Study Material';

  const questions = [];
  for (let i = 0; i < questionCount; i += 1) {
    const idx = i + 1;
    const term = terms[i % terms.length];
    const distractorA = terms[(i + 1) % terms.length] || 'Latency';
    const distractorB = terms[(i + 2) % terms.length] || 'Throughput';
    const distractorC = terms[(i + 3) % terms.length] || 'Overhead';
    const sentence = sentences[i % Math.max(1, sentences.length)] || `${primaryTopic} emphasizes structured reasoning around ${term}.`;

    let resolvedType = questionType;
    if (questionType === 'mixed') {
      const cycle = ['mcq', 'true_false', 'short_answer'];
      resolvedType = cycle[i % cycle.length];
    }

    if (resolvedType === 'true_false') {
      questions.push({
        id: `q${idx}`,
        type: 'true_false',
        question: `True or False (${difficulty}): According to the study material, "${sentence.slice(0, 140)}" directly involves ${term}.`,
        options: ['True', 'False'],
        correctAnswer: 'True',
        explanation: `Demo Mode verification: "${term}" appears in the referenced section of your study material.`,
        topicTag: primaryTopic,
      });
    } else if (resolvedType === 'short_answer') {
      questions.push({
        id: `q${idx}`,
        type: 'short_answer',
        question: `Identify the key concept from your notes related to: "${sentence.slice(0, 120)}"`,
        options: [],
        correctAnswer: term,
        explanation: `Demo Mode explanation: "${term}" is a central term extracted from the provided passage.`,
        topicTag: primaryTopic,
      });
    } else {
      const options = Array.from(
        new Set([
          `${term} (primary concept in the passage)`,
          `${distractorA} (unrelated side-effect)`,
          `${distractorB} (deprecated fallback)`,
          `${distractorC} (static placeholder)`,
        ])
      );
      while (options.length < 4) {
        options.push(`Alternative concept ${options.length + 1}`);
      }
      questions.push({
        id: `q${idx}`,
        type: 'mcq',
        question: `[${difficulty.toUpperCase()}] Based on your notes on ${primaryTopic}, which concept is directly described by: "${sentence.slice(0, 110)}"?`,
        options,
        correctAnswer: options[0],
        explanation: `Demo Mode explanation: "${term}" is directly referenced in the source text (${sentence.slice(0, 90)}).`,
        topicTag: primaryTopic,
      });
    }
  }

  return {
    title: `${primaryTopic} — Practice Quiz (Demo Mode)`,
    questions,
  };
}

function reviewCode({ language, code, focusArea = 'all', image = null }) {
  const source = String(code || '').trim();
  const hasImage = Boolean(image && image.buffer);
  const isScreenshotOnly = hasImage && !source;
  const lines = source ? source.split('\n') : [];
  const issues = [];

  if (source) {
    if (/eval\s*\(|new Function\s*\(/.test(source)) {
      issues.push({
        id: `issue-${issues.length + 1}`,
        severity: 'critical',
        category: 'security',
        title: 'Dynamic code execution detected (eval / Function)',
        lineRange: '1-' + lines.length,
        description: 'Using eval() or new Function() enables arbitrary code execution if any user input reaches it.',
        suggestion: 'Replace dynamic evaluation with explicit parsing (e.g., JSON.parse) or a safe lookup map.',
      });
    }

    if (/(SELECT|INSERT|UPDATE|DELETE)\s+.*(\$\{|"\s*\+|'\s*\+)/i.test(source)) {
      issues.push({
        id: `issue-${issues.length + 1}`,
        severity: 'high',
        category: 'security',
        title: 'Potential SQL Injection via string interpolation',
        lineRange: '1-' + lines.length,
        description: 'Interpolating user variables directly into SQL statements allows attackers to manipulate query logic.',
        suggestion: 'Use parameterized queries or prepared statements provided by your database driver.',
      });
    }

    if (/(password|secret|api_?key|token)\s*[:=]\s*['"][^'"]{6,}['"]/i.test(source)) {
      issues.push({
        id: `issue-${issues.length + 1}`,
        severity: 'critical',
        category: 'security',
        title: 'Potential hardcoded credential or secret',
        lineRange: '1-' + lines.length,
        description: 'Hardcoding API keys or passwords inside source code risks credential exposure in version control.',
        suggestion: 'Move secrets into environment variables (process.env) and keep .env out of git.',
      });
    }

    if (/innerHTML\s*=/.test(source)) {
      issues.push({
        id: `issue-${issues.length + 1}`,
        severity: 'high',
        category: 'security',
        title: 'Unsafe DOM sink (innerHTML) may allow XSS',
        lineRange: '1-' + lines.length,
        description: 'Assigning untrusted strings to innerHTML can execute injected scripts.',
        suggestion: 'Use textContent or sanitize HTML before rendering.',
      });
    }

    if (/\bvar\s+[a-zA-Z_$]/.test(source)) {
      issues.push({
        id: `issue-${issues.length + 1}`,
        severity: 'low',
        category: 'maintainability',
        title: 'Function-scoped `var` declaration',
        lineRange: '1-' + lines.length,
        description: '`var` is hoisted and ignores block scope, which can lead to subtle shadowing bugs.',
        suggestion: 'Prefer `const` by default and `let` when reassignment is required.',
      });
    }

    if (/console\.(log|debug)\s*\(/.test(source)) {
      issues.push({
        id: `issue-${issues.length + 1}`,
        severity: 'info',
        category: 'style',
        title: 'Debug console statement left in code',
        lineRange: '1-' + lines.length,
        description: 'Unstructured console output can leak internal state or clutter production logs.',
        suggestion: 'Remove debug statements or route through a structured logger that redacts secrets.',
      });
    }

    const nestedLoops = (source.match(/\b(for|while)\s*\(/g) || []).length >= 2;
    if (nestedLoops) {
      issues.push({
        id: `issue-${issues.length + 1}`,
        severity: 'medium',
        category: 'performance',
        title: 'Multiple loops detected — verify quadratic time complexity',
        lineRange: '1-' + lines.length,
        description: 'Nested iteration over large collections can degrade to O(n^2) latency.',
        suggestion: 'Consider indexing lookups with a Map or Set to achieve O(n) time complexity.',
      });
    }
  }

  if (hasImage) {
    issues.push({
      id: `issue-${issues.length + 1}`,
      severity: 'info',
      category: 'maintainability',
      title: `Screenshot inspection (${image.originalName || 'code-screenshot'})`,
      lineRange: '1-1',
      description: `Demo Mode received screenshot "${image.originalName || 'image'}" (${image.mimeType}). In live Gemini or OpenAI mode, multimodal vision inspects the code directly; line numbers are approximate.`,
      suggestion: 'Configure GEMINI_API_KEY or OPENAI_API_KEY in backend/.env for full multimodal OCR code review, or paste code text alongside the screenshot.',
    });
  }

  if (issues.length === 0) {
    issues.push({
      id: 'issue-1',
      severity: 'info',
      category: 'maintainability',
      title: 'Add explicit boundary & null-input assertions',
      lineRange: '1-' + Math.max(1, lines.length),
      description: `Demo Mode static scan found no obvious security hazards in this ${language} snippet (focus: ${focusArea}).`,
      suggestion: 'Ensure unit tests cover empty inputs, invalid types, and error paths.',
    });
  }

  const penalty = issues.reduce((acc, issue) => {
    const weights = { critical: 25, high: 15, medium: 10, low: 5, info: 2 };
    return acc + (weights[issue.severity] || 5);
  }, 0);
  const overallScore = Math.max(25, Math.min(98, 100 - penalty));
  const nestedLoops = (source.match(/\b(for|while)\s*\(/g) || []).length >= 2;

  return {
    summary: isScreenshotOnly
      ? `Demo Mode processed attached code screenshot "${image.originalName || 'image'}" (${image.mimeType}) for ${language} (${focusArea}). Findings are approximate until live vision OCR is enabled.`
      : `Demo Mode static analysis of ${lines.length} line(s) of ${language} (focus: ${focusArea}) identified ${issues.length} actionable observation(s).`,
    overallScore,
    complexity: {
      time: source ? (nestedLoops ? 'O(n^2) estimated (multiple loops)' : 'O(n) estimated') : 'N/A (screenshot-only)',
      space: source ? 'O(n) estimated' : 'N/A (screenshot-only)',
      notes: 'Complexity estimated deterministically in Demo Mode without executing user code.',
    },
    issues,
    refactoredCode: source
      ? source.replace(/\bvar\s+/g, 'const ').trim()
      : '// Configure GEMINI_API_KEY or OPENAI_API_KEY to generate OCR-based refactored code from screenshots.',
    positiveHighlights: isScreenshotOnly
      ? ['Screenshot validated via magic-byte inspection and stored safely outside MongoDB.']
      : [
          `Submitted ${lines.length} lines of ${language} code for structured ${focusArea} review.`,
          'Reviewed safely without executing untrusted user code on the server.',
        ],
  };
}

module.exports = {
  generateQuiz,
  reviewCode,
};
