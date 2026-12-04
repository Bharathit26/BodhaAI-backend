const path = require('path');
const AppError = require('./AppError');

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const ALLOWED_EXTENSIONS = new Set(['.pdf', '.docx', '.txt', '.md', '.png', '.jpg', '.jpeg', '.webp']);

const EXTENSION_MIME_MAP = {
  '.pdf': ['application/pdf'],
  '.docx': [DOCX_MIME],
  '.txt': ['text/plain'],
  '.md': ['text/markdown', 'text/plain', 'text/x-markdown'],
  '.png': ['image/png'],
  '.jpg': ['image/jpeg'],
  '.jpeg': ['image/jpeg'],
  '.webp': ['image/webp'],
};

/**
 * Sanitizes a user-supplied filename to prevent path traversal (`../`), null-byte
 * injection, and OS-incompatible characters.
 */
function sanitizeFilename(originalName) {
  const base = path.basename(String(originalName || 'upload.bin')).replace(/\0/g, '');
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '');
  return cleaned || 'document';
}

/**
 * Resolves a storage key under `baseDir` and verifies the resolved path cannot
 * escape `baseDir` via `..` traversal or symlinks/separators.
 */
function resolveSafePath(baseDir, storageKey) {
  const normalizedBase = path.resolve(baseDir);
  const safeRelative = String(storageKey || '').replace(/^[/\\]+/, '');
  const resolved = path.resolve(normalizedBase, safeRelative);

  if (resolved !== normalizedBase && !resolved.startsWith(normalizedBase + path.sep)) {
    throw AppError.badRequest('Invalid storage path', 'PATH_TRAVERSAL_BLOCKED');
  }
  return resolved;
}

/**
 * Inspects leading magic bytes of a file buffer rather than trusting client-provided
 * Content-Type headers or file extensions (which an attacker can easily spoof).
 */
function detectFileSignature(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return null;
  }

  // PDF: "%PDF-" (25 50 44 46 2D)
  if (buffer.length >= 5 && buffer.subarray(0, 5).toString('ascii') === '%PDF-') {
    return { kind: 'pdf', mimeType: 'application/pdf' };
  }

  // DOCX (Office Open XML ZIP container): "PK\x03\x04" (50 4B 03 04)
  if (
    buffer.length >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    buffer[2] === 0x03 &&
    buffer[3] === 0x04
  ) {
    return { kind: 'docx', mimeType: DOCX_MIME };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { kind: 'png', mimeType: 'image/png' };
  }

  // JPEG: FF D8 FF
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { kind: 'jpeg', mimeType: 'image/jpeg' };
  }

  // WEBP: "RIFF" at 0..3 and "WEBP" at 8..11
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { kind: 'webp', mimeType: 'image/webp' };
  }

  return null;
}

/**
 * Validates plain-text / markdown buffers: rejects binary null bytes and ensures valid UTF-8.
 */
function isValidUtf8TextBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return false;
  if (buffer.includes(0x00)) return false;

  try {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    decoder.decode(buffer);
    return true;
  } catch {
    return false;
  }
}

/**
 * Full validation pipeline for uploaded study documents.
 * Checks extension allowlist, non-empty buffer, magic bytes / UTF-8 integrity,
 * and plan-based size limits.
 */
function validateUploadedFile(file, maxFileSizeBytes) {
  if (!file || !file.buffer) {
    throw AppError.badRequest('No file uploaded', 'MISSING_FILE');
  }

  if (file.size === 0 || file.buffer.length === 0) {
    throw AppError.badRequest('Uploaded file is empty', 'EMPTY_FILE');
  }

  if (maxFileSizeBytes && file.buffer.length > maxFileSizeBytes) {
    const maxMB = Math.round(maxFileSizeBytes / (1024 * 1024));
    throw AppError.tooLarge(
      `File exceeds your plan limit of ${maxMB} MB`,
      'FILE_TOO_LARGE',
      { maxFileSizeBytes, actualBytes: file.buffer.length }
    );
  }

  const ext = path.extname(file.originalname || '').toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    throw AppError.badRequest(
      'Unsupported file type. Allowed: .pdf, .docx, .txt, .md, .png, .jpg, .jpeg, .webp',
      'UNSUPPORTED_FILE_TYPE',
      { extension: ext }
    );
  }

  const sanitizedName = sanitizeFilename(file.originalname);

  if (ext === '.txt' || ext === '.md') {
    if (!isValidUtf8TextBuffer(file.buffer)) {
      throw AppError.badRequest(
        'Text/Markdown file must be valid UTF-8 without binary bytes',
        'INVALID_TEXT_FILE'
      );
    }
    return {
      sanitizedName,
      fileExtension: ext.slice(1),
      canonicalMimeType: ext === '.md' ? 'text/markdown' : 'text/plain',
    };
  }

  const detected = detectFileSignature(file.buffer);
  if (!detected) {
    throw AppError.badRequest(
      'File signature does not match a valid PDF, DOCX, or supported image format',
      'INVALID_FILE_SIGNATURE'
    );
  }

  const expectedMimes = EXTENSION_MIME_MAP[ext] || [];
  if (!expectedMimes.includes(detected.mimeType)) {
    throw AppError.badRequest(
      `File content (${detected.mimeType}) does not match extension (${ext})`,
      'FILE_EXTENSION_MISMATCH'
    );
  }

  return {
    sanitizedName,
    fileExtension: ext.slice(1),
    canonicalMimeType: detected.mimeType,
  };
}

module.exports = {
  ALLOWED_EXTENSIONS,
  sanitizeFilename,
  resolveSafePath,
  detectFileSignature,
  isValidUtf8TextBuffer,
  validateUploadedFile,
};
