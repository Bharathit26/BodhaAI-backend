const pdfParse = require('pdf-parse');
const AppError = require('../../utils/AppError');

/**
 * Extracts text from a PDF buffer using `pdf-parse@1.1.1`.
 * Enforces plan-specific page limits and detects scanned/image-only PDFs that
 * yield virtually no selectable text.
 */
async function extractPdfText(buffer, { maxPages = 50 } = {}) {
  let parsed;
  try {
    parsed = await pdfParse(buffer);
  } catch (err) {
    throw AppError.unprocessable(
      `Could not parse PDF document: ${err.message}`,
      'PDF_PARSE_FAILED'
    );
  }

  const pageCount = Number(parsed?.numpages) || 1;
  if (pageCount > maxPages) {
    throw AppError.badRequest(
      `PDF has ${pageCount} pages, exceeding your plan limit of ${maxPages} pages.`,
      'PAGE_LIMIT_EXCEEDED',
      { pageCount, maxPages }
    );
  }

  const rawText = String(parsed?.text || '')
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (rawText.length < 20) {
    throw AppError.unprocessable(
      'This PDF appears to be scanned or image-only (no selectable text found). Please upload page images for OCR or paste your notes directly.',
      'SCANNED_OR_EMPTY_PDF',
      { pageCount, extractedLength: rawText.length }
    );
  }

  const wordCount = rawText.split(/\s+/).filter(Boolean).length;

  return {
    text: rawText,
    pageCount,
    wordCount,
    extractionMethod: 'pdf-parse',
    ocrNotice: null,
  };
}

module.exports = {
  extractPdfText,
};
