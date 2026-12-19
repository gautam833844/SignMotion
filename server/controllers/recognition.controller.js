import { HttpError } from '../middleware/error.middleware.js';
import { parsePaginationParams } from '../services/analysis.service.js';
import { parseRecognitionFilterParams } from '../services/recognition.service.js';
import { validateRecognitionScope } from '../services/recognitionWorker.service.js';
import { removeTempFile } from '../utils/fileCleanup.js';

const MIN_TRIM_SPAN_SECONDS = 0.2;

/**
 * Parse and validate optional user-controlled trim bounds without weakening full-clip validation.
 * @param {Record<string, any> | undefined} body
 * @param {Record<string, any> | undefined} query
 * @param {number} maxDurationSeconds
 */
function parseOptionalTrimRange(body, query, maxDurationSeconds) {
  const rawStart = body?.trimStartSeconds ?? query?.trimStartSeconds;
  const rawEnd = body?.trimEndSeconds ?? query?.trimEndSeconds;

  const hasStart = rawStart !== undefined && rawStart !== null && String(rawStart).trim() !== '';
  const hasEnd = rawEnd !== undefined && rawEnd !== null && String(rawEnd).trim() !== '';

  if (!hasStart && !hasEnd) {
    return null;
  }

  if (hasStart !== hasEnd) {
    throw new HttpError(400, 'Both trimStartSeconds and trimEndSeconds must be provided together');
  }

  const start = Number(String(rawStart).trim());
  const end = Number(String(rawEnd).trim());

  if (!Number.isFinite(start) || !Number.isFinite(end)) {
    throw new HttpError(400, 'Trim boundaries must be valid numbers');
  }

  if (start < 0 || end <= start) {
    throw new HttpError(400, 'Trim end time must be greater than a non-negative start time');
  }

  if (end - start < MIN_TRIM_SPAN_SECONDS) {
    throw new HttpError(400, `Trimmed segment must be at least ${MIN_TRIM_SPAN_SECONDS}s long`);
  }

  if (end > maxDurationSeconds + 0.1) {
    throw new HttpError(
      400,
      `Trim end time cannot exceed the ${maxDurationSeconds}s maximum video duration`
    );
  }

  return { trimStartSeconds: start, trimEndSeconds: end };
}

/**
 * Create a clean status message reflecting whether a known sign was confidently predicted
 * or handled as uncertain/unsuitable.
 * @param {string} recognitionStatus
 * @returns {string}
 */
function buildRecognitionMessage(recognitionStatus) {
  switch (recognitionStatus) {
    case 'recognized':
      return 'Sign language video analyzed successfully';
    case 'uncertain':
      return 'Sign recognition was uncertain and no guaranteed translation was produced';
    default:
      return 'Video was evaluated, but sign recognition could not be reliably completed';
  }
}

/**
 * Create Express middleware and controllers for isolated ISL sign recognition endpoints.
 *
 * @param {{
 *   probeVideo: (filePath: string) => Promise<{ duration: number; resolution: { width: number; height: number }; frameRate: number; format: string }>;
 *   recognitionWorker: {
 *     recognize: (input: { videoPath: string; language?: unknown; mode?: unknown; topK?: number; signal?: AbortSignal }) => Promise<Record<string, any>>;
 *     getStatus: () => Record<string, any>;
 *   };
 *   recognitionService: {
 *     assertDatabaseReady: () => void;
 *     createRecognition: (data: Record<string, unknown>) => Promise<Record<string, unknown>>;
 *     listRecognitions: (pagination: { page: number; limit: number }) => Promise<{ items: unknown[]; pagination: Record<string, unknown> }>;
 *     getRecognitionById: (id: string) => Promise<Record<string, unknown>>;
 *     updateConfirmedText: (id: string, payload: Record<string, unknown>) => Promise<Record<string, unknown>>;
 *     deleteRecognitionById: (id: string) => Promise<{ id: string }>;
 *   };
 *   vocabularyService: {
 *     getVocabulary: () => Promise<Record<string, unknown>>;
 *   };
 *   trimSuggestionService?: {
 *     inspectTrimSuggestion: (filePath: string, opts?: { signal?: AbortSignal }) => Promise<Record<string, unknown>>;
 *   };
 *   checkDatabaseReady?: () => boolean;
 * }} deps
 */
export function createRecognitionControllers({
  probeVideo,
  recognitionWorker,
  recognitionService,
  vocabularyService,
  trimSuggestionService,
  maxDurationSeconds = 30,
  checkDatabaseReady = () => true,
}) {
  /**
   * Reject unsupported language/mode query parameters early before writing uploads to disk.
   */
  function preValidateRecognitionQuery(req, _res, next) {
    req._deferUploadAbortCleanup = true;
    if (req.query.language !== undefined || req.query.mode !== undefined) {
      validateRecognitionScope({
        language: req.query.language,
        mode: req.query.mode,
      });
    }
    next();
  }

  /**
   * GET /api/recognition/status
   */
  async function getRecognitionStatus(_req, res) {
    return res.status(200).json({
      status: 'success',
      data: {
        ...recognitionWorker.getStatus(),
        databaseReady: Boolean(checkDatabaseReady()),
      },
    });
  }

  /**
   * GET /api/recognition/vocabulary
   */
  async function getRecognitionVocabulary(_req, res) {
    const vocabulary = await vocabularyService.getVocabulary();
    return res.status(200).json({
      status: 'success',
      data: vocabulary,
    });
  }

  /**
   * POST /api/recognition/analyze
   */
  async function analyzeSignVideo(req, res) {
    if (!req.file) {
      throw new HttpError(400, 'Video file is required in field "video"');
    }

    const abortController = new AbortController();
    const onAbort = () => abortController.abort();
    const onClose = () => {
      if (!res.writableFinished) {
        abortController.abort();
      }
    };

    req.once('aborted', onAbort);
    res.once('close', onClose);
    const tempFilePath = req.file.path;
    let deferCleanupUntilExit = false;

    try {
      const scope = validateRecognitionScope({
        language: req.body?.language ?? req.query?.language,
        mode: req.body?.mode ?? req.query?.mode,
      });

      const trimRange = parseOptionalTrimRange(req.body, req.query, maxDurationSeconds);

      recognitionService.assertDatabaseReady();

      await probeVideo(tempFilePath);

      const workerResult = await recognitionWorker.recognize({
        videoPath: tempFilePath,
        language: scope.language,
        mode: scope.mode,
        topK: 5,
        ...(trimRange ? trimRange : {}),
        signal: abortController.signal,
      });

      const saved = await recognitionService.createRecognition({
        ...workerResult,
        languageScope: scope.language,
        recognitionMode: scope.mode,
      });

      return res.status(200).json({
        status: 'success',
        message: buildRecognitionMessage(saved.recognitionStatus),
        data: saved,
      });
    } catch (err) {
      if (err && typeof err === 'object' && err.workerTerminationUnverified) {
        deferCleanupUntilExit = true;
        if (err.exitPromise && typeof err.exitPromise.finally === 'function') {
          err.exitPromise.finally(() => {
            void removeTempFile(tempFilePath);
          });
        }
      }
      throw err;
    } finally {
      req.off('aborted', onAbort);
      res.off('close', onClose);
      if (!deferCleanupUntilExit) {
        await removeTempFile(tempFilePath);
      }
    }
  }

  /**
   * POST /api/recognition/suggest-trim
   * Ephemerally inspects frame-to-frame motion to suggest trimming long inactive edges.
   */
  async function suggestTrim(req, res) {
    if (!req.file) {
      throw new HttpError(400, 'Video file is required in field "video"');
    }

    if (!trimSuggestionService) {
      throw new HttpError(503, 'Trim suggestion service is unavailable');
    }

    const abortController = new AbortController();
    const onAbort = () => abortController.abort();
    const onClose = () => {
      if (!res.writableFinished) {
        abortController.abort();
      }
    };

    req.once('aborted', onAbort);
    res.once('close', onClose);

    try {
      const suggestion = await trimSuggestionService.inspectTrimSuggestion(req.file.path, {
        signal: abortController.signal,
      });

      return res.status(200).json({
        status: 'success',
        data: suggestion,
      });
    } finally {
      req.off('aborted', onAbort);
      res.off('close', onClose);
      await removeTempFile(req.file.path);
    }
  }

  /**
   * GET /api/recognition/records
   */
  async function listRecognitions(req, res) {
    const pagination = parsePaginationParams(req.query.page, req.query.limit);
    const filters = parseRecognitionFilterParams({
      search: req.query.search,
      status: req.query.status,
    });
    const result = await recognitionService.listRecognitions({
      ...pagination,
      ...filters,
    });

    return res.status(200).json({
      status: 'success',
      data: result.items,
      pagination: result.pagination,
      filters: result.filters,
    });
  }

  /**
   * GET /api/recognition/records/:id
   */
  async function getRecognitionById(req, res) {
    const record = await recognitionService.getRecognitionById(req.params.id);

    return res.status(200).json({
      status: 'success',
      data: record,
    });
  }

  /**
   * PATCH /api/recognition/records/:id
   */
  async function updateRecognitionConfirmation(req, res) {
    const updated = await recognitionService.updateConfirmedText(req.params.id, req.body);

    return res.status(200).json({
      status: 'success',
      message: 'Confirmed communication text saved',
      data: updated,
    });
  }

  /**
   * DELETE /api/recognition/records/:id
   */
  async function deleteRecognitionById(req, res) {
    const deleted = await recognitionService.deleteRecognitionById(req.params.id);

    return res.status(200).json({
      status: 'success',
      message: 'Recognition record deleted successfully',
      data: deleted,
    });
  }

  return {
    preValidateRecognitionQuery,
    getRecognitionStatus,
    getRecognitionVocabulary,
    analyzeSignVideo,
    suggestTrim,
    listRecognitions,
    getRecognitionById,
    updateRecognitionConfirmation,
    deleteRecognitionById,
  };
}
