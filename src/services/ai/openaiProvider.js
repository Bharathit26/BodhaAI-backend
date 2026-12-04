const env = require('../../config/env');
const AppError = require('../../utils/AppError');

/**
 * OpenAI-compatible Chat Completions Provider using native `fetch`.
 */
async function generateText({ systemPrompt, userPrompt, image = null, model = env.OPENAI_MODEL, expectJson = true }) {
  const url = `${env.OPENAI_BASE_URL}/chat/completions`;

  const userContent =
    image && image.buffer && image.mimeType
      ? [
          { type: 'text', text: userPrompt },
          {
            type: 'image_url',
            image_url: { url: `data:${image.mimeType};base64,${image.buffer.toString('base64')}` },
          },
        ]
      : userPrompt;

  const body = {
    model,
    temperature: 0.3,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userContent },
    ],
    ...(expectJson ? { response_format: { type: 'json_object' } } : {}),
  };

  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${env.OPENAI_API_KEY}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(env.LLM_TIMEOUT_MS),
    });
  } catch (err) {
    if (err.name === 'TimeoutError' || err.name === 'AbortError') {
      throw new AppError(504, 'AI_PROVIDER_TIMEOUT', 'OpenAI request timed out');
    }
    throw AppError.badGateway(`OpenAI network error: ${err.message}`, 'AI_PROVIDER_ERROR');
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const apiMessage = data?.error?.message || `OpenAI API returned HTTP ${response.status}`;
    throw AppError.badGateway(apiMessage, 'AI_PROVIDER_ERROR', { status: response.status });
  }

  const text = data?.choices?.[0]?.message?.content || '';
  if (!text.trim()) {
    throw AppError.badGateway('OpenAI returned an empty response', 'AI_EMPTY_RESPONSE');
  }

  return {
    rawText: text,
    usage: data?.usage || null,
  };
}

/**
 * Multimodal image OCR via OpenAI `image_url` data URI.
 */
async function extractTextFromImage({ buffer, mimeType, model = env.OPENAI_MODEL }) {
  const url = `${env.OPENAI_BASE_URL}/chat/completions`;
  const dataUri = `data:${mimeType};base64,${buffer.toString('base64')}`;

  const body = {
    model,
    temperature: 0.1,
    messages: [
      {
        role: 'user',
        content: [
          {
            type: 'text',
            text: 'Extract all legible text, formulas, and study notes from this image accurately. Do not invent unreadable text. Return plain text only.',
          },
          {
            type: 'image_url',
            image_url: { url: dataUri },
          },
        ],
      },
    ],
  };

  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${env.OPENAI_API_KEY}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(env.LLM_TIMEOUT_MS),
    });
  } catch (err) {
    if (err.name === 'TimeoutError' || err.name === 'AbortError') {
      throw new AppError(504, 'AI_PROVIDER_TIMEOUT', 'OpenAI OCR request timed out');
    }
    throw AppError.badGateway(`OpenAI OCR network error: ${err.message}`, 'AI_PROVIDER_ERROR');
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const apiMessage = data?.error?.message || `OpenAI OCR returned HTTP ${response.status}`;
    throw AppError.badGateway(apiMessage, 'AI_PROVIDER_ERROR', { status: response.status });
  }

  const text = data?.choices?.[0]?.message?.content || '';
  if (!text.trim()) {
    throw AppError.unprocessable('No readable text could be extracted from the image', 'OCR_EMPTY');
  }

  return { text: text.trim(), model };
}

module.exports = {
  generateText,
  extractTextFromImage,
};
