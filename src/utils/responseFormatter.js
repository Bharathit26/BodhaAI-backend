/**
 * Standardized API response envelope helpers.
 * All endpoints return either:
 *   { success: true, data: ... }
 * or:
 *   { success: false, error: { code, message, details } }
 */

function sendSuccess(res, data = {}, statusCode = 200) {
  return res.status(statusCode).json({
    success: true,
    data,
  });
}

function sendError(res, statusCode = 500, code = 'INTERNAL_ERROR', message = 'An unexpected error occurred', details = null) {
  return res.status(statusCode).json({
    success: false,
    error: {
      code,
      message,
      details,
    },
  });
}

module.exports = {
  sendSuccess,
  sendError,
};
