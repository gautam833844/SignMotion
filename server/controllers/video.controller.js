import { HttpError } from '../middleware/error.middleware.js';
import { removeTempFile } from '../utils/fileCleanup.js';

/**
 * Create controller for POST /api/videos/validate.
 * Inspects the uploaded video with FFprobe and always attempts temp-file cleanup.
 * @param {{ probeVideo: (filePath: string) => Promise<{ duration: number; resolution: { width: number; height: number }; frameRate: number; format: string }> }} deps
 */
export function createValidateVideoController({ probeVideo }) {
  /**
   * @param {import('express').Request} req
   * @param {import('express').Response} res
   */
  return async function validateVideo(req, res) {
    if (!req.file) {
      throw new HttpError(400, 'Video file is required in field "video"');
    }

    try {
      const metadata = await probeVideo(req.file.path);

      return res.status(200).json({
        status: 'success',
        message: 'Video validated successfully',
        duration: metadata.duration,
        fileSize: req.file.size,
        resolution: metadata.resolution,
        frameRate: metadata.frameRate,
        format: metadata.format,
      });
    } finally {
      await removeTempFile(req.file.path);
    }
  };
}

/**
 * Create controller for POST /api/videos/analyze.
 * Runs the shared video analysis pipeline without persisting results to MongoDB
 * and removes the temporary uploaded file in a finally block.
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
 * }} deps
 */
export function createAnalyzeVideoController({ runVideoAnalysis }) {
  /**
   * @param {import('express').Request} req
   * @param {import('express').Response} res
   */
  return async function analyzeVideo(req, res) {
    if (!req.file) {
      throw new HttpError(400, 'Video file is required in field "video"');
    }

    try {
      const result = await runVideoAnalysis({
        filePath: req.file.path,
        fileSize: req.file.size,
        req,
        res,
      });

      return res.status(200).json({
        status: 'success',
        ...result,
      });
    } finally {
      await removeTempFile(req.file.path);
    }
  };
}
