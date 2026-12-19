import { HttpError } from '../middleware/error.middleware.js';
import { parsePaginationParams } from '../services/analysis.service.js';
import { removeTempFile } from '../utils/fileCleanup.js';

/**
 * Create Express controllers for analysis persistence and history endpoints.
 *
 * @param {{
 *   runVideoAnalysis: (input: {
 *     filePath: string;
 *     fileSize: number;
 *     req: import('express').Request;
 *     res: import('express').Response;
 *   }) => Promise<{
 *     duration: number;
 *     fileSize: number;
 *     resolution: { width: number; height: number };
 *     framesAnalyzed: number;
 *     motionScore: number;
 *     motionTimeline: Array<{ timestamp: number; motionPercentage: number }>;
 *   }>;
 *   analysisService: {
 *     assertDatabaseReady: () => void;
 *     createAnalysis: (data: Record<string, unknown>) => Promise<Record<string, unknown>>;
 *     listAnalyses: (pagination: { page: number; limit: number }) => Promise<{ items: unknown[]; pagination: Record<string, unknown> }>;
 *     getAnalysisById: (id: string) => Promise<Record<string, unknown>>;
 *     deleteAnalysisById: (id: string) => Promise<{ id: string }>;
 *   };
 * }} deps
 */
export function createAnalysisControllers({ runVideoAnalysis, analysisService }) {
  /**
   * POST /api/analyses
   */
  async function createAnalysis(req, res) {
    if (!req.file) {
      throw new HttpError(400, 'Video file is required in field "video"');
    }

    try {
      analysisService.assertDatabaseReady();

      const analysisResult = await runVideoAnalysis({
        filePath: req.file.path,
        fileSize: req.file.size,
        req,
        res,
      });

      const saved = await analysisService.createAnalysis(analysisResult);

      return res.status(201).json({
        status: 'success',
        message: 'Video analyzed and saved successfully',
        data: saved,
      });
    } finally {
      await removeTempFile(req.file.path);
    }
  }

  /**
   * GET /api/analyses
   */
  async function listAnalyses(req, res) {
    const pagination = parsePaginationParams(req.query.page, req.query.limit);
    const result = await analysisService.listAnalyses(pagination);

    return res.status(200).json({
      status: 'success',
      data: result.items,
      pagination: result.pagination,
    });
  }

  /**
   * GET /api/analyses/:id
   */
  async function getAnalysisById(req, res) {
    const record = await analysisService.getAnalysisById(req.params.id);

    return res.status(200).json({
      status: 'success',
      data: record,
    });
  }

  /**
   * DELETE /api/analyses/:id
   */
  async function deleteAnalysisById(req, res) {
    const deleted = await analysisService.deleteAnalysisById(req.params.id);

    return res.status(200).json({
      status: 'success',
      message: 'Analysis record deleted successfully',
      data: deleted,
    });
  }

  return {
    createAnalysis,
    listAnalyses,
    getAnalysisById,
    deleteAnalysisById,
  };
}
