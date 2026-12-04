const multer = require('multer');
const AppError = require('../utils/AppError');

const HARD_MAX_UPLOAD_BYTES = 15 * 1024 * 1024; // 15 MB hard cap across all plans

/**
 * Multer memory-storage upload middleware.
 *
 * WHY MEMORY STORAGE + 15MB CAP:
 * - Keeping files in a bounded 15MB memory buffer prevents writing untrusted/unvalidated
 *   bytes to disk before magic-byte and plan-limit validation completes.
 * - Plan-specific limits (Free: 5 MB, Student Pro / Premium: 15 MB) are enforced
 *   right after parsing in the document controller -> returning 413 FILE_TOO_LARGE.
 */
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: HARD_MAX_UPLOAD_BYTES,
    files: 1,
  },
});

function handleMulterError(err, next) {
  if (!err) return next();
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return next(
        AppError.tooLarge(
          'Uploaded file exceeds the maximum allowed 15 MB upload limit',
          'FILE_TOO_LARGE',
          { maxFileSizeBytes: HARD_MAX_UPLOAD_BYTES }
        )
      );
    }
    return next(AppError.badRequest(err.message, 'UPLOAD_ERROR'));
  }
  return next(err);
}

function uploadSingleFile(fieldName = 'file') {
  const middleware = upload.single(fieldName);
  return (req, res, next) => {
    middleware(req, res, (err) => handleMulterError(err, next));
  };
}

function uploadOptionalMultipart(fieldNames = ['screenshot', 'image']) {
  const middleware = upload.fields(fieldNames.map((name) => ({ name, maxCount: 1 })));
  return (req, res, next) => {
    if (!req.is('multipart/form-data')) {
      return next();
    }
    middleware(req, res, (err) => {
      if (!err && req.files) {
        for (const name of fieldNames) {
          if (Array.isArray(req.files[name]) && req.files[name][0]) {
            req.file = req.files[name][0];
            break;
          }
        }
      }
      return handleMulterError(err, next);
    });
  };
}

module.exports = {
  HARD_MAX_UPLOAD_BYTES,
  uploadSingleFile,
  uploadOptionalMultipart,
};
