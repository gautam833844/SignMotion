import { Router } from 'express';

/**
 * Create router for video upload validation and motion analysis endpoints.
 * @param {{
 *   uploadMiddleware: import('express').RequestHandler;
 *   validateVideoHandler: import('express').RequestHandler;
 *   analyzeVideoHandler?: import('express').RequestHandler;
 * }} deps
 */
export function createVideoRouter({ uploadMiddleware, validateVideoHandler, analyzeVideoHandler }) {
  const router = Router();

  router.post('/validate', uploadMiddleware, validateVideoHandler);

  if (analyzeVideoHandler) {
    router.post('/analyze', uploadMiddleware, analyzeVideoHandler);
  }

  return router;
}

export default createVideoRouter;
