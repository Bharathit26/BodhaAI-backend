const env = require('../../config/env');
const AppError = require('../../utils/AppError');

/**
 * Resolves which AI provider (`gemini` | `openai` | `demo`) should handle a request.
 *
 * STRICT NO-SILENT-FALLBACK POLICY:
 * - If a caller explicitly requests `gemini` or `openai` without its API key configured,
 *   we fail loudly (`503 AI_PROVIDER_UNAVAILABLE`) instead of pretending it ran live.
 * - If `DEMO_MODE=false`, Demo Mode is disabled and live keys are strictly required.
 * - When `DEMO_MODE=true`, or `DEMO_MODE=auto` with no live API keys configured and no
 *   explicit live provider override, Demo Mode is selected transparently.
 * - Once a live provider is selected, `llmService.js` NEVER silently falls back to
 *   Demo Mode if the upstream API fails — it throws an error and refunds credits.
 */
function resolveProvider({ requestedProvider } = {}) {
  const requested = requestedProvider ? String(requestedProvider).trim().toLowerCase() : null;
  const hasGemini = Boolean(env.GEMINI_API_KEY);
  const hasOpenAI = Boolean(env.OPENAI_API_KEY);

  if (requested === 'demo') {
    if (env.DEMO_MODE === 'false') {
      throw AppError.serviceUnavailable(
        'Demo Mode is disabled by server configuration (DEMO_MODE=false).',
        'DEMO_MODE_DISABLED'
      );
    }
    return { provider: 'demo', model: 'bodha-demo-v1', demoMode: true };
  }

  if (requested === 'gemini') {
    if (!hasGemini) {
      throw AppError.serviceUnavailable(
        'Gemini API key is not configured on the server.',
        'AI_PROVIDER_UNAVAILABLE'
      );
    }
    return { provider: 'gemini', model: env.GEMINI_MODEL, demoMode: false };
  }

  if (requested === 'openai') {
    if (!hasOpenAI) {
      throw AppError.serviceUnavailable(
        'OpenAI API key is not configured on the server.',
        'AI_PROVIDER_UNAVAILABLE'
      );
    }
    return { provider: 'openai', model: env.OPENAI_MODEL, demoMode: false };
  }

  // No explicit provider requested -> consult DEMO_MODE & DEFAULT_AI_PROVIDER
  if (env.DEMO_MODE === 'true') {
    return { provider: 'demo', model: 'bodha-demo-v1', demoMode: true };
  }

  const preferred = env.DEFAULT_AI_PROVIDER;
  if (preferred === 'gemini' && hasGemini) {
    return { provider: 'gemini', model: env.GEMINI_MODEL, demoMode: false };
  }
  if (preferred === 'openai' && hasOpenAI) {
    return { provider: 'openai', model: env.OPENAI_MODEL, demoMode: false };
  }

  // Fallback between configured live keys when preferred key isn't set
  if (hasGemini) {
    return { provider: 'gemini', model: env.GEMINI_MODEL, demoMode: false };
  }
  if (hasOpenAI) {
    return { provider: 'openai', model: env.OPENAI_MODEL, demoMode: false };
  }

  if (env.DEMO_MODE === 'false') {
    throw AppError.serviceUnavailable(
      'No live AI provider API keys configured and DEMO_MODE is disabled.',
      'AI_PROVIDER_UNAVAILABLE'
    );
  }

  return { provider: 'demo', model: 'bodha-demo-v1', demoMode: true };
}

function getAIReadiness() {
  const hasGemini = Boolean(env.GEMINI_API_KEY);
  const hasOpenAI = Boolean(env.OPENAI_API_KEY);
  let activeDefault = 'demo';
  try {
    activeDefault = resolveProvider().provider;
  } catch {
    activeDefault = 'unavailable';
  }
  return {
    defaultProvider: env.DEFAULT_AI_PROVIDER,
    demoModeSetting: env.DEMO_MODE,
    activeDefault,
    providers: {
      gemini: { configured: hasGemini, model: env.GEMINI_MODEL },
      openai: { configured: hasOpenAI, model: env.OPENAI_MODEL },
      demo: { enabled: env.DEMO_MODE !== 'false' },
    },
  };
}

module.exports = {
  resolveProvider,
  getAIReadiness,
};
