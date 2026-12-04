const { ZodError } = require('zod');
const AppError = require('../utils/AppError');
const env = require('../config/env');
const logger = require('../utils/logger');
const { sendError } = require('../utils/responseFormatter');

function notFoundHandler(req, _res, next) {
  next(AppError.notFound(`Route ${req.method} ${req.originalUrl} not found`, 'ROUTE_NOT_FOUND'));
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, _next) {
  if (err instanceof AppError) {
    return sendError(res, err.statusCode, err.code, err.message, err.details);
  }

  if (err instanceof ZodError) {
    const details = err.issues.map((i) => ({
      path: i.path.join('.'),
      message: i.message,
    }));
    return sendError(res, 400, 'VALIDATION_ERROR', 'Validation failed', details);
  }

  if (err && err.type === 'entity.parse.failed') {
    return sendError(res, 400, 'INVALID_JSON', 'Malformed JSON request body');
  }

  if (err && err.name === 'CastError') {
    return sendError(res, 400, 'INVALID_ID', `Invalid identifier for ${err.path || 'resource'}`);
  }

  if (err && err.code === 11000) {
    return sendError(res, 409, 'DUPLICATE_RESOURCE', 'A resource with that unique value already exists');
  }

  logger.error('Unhandled server error', {
    method: req.method,
    path: req.originalUrl,
    error: err,
  });

  const message = env.IS_PRODUCTION
    ? 'An unexpected internal server error occurred'
    : err.message || 'Internal server error';

  return sendError(res, 500, 'INTERNAL_ERROR', message);
}

module.exports = {
  notFoundHandler,
  errorHandler,
};
