const env = require('../../config/env');
const AppError = require('../../utils/AppError');

/**
 * Google Gemini REST Provider using native `fetch`.
 *
 * SECURITY:
 * - Passes the API key via the `x-goog-api-key` HTTP header rather than `?key=...`
 *   in the URL so reverse proxies, access logs, and error messages never record the key.
 */
async function generateText({ systemPrompt, userPrompt, image = null, model = env.GEMINI_MODEL, expectJson = true }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

  const userParts = [{ text: userPrompt }];
  if (image && image.buffer && image.mimeType) {
    userParts.push({
      inlineData: {
        mimeType: image.mimeType,
        data: image.buffer.toString('base64'),
      },
    });
  }

  const body = {
    systemInstruction: {
      parts: [{ text: systemPrompt }],
    },
    contents: [
      {
        role: 'user',
        parts: userParts,
      },
    ],
    generationConfig: {
      temperature: 0.3,
      ...(expectJson ? { responseMimeType: 'application/json' } : {}),
    },
  };

  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': env.GEMINI_API_KEY,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(env.LLM_TIMEOUT_MS),
    });
  } catch (err) {
    if (err.name === 'TimeoutError' || err.name === 'AbortError') {
      throw new AppError(504, 'AI_PROVIDER_TIMEOUT', 'Gemini request timed out');
    }
    throw AppError.badGateway(`Gemini network error: ${err.message}`, 'AI_PROVIDER_ERROR');
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const apiMessage = data?.error?.message || `Gemini API returned HTTP ${response.status}`;
    throw AppError.badGateway(apiMessage, 'AI_PROVIDER_ERROR', { status: response.status });
  }

  const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  if (!text.trim()) {
    throw AppError.badGateway('Gemini returned an empty response', 'AI_EMPTY_RESPONSE');
  }

  return {
    rawText: text,
    usage: data?.usageMetadata || null,
  };
}

/**
 * Multimodal image OCR via Gemini `inlineData`.
 */
async function extractTextFromImage({ buffer, mimeType, model = env.GEMINI_MODEL }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

  const body = {
    contents: [
      {
        role: 'user',
        parts: [
          {
            text: 'Extract all legible text, formulas, and study notes from this image accurately. Preserve headings and lists. Do not invent text that is not visible; if parts are unreadable, note "[unreadable]". Return plain text only.',
          },
          {
            inlineData: {
              mimeType,
              data: buffer.toString('base64'),
            },
          },
        ],
      },
    ],
    generationConfig: {
      temperature: 0.1,
    },
  };

  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': env.GEMINI_API_KEY,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(env.LLM_TIMEOUT_MS),
    });
  } catch (err) {
    if (err.name === 'TimeoutError' || err.name === 'AbortError') {
      throw new AppError(504, 'AI_PROVIDER_TIMEOUT', 'Gemini OCR request timed out');
    }
    throw AppError.badGateway(`Gemini OCR network error: ${err.message}`, 'AI_PROVIDER_ERROR');
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const apiMessage = data?.error?.message || `Gemini OCR returned HTTP ${response.status}`;
    throw AppError.badGateway(apiMessage, 'AI_PROVIDER_ERROR', { status: response.status });
  }

  const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  if (!text.trim()) {
    throw AppError.unprocessable('No readable text could be extracted from the image', 'OCR_EMPTY');
  }

  return { text: text.trim(), model };
}

module.exports = {
  generateText,
  extractTextFromImage,
};
