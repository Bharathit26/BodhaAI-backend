const mammoth = require('mammoth');
const AppError = require('../../utils/AppError');

/**
 * Extracts readable plain text from a `.docx` (Office Open XML) buffer using `mammoth`.
 * Estimates page count (~400 words per page) since `.docx` stores flow layout rather than
 * fixed pages.
 */
async function extractDocxText(buffer) {
  let result;
  try {
    result = await mammoth.extractRawText({ buffer });
  } catch (err) {
    throw AppError.unprocessable(
      `Could not parse DOCX document: ${err.message}`,
      'DOCX_PARSE_FAILED'
    );
  }

  const rawText = String(result?.value || '')
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (rawText.length < 1) {
    throw AppError.unprocessable(
      'Uploaded DOCX document contains no readable text.',
      'EMPTY_DOCX_DOCUMENT'
    );
  }

  const wordCount = rawText.split(/\s+/).filter(Boolean).length;
  const pageCount = Math.max(1, Math.ceil(wordCount / 400));

  return {
    text: rawText,
    pageCount,
    wordCount,
    extractionMethod: 'docx-mammoth',
    ocrNotice: null,
  };
}

module.exports = {
  extractDocxText,
};
