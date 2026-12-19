import cors from 'cors';
import express from 'express';
import { isDatabaseReady } from './config/database.js';
import { env } from './config/env.js';
import { createAnalysisControllers } from './controllers/analysis.controller.js';
import { createRecognitionControllers } from './controllers/recognition.controller.js';
import {
  createAnalyzeVideoController,
  createValidateVideoController,
} from './controllers/video.controller.js';
import { createErrorHandler, notFoundHandler } from './middleware/error.middleware.js';
import { createUploadVideoMiddleware } from './middleware/upload.middleware.js';
import { createAnalysisRouter } from './routes/analysis.routes.js';
import { createHealthRouter } from './routes/health.routes.js';
import { createRecognitionRouter } from './routes/recognition.routes.js';
import { createVideoRouter } from './routes/video.routes.js';
import { createAnalysisService } from './services/analysis.service.js';
import { extractGrayscaleFrames } from './services/frameExtractor.service.js';
import { analyzeGrayscaleMotion } from './services/motionAnalysis.service.js';
import { createRecognitionService } from './services/recognition.service.js';
import { createRecognitionWorker } from './services/recognitionWorker.service.js';
import {
  DEFAULT_TRIM_CONFIG,
  createTrimSuggestionService,
} from './services/trimSuggestion.service.js';
import { createVideoAnalysisPipeline } from './services/videoPipeline.service.js';
import { createVocabularyService } from './services/vocabulary.service.js';
import { probeVideoFile } from './services/videoProbe.service.js';
import { createConcurrencyLimiter } from './utils/concurrencyLimiter.js';

/**
 * Create and configure the Express application without binding a network port.
 * @param {Partial<typeof env> & {
 *   getDatabaseStatus?: () => { ready: boolean; state: string; readyState: number };
 *   checkDatabaseReady?: () => boolean;
 *   analysisService?: ReturnType<typeof createAnalysisService>;
 *   recognitionService?: ReturnType<typeof createRecognitionService>;
 *   recognitionWorker?: ReturnType<typeof createRecognitionWorker>;
 *   vocabularyService?: ReturnType<typeof createVocabularyService>;
 *   probeVideo?: (filePath: string) => Promise<{ duration: number; resolution: { width: number; height: number }; frameRate: number; format: string }>;
 *   extractFrames?: (filePath: string, opts: { signal?: AbortSignal }) => Promise<Buffer[]>;
 *   analyzeMotion?: typeof analyzeGrayscaleMotion;
 *   maxConcurrentAnalyses?: number;
 * }} [config=env]
 */
export function createApp(config = env) {
  const app = express();

  const tempUploadDir = config.tempUploadDir ?? env.tempUploadDir;
  const maxVideoSizeMb = config.maxVideoSizeMb ?? env.maxVideoSizeMb;
  const maxVideoSizeBytes = config.maxVideoSizeBytes ?? Math.round(maxVideoSizeMb * 1024 * 1024);
  const maxVideoDurationSeconds = config.maxVideoDurationSeconds ?? env.maxVideoDurationSeconds;
  const ffprobePath = config.ffprobePath ?? env.ffprobePath;
  const ffprobeTimeoutMs = config.ffprobeTimeoutMs ?? env.ffprobeTimeoutMs;
  const ffmpegPath = config.ffmpegPath ?? env.ffmpegPath;
  const ffmpegTimeoutMs = config.ffmpegTimeoutMs ?? env.ffmpegTimeoutMs;
  const analysisWidth = config.analysisWidth ?? env.analysisWidth;
  const analysisHeight = config.analysisHeight ?? env.analysisHeight;
  const analysisSampleFps = config.analysisSampleFps ?? env.analysisSampleFps;
  const motionThreshold = config.motionThreshold ?? env.motionThreshold;
  const maxAnalysisFrames = config.maxAnalysisFrames ?? env.maxAnalysisFrames;
  const maxConcurrentAnalyses = config.maxConcurrentAnalyses ?? 2;

  const checkDatabaseReady =
    config.checkDatabaseReady ??
    (config.getDatabaseStatus ? () => config.getDatabaseStatus().ready : isDatabaseReady);

  const analysisService =
    config.analysisService ?? createAnalysisService({ checkDatabaseReady });

  const probeVideo =
    config.probeVideo ??
    ((filePath) =>
      probeVideoFile(filePath, {
        ffprobePath,
        timeoutMs: ffprobeTimeoutMs,
        maxDurationSeconds: maxVideoDurationSeconds,
        allowedDir: tempUploadDir,
      }));

  const extractFrames =
    config.extractFrames ??
    ((filePath, opts = {}) =>
      extractGrayscaleFrames(filePath, {
        ffmpegPath,
        width: analysisWidth,
        height: analysisHeight,
        sampleFps: analysisSampleFps,
        maxFrames: maxAnalysisFrames,
        timeoutMs: ffmpegTimeoutMs,
        allowedDir: tempUploadDir,
        signal: opts.signal,
      }));

  const analyzeMotion = config.analyzeMotion ?? analyzeGrayscaleMotion;
  const limiter = createConcurrencyLimiter(maxConcurrentAnalyses);

  const runVideoAnalysis = createVideoAnalysisPipeline({
    probeVideo,
    extractFrames,
    analyzeMotion,
    limiter,
    analysisConfig: {
      width: analysisWidth,
      height: analysisHeight,
      sampleFps: analysisSampleFps,
      motionThreshold,
    },
  });

  const uploadMiddleware = createUploadVideoMiddleware({
    tempUploadDir,
    maxVideoSizeBytes,
    maxVideoSizeMb,
  });

  const recognitionService =
    config.recognitionService ?? createRecognitionService({ checkDatabaseReady });

  const vocabularyService =
    config.vocabularyService ??
    createVocabularyService({ repoRoot: config.recognitionRepoRoot ?? env.recognitionRepoRoot });

  const extractFramesForTrim =
    config.extractFramesForTrim ??
    ((filePath, opts = {}) =>
      extractGrayscaleFrames(filePath, {
        ffmpegPath,
        width: DEFAULT_TRIM_CONFIG.width,
        height: DEFAULT_TRIM_CONFIG.height,
        sampleFps: DEFAULT_TRIM_CONFIG.sampleFps,
        maxFrames: DEFAULT_TRIM_CONFIG.maxFrames,
        timeoutMs: ffmpegTimeoutMs,
        allowedDir: tempUploadDir,
        signal: opts.signal,
      }));

  const trimSuggestionService =
    config.trimSuggestionService ??
    createTrimSuggestionService({
      probeVideo,
      extractFramesForTrim,
      analyzeMotion,
    });

  const recognitionWorker =
    config.recognitionWorker ??
    createRecognitionWorker({
      enabled: config.recognitionEnabled ?? env.recognitionEnabled,
      pythonPath: config.recognitionPythonPath ?? env.recognitionPythonPath,
      cwd: config.recognitionRepoRoot ?? env.recognitionRepoRoot,
      timeoutMs: config.recognitionTimeoutMs ?? env.recognitionTimeoutMs,
      startupTimeoutMs: config.recognitionStartupTimeoutMs ?? env.recognitionStartupTimeoutMs,
      maxQueueSize: config.recognitionMaxQueueSize ?? env.recognitionMaxQueueSize,
      modelComplexity: config.recognitionModelComplexity ?? env.recognitionModelComplexity,
      maxDimension: config.recognitionMaxDimension ?? env.recognitionMaxDimension,
      maxDurationSeconds: maxVideoDurationSeconds,
      confidenceThreshold: config.recognitionConfidenceThreshold ?? env.recognitionConfidenceThreshold,
    });

  const validateVideoHandler = createValidateVideoController({ probeVideo });
  const analyzeVideoHandler = createAnalyzeVideoController({ runVideoAnalysis });
  const analysisControllers = createAnalysisControllers({
    runVideoAnalysis,
    analysisService,
  });
  const recognitionControllers = createRecognitionControllers({
    probeVideo,
    recognitionWorker,
    recognitionService,
    vocabularyService,
    trimSuggestionService,
    maxDurationSeconds: maxVideoDurationSeconds,
    checkDatabaseReady,
  });

  app.locals.recognitionWorker = recognitionWorker;

  app.disable('x-powered-by');

  app.use(
    cors({
      origin: config.clientOrigin ?? env.clientOrigin,
    })
  );

  app.use(express.json({ limit: '100kb' }));

  app.use('/api', createHealthRouter({ getDatabaseStatus: config.getDatabaseStatus }));
  app.use(
    '/api/videos',
    createVideoRouter({
      uploadMiddleware,
      validateVideoHandler,
      analyzeVideoHandler,
    })
  );
  app.use(
    '/api/analyses',
    createAnalysisRouter({
      uploadMiddleware,
      ...analysisControllers,
    })
  );
  app.use(
    '/api/recognition',
    createRecognitionRouter({
      uploadMiddleware,
      ...recognitionControllers,
    })
  );

  app.use(notFoundHandler);
  app.use(createErrorHandler());

  return app;
}

const app = createApp();
export default app;
