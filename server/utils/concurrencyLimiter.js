import { HttpError } from '../middleware/error.middleware.js';

/**
 * Create a lightweight concurrency limiter for heavy CPU/FFmpeg operations.
 * @param {number} [maxConcurrent=2]
 */
export function createConcurrencyLimiter(maxConcurrent = 2) {
  if (!Number.isInteger(maxConcurrent) || maxConcurrent < 1) {
    throw new Error('maxConcurrent must be a positive integer');
  }

  let active = 0;

  return {
    acquire() {
      if (active >= maxConcurrent) {
        throw new HttpError(503, 'Server is busy processing other videos; please try again shortly');
      }

      active += 1;
      let released = false;

      return () => {
        if (!released) {
          released = true;
          active = Math.max(0, active - 1);
        }
      };
    },
    get activeCount() {
      return active;
    },
  };
}
