import mongoose from 'mongoose';
import { isDatabaseReady } from '../config/database.js';
import { HttpError } from '../middleware/error.middleware.js';
import Analysis from '../models/analysis.model.js';

const OBJECT_ID_REGEX = /^[a-fA-F0-9]{24}$/;
const DB_QUERY_TIMEOUT_MS = 5_000;
const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;

/**
 * Validate a MongoDB ObjectId string strictly.
 * @param {string} id
 */
function assertValidObjectId(id) {
  if (typeof id !== 'string' || !OBJECT_ID_REGEX.test(id) || !mongoose.isValidObjectId(id)) {
    throw new HttpError(400, 'Invalid analysis ID format');
  }
}

/**
 * Format a Mongoose document or lean object into a safe API response object.
 * @param {Record<string, any>} doc
 * @param {{ includeTimeline?: boolean }} [options]
 */
function formatAnalysis(doc, { includeTimeline = true } = {}) {
  const formatted = {
    id: String(doc._id),
    duration: doc.duration,
    fileSize: doc.fileSize,
    resolution: {
      width: doc.resolution?.width,
      height: doc.resolution?.height,
    },
    framesAnalyzed: doc.framesAnalyzed,
    motionScore: doc.motionScore,
    createdAt: doc.createdAt instanceof Date ? doc.createdAt.toISOString() : doc.createdAt,
    updatedAt: doc.updatedAt instanceof Date ? doc.updatedAt.toISOString() : doc.updatedAt,
  };

  if (includeTimeline) {
    formatted.motionTimeline = Array.isArray(doc.motionTimeline)
      ? doc.motionTimeline.map((entry) => ({
          timestamp: entry.timestamp,
          motionPercentage: entry.motionPercentage,
        }))
      : [];
  }

  return formatted;
}

/**
 * Map database connectivity/execution errors into safe HTTP responses without leaking internals.
 * @param {unknown} err
 * @returns {never}
 */
function rethrowDatabaseError(err) {
  if (err instanceof HttpError) {
    throw err;
  }

  if (err && typeof err === 'object' && err.name === 'ValidationError') {
    throw new HttpError(400, 'Analysis data failed schema validation');
  }

  throw new HttpError(503, 'Database service is unavailable');
}

/**
 * Parse and validate positive integer pagination parameters.
 * @param {unknown} rawPage
 * @param {unknown} rawLimit
 * @returns {{ page: number; limit: number }}
 */
export function parsePaginationParams(rawPage, rawLimit) {
  let page = DEFAULT_PAGE;
  if (rawPage !== undefined && String(rawPage).trim() !== '') {
    const trimmed = String(rawPage).trim();
    if (!/^\d+$/.test(trimmed)) {
      throw new HttpError(400, 'Query parameter "page" must be a positive integer');
    }
    page = Number(trimmed);
    if (!Number.isInteger(page) || page < 1) {
      throw new HttpError(400, 'Query parameter "page" must be at least 1');
    }
  }

  let limit = DEFAULT_LIMIT;
  if (rawLimit !== undefined && String(rawLimit).trim() !== '') {
    const trimmed = String(rawLimit).trim();
    if (!/^\d+$/.test(trimmed)) {
      throw new HttpError(400, 'Query parameter "limit" must be a positive integer');
    }
    limit = Number(trimmed);
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
      throw new HttpError(400, `Query parameter "limit" must be between 1 and ${MAX_LIMIT}`);
    }
  }

  return { page, limit };
}

/**
 * Create the persistence service for Analysis records.
 * @param {{ AnalysisModel?: typeof Analysis; checkDatabaseReady?: () => boolean }} [deps]
 */
export function createAnalysisService({
  AnalysisModel = Analysis,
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
     * Save backend-generated motion analysis metadata in MongoDB.
     * @param {{
     *   duration: number;
     *   fileSize: number;
     *   resolution: { width: number; height: number };
     *   framesAnalyzed: number;
     *   motionScore: number;
     *   motionTimeline: Array<{ timestamp: number; motionPercentage: number }>;
     * }} data
     */
    async createAnalysis(data) {
      assertDatabaseReady();

      const payload = {
        duration: data.duration,
        fileSize: data.fileSize,
        resolution: {
          width: data.resolution?.width,
          height: data.resolution?.height,
        },
        framesAnalyzed: data.framesAnalyzed,
        motionScore: data.motionScore,
        motionTimeline: Array.isArray(data.motionTimeline)
          ? data.motionTimeline.map((entry) => ({
              timestamp: entry.timestamp,
              motionPercentage: entry.motionPercentage,
            }))
          : data.motionTimeline,
      };

      try {
        const created = await AnalysisModel.create(payload);
        return formatAnalysis(created.toObject(), { includeTimeline: true });
      } catch (err) {
        rethrowDatabaseError(err);
      }
    },

    /**
     * Retrieve paginated analysis history ordered newest first without motionTimeline arrays.
     * @param {{ page: number; limit: number }} pagination
     */
    async listAnalyses({ page, limit }) {
      assertDatabaseReady();

      const skip = (page - 1) * limit;

      try {
        const [totalItems, docs] = await Promise.all([
          AnalysisModel.countDocuments().maxTimeMS(DB_QUERY_TIMEOUT_MS),
          AnalysisModel.find()
            .sort({ createdAt: -1, _id: -1 })
            .skip(skip)
            .limit(limit)
            .select('-motionTimeline -__v')
            .lean()
            .maxTimeMS(DB_QUERY_TIMEOUT_MS),
        ]);

        const totalPages = totalItems === 0 ? 0 : Math.ceil(totalItems / limit);

        return {
          items: docs.map((doc) => formatAnalysis(doc, { includeTimeline: false })),
          pagination: {
            page,
            limit,
            totalItems,
            totalPages,
            hasNextPage: page < totalPages,
            hasPrevPage: page > 1 && totalPages > 0,
          },
        };
      } catch (err) {
        rethrowDatabaseError(err);
      }
    },

    /**
     * Retrieve a single complete analysis record by ObjectId.
     * @param {string} id
     */
    async getAnalysisById(id) {
      assertValidObjectId(id);
      assertDatabaseReady();

      try {
        const doc = await AnalysisModel.findById(id)
          .select('-__v')
          .lean()
          .maxTimeMS(DB_QUERY_TIMEOUT_MS);

        if (!doc) {
          throw new HttpError(404, 'Analysis record not found');
        }

        return formatAnalysis(doc, { includeTimeline: true });
      } catch (err) {
        rethrowDatabaseError(err);
      }
    },

    /**
     * Delete a single analysis record by ObjectId.
     * @param {string} id
     */
    async deleteAnalysisById(id) {
      assertValidObjectId(id);
      assertDatabaseReady();

      try {
        const deleted = await AnalysisModel.findByIdAndDelete(id).maxTimeMS(DB_QUERY_TIMEOUT_MS);

        if (!deleted) {
          throw new HttpError(404, 'Analysis record not found');
        }

        return { id: String(deleted._id) };
      } catch (err) {
        rethrowDatabaseError(err);
      }
    },
  };
}

export const analysisService = createAnalysisService();
