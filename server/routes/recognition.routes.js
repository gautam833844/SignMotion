import { Router } from 'express';

/**
 * Create router for isolated ISL sign recognition endpoints (/api/recognition).
 * @param {{
 *   uploadMiddleware: import('express').RequestHandler;
 *   preValidateRecognitionQuery: import('express').RequestHandler;
 *   getRecognitionStatus: import('express').RequestHandler;
 *   getRecognitionVocabulary: import('express').RequestHandler;
 *   analyzeSignVideo: import('express').RequestHandler;
 *   suggestTrim: import('express').RequestHandler;
 *   listRecognitions: import('express').RequestHandler;
 *   getRecognitionById: import('express').RequestHandler;
 *   updateRecognitionConfirmation: import('express').RequestHandler;
 *   deleteRecognitionById: import('express').RequestHandler;
 * }} deps
 */
export function createRecognitionRouter({
  uploadMiddleware,
  preValidateRecognitionQuery,
  getRecognitionStatus,
  getRecognitionVocabulary,
  analyzeSignVideo,
  suggestTrim,
  listRecognitions,
  getRecognitionById,
  updateRecognitionConfirmation,
  deleteRecognitionById,
}) {
  const router = Router();

  router.get('/status', getRecognitionStatus);
  router.get('/vocabulary', getRecognitionVocabulary);
  router.post('/suggest-trim', uploadMiddleware, suggestTrim);
  router.post('/analyze', preValidateRecognitionQuery, uploadMiddleware, analyzeSignVideo);
  router.get('/records', listRecognitions);
  router.get('/records/:id', getRecognitionById);
  router.patch('/records/:id', updateRecognitionConfirmation);
  router.delete('/records/:id', deleteRecognitionById);

  return router;
}

export default createRecognitionRouter;
