import mongoose from 'mongoose';
import { isDatabaseReady } from '../config/database.js';
import { HttpError } from '../middleware/error.middleware.js';
import Recognition, { RECOGNITION_STATUSES } from '../models/recognition.model.js';
import { parsePaginationParams } from './analysis.service.js';

const OBJECT_ID_REGEX = /^[a-fA-F0-9]{24}$/;
const DB_QUERY_TIMEOUT_MS = 5_000;
const MAX_CONFIRMED_TEXT_LENGTH = 120;
const MAX_SEARCH_LENGTH = 100;
const ALLOWED_CONFIRMATION_SOURCES = new Set(['predicted', 'alternative', 'manual']);
const ALLOWED_STATUS_FILTERS = new Set(RECOGNITION_STATUSES);

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Parse and validate optional complete-collection recognition search & status filter query params.
 * @param {{ search?: unknown; status?: unknown }} [query]
 */
export function parseRecognitionFilterParams({ search, status } = {}) {
  let cleanSearch = '';
  if (search !== undefined && search !== null) {
    const trimmed = String(search).trim();
    if (trimmed.length > MAX_SEARCH_LENGTH) {
      throw new HttpError(400, `Query parameter "search" must not exceed ${MAX_SEARCH_LENGTH} characters`);
    }
    cleanSearch = trimmed;
  }

  let cleanStatus = '';
  if (status !== undefined && status !== null && String(status).trim() !== '') {
    const normalized = String(status).trim();
    if (normalized.toUpperCase() !== 'ALL') {
      if (!ALLOWED_STATUS_FILTERS.has(normalized)) {
        throw new HttpError(400, `Invalid status filter "${normalized}"`);
      }
      cleanStatus = normalized;
    }
  }

  return { search: cleanSearch, status: cleanStatus };
}

/**
 * Validate a MongoDB ObjectId string strictly.
 * @param {string} id
 */
function assertValidObjectId(id) {
  if (typeof id !== 'string' || !OBJECT_ID_REGEX.test(id) || !mongoose.isValidObjectId(id)) {
    throw new HttpError(400, 'Invalid recognition record ID format');
  }
}

/**
 * Validate user-confirmed communication text payload without altering original model prediction fields.
 * @param {{ confirmedText?: unknown; confirmationSource?: unknown }} payload
 */
export function validateConfirmedTextPayload(payload) {
  if (!payload || typeof payload !== 'object') {
    throw new HttpError(400, 'Confirmation payload must be a JSON object');
  }

  const rawText = payload.confirmedText;
  if (typeof rawText !== 'string' || rawText.trim() === '') {
    throw new HttpError(400, 'confirmedText must be a non-empty text string');
  }

  const trimmed = rawText.trim();
  if (trimmed.length > MAX_CONFIRMED_TEXT_LENGTH) {
    throw new HttpError(400, `confirmedText must not exceed ${MAX_CONFIRMED_TEXT_LENGTH} characters`);
  }

  const rawSource = payload.confirmationSource;
  const confirmationSource =
    rawSource === undefined || rawSource === null || String(rawSource).trim() === ''
      ? 'manual'
      : String(rawSource).trim().toLowerCase();

  if (!ALLOWED_CONFIRMATION_SOURCES.has(confirmationSource)) {
    throw new HttpError(
      400,
      'confirmationSource must be one of: predicted, alternative, manual'
    );
  }

  return {
    confirmedText: trimmed,
    confirmationSource,
  };
}

/**
 * Format a saved Recognition Mongoose document into a safe API response object.
 * @param {Record<string, any>} doc
 * @param {{ includeDetails?: boolean }} [options]
 */
function formatRecognitionRecord(doc, { includeDetails = true } = {}) {
  const base = {
    id: String(doc._id),
    recognitionStatus: doc.recognitionStatus,
    predictedSign: doc.predictedSign ?? null,
    confirmedText: doc.confirmedText ?? null,
    confirmationSource: doc.confirmationSource ?? null,
    confirmedAt: doc.confirmedAt instanceof Date ? doc.confirmedAt.toISOString() : doc.confirmedAt ?? null,
    predictionScore: doc.predictionScore ?? null,
    languageScope: doc.languageScope,
    recognitionMode: doc.recognitionMode,
    framesProcessed: doc.framesProcessed,
    processingTimeMs: doc.processingTimeMs,
    createdAt: doc.createdAt instanceof Date ? doc.createdAt.toISOString() : doc.createdAt,
    updatedAt: doc.updatedAt instanceof Date ? doc.updatedAt.toISOString() : doc.updatedAt,
  };

  if (!includeDetails) {
    return {
      ...base,
      durationSeconds: doc.videoMetadata?.durationSeconds ?? null,
      analyzedDurationSeconds:
        doc.videoMetadata?.analyzedDurationSeconds ?? doc.videoMetadata?.durationSeconds ?? null,
      trimApplied: Boolean(doc.videoMetadata?.trimApplied),
      poseCoverage: doc.detectionCoverage?.poseCoverage ?? null,
      anyHandCoverage: doc.detectionCoverage?.anyHandCoverage ?? null,
    };
  }

  return {
    ...base,
    topPredictions: Array.isArray(doc.topPredictions)
      ? doc.topPredictions.slice(0, 5).map((item) => ({
          rank: item.rank,
          label: item.label,
          rawGloss: item.rawGloss,
          classId: item.classId,
          score: item.score,
        }))
      : [],
    detectionCoverage: doc.detectionCoverage ? { ...doc.detectionCoverage } : null,
    videoMetadata: doc.videoMetadata
      ? {
          containerFormat: doc.videoMetadata.containerFormat,
          fileSizeBytes: doc.videoMetadata.fileSizeBytes,
          fps: doc.videoMetadata.fps,
          durationSeconds: doc.videoMetadata.durationSeconds,
          analyzedDurationSeconds:
            doc.videoMetadata.analyzedDurationSeconds ?? doc.videoMetadata.durationSeconds,
          trimApplied: Boolean(doc.videoMetadata.trimApplied),
          trimRange: doc.videoMetadata.trimRange
            ? {
                startSeconds: doc.videoMetadata.trimRange.startSeconds,
                endSeconds: doc.videoMetadata.trimRange.endSeconds,
              }
            : null,
          originalResolution: doc.videoMetadata.originalResolution
            ? { ...doc.videoMetadata.originalResolution }
            : null,
          processedResolution: doc.videoMetadata.processedResolution
            ? { ...doc.videoMetadata.processedResolution }
            : null,
          totalFramesDecoded: doc.videoMetadata.totalFramesDecoded,
          temporalSampled: doc.videoMetadata.temporalSampled,
        }
      : null,
    stageTimingsMs: doc.stageTimingsMs ? { ...doc.stageTimingsMs } : null,
    model: doc.model ? { ...doc.model } : null,
    thresholds: doc.thresholds ? { ...doc.thresholds } : null,
    warnings: Array.isArray(doc.warnings) ? [...doc.warnings] : [],
  };
}

/**
 * Map persistence errors without leaking database credentials or URIs.
 * @param {unknown} err
 * @returns {never}
 */
function rethrowRecognitionDbError(err) {
  if (err instanceof HttpError) {
    throw err;
  }

  if (err && typeof err === 'object' && err.name === 'ValidationError') {
    throw new HttpError(400, 'Recognition metadata failed schema validation');
  }

  throw new HttpError(503, 'Database service is unavailable');
}

/**
 * Create persistence service for sign-language recognition metadata.
 * Preserves existing motion Analysis records in a separate collection without storing videos or raw landmarks.
 *
 * @param {{ RecognitionModel?: typeof Recognition; checkDatabaseReady?: () => boolean }} [deps]
 */
export function createRecognitionService({
  RecognitionModel = Recognition,
  checkDatabaseReady = isDatabaseReady,
} = {}) {
  function assertDatabaseReady() {
    if (!checkDatabaseReady()) {
      throw new HttpError(503, 'Database service is unavailable');
    }
  }

  return {
    assertDatabaseReady,

    /**
     * Save backend-generated recognition metadata in MongoDB.
     * @param {Record<string, any>} data
     */
    async createRecognition(data) {
      assertDatabaseReady();

      const payload = {
        recognitionStatus: data.recognitionStatus,
        predictedSign: data.predictedSign ?? null,
        predictionScore: data.predictionScore ?? null,
        topPredictions: Array.isArray(data.topPredictions)
          ? data.topPredictions.slice(0, 5).map((item) => ({
              rank: item.rank,
              label: item.label,
              rawGloss: item.rawGloss,
              classId: item.classId,
              score: item.score,
            }))
          : [],
        languageScope: data.languageScope ?? 'ISL',
        recognitionMode: data.recognitionMode ?? 'isolated',
        framesProcessed: data.framesProcessed,
        detectionCoverage: data.detectionCoverage,
        videoMetadata: data.videoMetadata,
        processingTimeMs: data.processingTimeMs,
        stageTimingsMs: data.stageTimingsMs,
        model: data.model,
        thresholds: data.thresholds,
        warnings: Array.isArray(data.warnings) ? data.warnings : [],
      };

      try {
        const created = await RecognitionModel.create(payload);
        return formatRecognitionRecord(created.toObject(), { includeDetails: true });
      } catch (err) {
        rethrowRecognitionDbError(err);
      }
    },

    /**
     * Retrieve paginated recognition history ordered newest first, supporting search and status
     * filters across the complete collection before pagination.
     * @param {{ page: number; limit: number; search?: string; status?: string }} options
     */
    async listRecognitions({ page, limit, search = '', status = '' }) {
      assertDatabaseReady();
      const skip = (page - 1) * limit;

      const filter = {};
      if (status) {
        filter.recognitionStatus = status;
      }
      if (search) {
        const regex = new RegExp(escapeRegex(search), 'i');
        filter.$or = [{ predictedSign: regex }, { confirmedText: regex }];
      }

      try {
        const [totalItems, docs] = await Promise.all([
          RecognitionModel.countDocuments(filter).maxTimeMS(DB_QUERY_TIMEOUT_MS),
          RecognitionModel.find(filter)
            .sort({ createdAt: -1, _id: -1 })
            .skip(skip)
            .limit(limit)
            .select('-topPredictions -warnings -thresholds -stageTimingsMs -__v')
            .lean()
            .maxTimeMS(DB_QUERY_TIMEOUT_MS),
        ]);

        const totalPages = totalItems === 0 ? 0 : Math.ceil(totalItems / limit);

        return {
          items: docs.map((doc) => formatRecognitionRecord(doc, { includeDetails: false })),
          pagination: {
            page,
            limit,
            totalItems,
            totalPages,
            hasNextPage: page < totalPages,
            hasPrevPage: page > 1 && totalPages > 0,
          },
          filters: {
            search,
            status,
          },
        };
      } catch (err) {
        rethrowRecognitionDbError(err);
      }
    },

    /**
     * Retrieve complete recognition details by ObjectId.
     * @param {string} id
     */
    async getRecognitionById(id) {
      assertValidObjectId(id);
      assertDatabaseReady();

      try {
        const doc = await RecognitionModel.findById(id)
          .select('-__v')
          .lean()
          .maxTimeMS(DB_QUERY_TIMEOUT_MS);

        if (!doc) {
          throw new HttpError(404, 'Recognition record not found');
        }

        return formatRecognitionRecord(doc, { includeDetails: true });
      } catch (err) {
        rethrowRecognitionDbError(err);
      }
    },

    /**
     * Save optional user-confirmed communication text independently from the original model prediction.
     * @param {string} id
     * @param {{ confirmedText?: unknown; confirmationSource?: unknown }} payload
     */
    async updateConfirmedText(id, payload) {
      assertValidObjectId(id);
      const { confirmedText, confirmationSource } = validateConfirmedTextPayload(payload);
      assertDatabaseReady();

      try {
        const updated = await RecognitionModel.findByIdAndUpdate(
          id,
          {
            $set: {
              confirmedText,
              confirmationSource,
              confirmedAt: new Date(),
            },
          },
          {
            new: true,
            runValidators: true,
          }
        )
          .select('-__v')
          .lean()
          .maxTimeMS(DB_QUERY_TIMEOUT_MS);

        if (!updated) {
          throw new HttpError(404, 'Recognition record not found');
        }

        return formatRecognitionRecord(updated, { includeDetails: true });
      } catch (err) {
        rethrowRecognitionDbError(err);
      }
    },

    /**
     * Delete a single recognition record by ObjectId.
     * @param {string} id
     */
    async deleteRecognitionById(id) {
      assertValidObjectId(id);
      assertDatabaseReady();

      try {
        const deleted = await RecognitionModel.findByIdAndDelete(id).maxTimeMS(DB_QUERY_TIMEOUT_MS);

        if (!deleted) {
          throw new HttpError(404, 'Recognition record not found');
        }

        return { id: String(deleted._id) };
      } catch (err) {
        rethrowRecognitionDbError(err);
      }
    },
  };
}

export { parsePaginationParams };
export const recognitionService = createRecognitionService();
