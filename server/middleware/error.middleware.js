/**
 * Operational HTTP error class for predictable JSON error responses.
 */
export class HttpError extends Error {
  /**
   * @param {number} statusCode
   * @param {string} message
   */
  constructor(statusCode, message) {
    super(message);
    this.name = 'HttpError';
    this.statusCode = statusCode;
  }
}

/**
 * Centralized 404 handler for unmatched routes.
 * Uses a generic message so request paths are not reflected in responses.
 * @param {import('express').Request} _req
 * @param {import('express').Response} _res
 * @param {import('express').NextFunction} next
 */
export function notFoundHandler(_req, _res, next) {
  next(new HttpError(404, 'Route not found'));
}

/**
 * Create Express 5 error-handling middleware that formats consistent JSON errors
 * without leaking stack traces or internal details.
 */
export function createErrorHandler() {
  /**
   * @param {unknown} err
   * @param {import('express').Request} _req
   * @param {import('express').Response} res
   * @param {import('express').NextFunction} next
   */
  return function errorHandler(err, _req, res, next) {
    if (res.headersSent) {
      return next(err);
    }

    const errorObj = err !== null && typeof err === 'object' ? err : null;

    // Detect malformed JSON bodies rejected by express.json() / body-parser.
    if (
      errorObj instanceof SyntaxError &&
      (errorObj.status === 400 || errorObj.statusCode === 400) &&
      ('body' in errorObj || errorObj.type === 'entity.parse.failed')
    ) {
      return res.status(400).json({
        status: 'error',
        message: 'Invalid JSON payload',
      });
    }

    if (
      errorObj &&
      (errorObj.type === 'entity.too.large' || errorObj.status === 413 || errorObj.statusCode === 413)
    ) {
      return res.status(413).json({
        status: 'error',
        message: 'Request payload too large',
      });
    }

    const rawStatus = errorObj
      ? Number.isInteger(errorObj.statusCode)
        ? errorObj.statusCode
        : Number.isInteger(errorObj.status)
          ? errorObj.status
          : 500
      : 500;

    const statusCode = rawStatus >= 400 && rawStatus < 600 ? rawStatus : 500;

    if (statusCode >= 500) {
      console.error('[SignMotion Server Error]', err);
      const safeMessage =
        errorObj instanceof HttpError &&
        statusCode !== 500 &&
        typeof errorObj.message === 'string' &&
        errorObj.message.trim()
          ? errorObj.message
          : 'Internal server error';

      return res.status(statusCode).json({
        status: 'error',
        message: safeMessage,
      });
    }

    const message =
      errorObj instanceof HttpError && typeof errorObj.message === 'string' && errorObj.message.trim()
        ? errorObj.message
        : 'Request failed';

    return res.status(statusCode).json({
      status: 'error',
      message,
    });
  };
}
