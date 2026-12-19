import { Router } from 'express';

/**
 * Create router for persisted motion analysis CRUD endpoints (/api/analyses).
 * @param {{
 *   uploadMiddleware: import('express').RequestHandler;
 *   createAnalysis: import('express').RequestHandler;
 *   listAnalyses: import('express').RequestHandler;
 *   getAnalysisById: import('express').RequestHandler;
 *   deleteAnalysisById: import('express').RequestHandler;
 * }} deps
 */
export function createAnalysisRouter({
  uploadMiddleware,
  createAnalysis,
  listAnalyses,
  getAnalysisById,
  deleteAnalysisById,
}) {
  const router = Router();

  router.post('/', uploadMiddleware, createAnalysis);
  router.get('/', listAnalyses);
  router.get('/:id', getAnalysisById);
  router.delete('/:id', deleteAnalysisById);

  return router;
}

export default createAnalysisRouter;
