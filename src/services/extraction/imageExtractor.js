const { resolveProvider } = require('../ai/providerResolver');
const geminiProvider = require('../ai/geminiProvider');
const openaiProvider = require('../ai/openaiProvider');

/**
 * Extracts text from study images (`.png`, `.jpg`, `.jpeg`, `.webp`).
 *
 * TRANSPARENCY RULE:
 * - When a live vision provider (Gemini / OpenAI) is active, performs real multimodal OCR.
 * - When running in Demo Mode (no live API key), returns an honest Demo Mode OCR preview
 *   describing the file metadata and prompting the user to review/edit text — NEVER
 *   fabricating fake handwritten or diagram text.
 */
async function extractImageText(buffer, { mimeType, originalName = 'image' } = {}) {
  const resolved = resolveProvider();

  if (resolved.provider === 'gemini') {
    const out = await geminiProvider.extractTextFromImage({
      buffer,
      mimeType,
      model: resolved.model,
    });
    const wordCount = out.text.split(/\s+/).filter(Boolean).length;
    return {
      text: out.text,
      pageCount: 1,
      wordCount,
      extractionMethod: 'gemini-vision-ocr',
      ocrNotice: `Extracted using Gemini Vision (${out.model}). Please review equations or handwriting before generating a quiz.`,
    };
  }

  if (resolved.provider === 'openai') {
    const out = await openaiProvider.extractTextFromImage({
      buffer,
      mimeType,
      model: resolved.model,
    });
    const wordCount = out.text.split(/\s+/).filter(Boolean).length;
    return {
      text: out.text,
      pageCount: 1,
      wordCount,
      extractionMethod: 'openai-vision-ocr',
      ocrNotice: `Extracted using OpenAI Vision (${out.model}). Please review equations or handwriting before generating a quiz.`,
    };
  }

  // Demo Mode: honest preview without inventing unreadable image contents
  const sizeKB = Math.max(1, Math.round(buffer.length / 1024));
  const previewText = [
    `[Demo Mode OCR Preview — No live Vision API key configured]`,
    `File: ${originalName} (${mimeType}, ${sizeKB} KB)`,
    '',
    'Image upload succeeded and your file is stored safely.',
    'Because the server is running in Demo Mode without GEMINI_API_KEY or OPENAI_API_KEY,',
    'live optical character recognition (OCR) was not run and no image text was fabricated.',
    '',
    'Next step: Edit this extracted text panel to paste or type your notes, or configure a live Vision API key.',
  ].join('\n');

  return {
    text: previewText,
    pageCount: 1,
    wordCount: previewText.split(/\s+/).filter(Boolean).length,
    extractionMethod: 'demo-ocr-preview',
    ocrNotice: 'Demo Mode active: live Vision OCR is disabled; no text was invented from the image.',
  };
}

module.exports = {
  extractImageText,
};
