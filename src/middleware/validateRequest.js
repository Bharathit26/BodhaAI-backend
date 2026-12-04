const AppError = require('../utils/AppError');

/**
 * Zod request validation middleware for `body`, `query`, and `params`.
 * Replaces req.body / req.query / req.params with stripped, type-coerced Zod outputs
 * so unexpected fields cannot pollute downstream handlers (mass-assignment defense).
 */
function validateRequest(schemas = {}) {
  return (req, _res, next) => {
    try {
      const issues = [];

      if (schemas.params) {
        const result = schemas.params.safeParse(req.params);
        if (!result.success) {
          issues.push(...formatZodIssues('params', result.error));
        } else {
          req.params = result.data;
        }
      }

      if (schemas.query) {
        const result = schemas.query.safeParse(req.query);
        if (!result.success) {
          issues.push(...formatZodIssues('query', result.error));
        } else {
          req.query = result.data;
        }
      }

      if (schemas.body) {
        const result = schemas.body.safeParse(req.body);
        if (!result.success) {
          issues.push(...formatZodIssues('body', result.error));
        } else {
          req.body = result.data;
        }
      }

      if (issues.length > 0) {
        return next(AppError.badRequest('Request validation failed', 'VALIDATION_ERROR', issues));
      }

      return next();
    } catch (err) {
      return next(err);
    }
  };
}

function formatZodIssues(location, zodError) {
  return zodError.issues.map((issue) => ({
    location,
    path: issue.path.join('.'),
    message: issue.message,
  }));
}

module.exports = {
  validateRequest,
};
