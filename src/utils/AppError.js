/**
 * Operational application error carrying HTTP status, machine-readable code,
 * human-readable message, and optional structured details.
 *
 * Separating operational errors (invalid input, insufficient credits, unauthorized)
 * from unexpected programmer bugs allows errorHandler.js to return clean JSON errors
 * without leaking stack traces.
 */
class AppError extends Error {
  constructor(statusCode, code, message, details = null) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    this.isOperational = true;
    Error.captureStackTrace(this, this.constructor);
  }

  static badRequest(message, code = 'BAD_REQUEST', details = null) {
    return new AppError(400, code, message, details);
  }

  static unauthorized(message = 'Authentication required', code = 'UNAUTHENTICATED', details = null) {
    return new AppError(401, code, message, details);
  }

  static paymentRequired(message = 'Insufficient credits', code = 'INSUFFICIENT_CREDITS', details = null) {
    return new AppError(402, code, message, details);
  }

  static forbidden(message = 'You do not have permission to access this resource', code = 'FORBIDDEN', details = null) {
    return new AppError(403, code, message, details);
  }

  static notFound(message = 'Resource not found', code = 'NOT_FOUND', details = null) {
    return new AppError(404, code, message, details);
  }

  static conflict(message = 'Resource conflict', code = 'CONFLICT', details = null) {
    return new AppError(409, code, message, details);
  }

  static tooLarge(message = 'File exceeds allowed size limit', code = 'FILE_TOO_LARGE', details = null) {
    return new AppError(413, code, message, details);
  }

  static unprocessable(message, code = 'UNPROCESSABLE_ENTITY', details = null) {
    return new AppError(422, code, message, details);
  }

  static tooManyRequests(message = 'Too many requests', code = 'RATE_LIMITED', details = null) {
    return new AppError(429, code, message, details);
  }

  static badGateway(message = 'Upstream AI provider failed', code = 'AI_PROVIDER_ERROR', details = null) {
    return new AppError(502, code, message, details);
  }

  static serviceUnavailable(message = 'Service temporarily unavailable', code = 'SERVICE_UNAVAILABLE', details = null) {
    return new AppError(503, code, message, details);
  }
}

module.exports = AppError;
