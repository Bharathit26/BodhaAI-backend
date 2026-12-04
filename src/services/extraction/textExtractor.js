const AppError = require('../../utils/AppError');

/**
 * Extracts normalized plain text from `.txt` and `.md` UTF-8 buffers.
 */
async function extractPlainText(buffer) {
  const rawText = buffer
    .toString('utf8')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (!rawText) {
    throw AppError.unprocessable('Text document contains no readable content.', 'EMPTY_TEXT_DOCUMENT');
  }

  const wordCount = rawText.split(/\s+/).filter(Boolean).length;
  const pageCount = Math.max(1, Math.ceil(wordCount / 300));

  return {
    text: rawText,
    pageCount,
    wordCount,
    extractionMethod: 'utf8-text',
    ocrNotice: null,
  };
}

module.exports = {
  extractPlainText,
};
