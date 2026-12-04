const AppError = require('../../utils/AppError');
const { extractPdfText } = require('./pdfExtractor');
const { extractDocxText } = require('./docxExtractor');
const { extractPlainText } = require('./textExtractor');
const { extractImageText } = require('./imageExtractor');

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

async function extractDocumentContent({ buffer, mimeType, fileExtension, originalName, maxPages }) {
  const ext = String(fileExtension || '').toLowerCase();

  if (ext === 'pdf' || mimeType === 'application/pdf') {
    return extractPdfText(buffer, { maxPages });
  }

  if (ext === 'docx' || mimeType === DOCX_MIME) {
    return extractDocxText(buffer);
  }

  if (ext === 'txt' || ext === 'md' || mimeType === 'text/plain' || mimeType === 'text/markdown') {
    return extractPlainText(buffer);
  }

  if (['png', 'jpg', 'jpeg', 'webp'].includes(ext) || String(mimeType).startsWith('image/')) {
    return extractImageText(buffer, { mimeType, originalName });
  }

  throw AppError.badRequest(`Unsupported extraction format: ${ext || mimeType}`, 'UNSUPPORTED_FILE_TYPE');
}

module.exports = {
  extractDocumentContent,
};
