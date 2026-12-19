import mongoose from 'mongoose';

export const RECOGNITION_STATUSES = Object.freeze([
  'recognized',
  'uncertain',
  'no_person_detected',
  'insufficient_pose_coverage',
  'insufficient_hand_coverage',
  'insufficient_usable_frames',
  'degenerate_skeleton',
]);

const resolutionSchema = new mongoose.Schema(
  {
    width: {
      type: Number,
      required: true,
      validate: {
        validator: (value) => Number.isInteger(value) && value > 0,
        message: 'Resolution width must be a positive integer',
      },
    },
    height: {
      type: Number,
      required: true,
      validate: {
        validator: (value) => Number.isInteger(value) && value > 0,
        message: 'Resolution height must be a positive integer',
      },
    },
  },
  { _id: false }
);

const predictionCandidateSchema = new mongoose.Schema(
  {
    rank: {
      type: Number,
      required: true,
      validate: {
        validator: (value) => Number.isInteger(value) && value >= 1 && value <= 10,
        message: 'Prediction rank must be an integer between 1 and 10',
      },
    },
    label: {
      type: String,
      required: true,
      trim: true,
    },
    rawGloss: {
      type: String,
      required: true,
      trim: true,
    },
    classId: {
      type: Number,
      required: true,
      validate: {
        validator: (value) => Number.isInteger(value) && value >= 0,
        message: 'classId must be a non-negative integer',
      },
    },
    score: {
      type: Number,
      required: true,
      min: 0,
      max: 1,
      validate: {
        validator: (value) => Number.isFinite(value) && value >= 0 && value <= 1,
        message: 'Candidate score must be between 0 and 1',
      },
    },
  },
  { _id: false }
);

const detectionCoverageSchema = new mongoose.Schema(
  {
    totalFrames: { type: Number, required: true, min: 0 },
    poseDetectedFrames: { type: Number, required: true, min: 0 },
    leftHandDetectedFrames: { type: Number, required: true, min: 0 },
    rightHandDetectedFrames: { type: Number, required: true, min: 0 },
    anyHandDetectedFrames: { type: Number, required: true, min: 0 },
    bothHandsDetectedFrames: { type: Number, required: true, min: 0 },
    usableFrames: { type: Number, required: true, min: 0 },
    poseCoverage: { type: Number, required: true, min: 0, max: 1 },
    leftHandCoverage: { type: Number, required: true, min: 0, max: 1 },
    rightHandCoverage: { type: Number, required: true, min: 0, max: 1 },
    anyHandCoverage: { type: Number, required: true, min: 0, max: 1 },
    usableFrameRatio: { type: Number, required: true, min: 0, max: 1 },
    meanShoulderSpan: { type: Number, required: true, min: 0 },
  },
  { _id: false }
);

const videoMetadataSchema = new mongoose.Schema(
  {
    containerFormat: {
      type: String,
      required: true,
      enum: ['mp4', 'webm'],
    },
    fileSizeBytes: {
      type: Number,
      required: true,
      validate: {
        validator: (value) => Number.isInteger(value) && value > 0,
        message: 'fileSizeBytes must be a positive integer',
      },
    },
    fps: { type: Number, required: true, min: 1 },
    durationSeconds: { type: Number, required: true, min: 0 },
    analyzedDurationSeconds: { type: Number, default: null, min: 0 },
    trimApplied: { type: Boolean, default: false },
    trimRange: {
      type: new mongoose.Schema(
        {
          startSeconds: { type: Number, required: true, min: 0 },
          endSeconds: { type: Number, required: true, min: 0 },
        },
        { _id: false }
      ),
      default: null,
    },
    originalResolution: { type: resolutionSchema, required: true },
    processedResolution: { type: resolutionSchema, required: true },
    totalFramesDecoded: { type: Number, required: true, min: 2 },
    temporalSampled: { type: Boolean, required: true },
  },
  { _id: false }
);

const stageTimingsSchema = new mongoose.Schema(
  {
    decodeMs: { type: Number, required: true, min: 0 },
    landmarkExtractionMs: { type: Number, required: true, min: 0 },
    preprocessingMs: { type: Number, required: true, min: 0 },
    modelInferenceMs: { type: Number, required: true, min: 0 },
    totalMs: { type: Number, required: true, min: 0 },
  },
  { _id: false }
);

const modelInfoSchema = new mongoose.Schema(
  {
    identifier: { type: String, required: true, trim: true },
    numClasses: {
      type: Number,
      required: true,
      validate: {
        validator: (value) => Number.isInteger(value) && value > 0,
        message: 'numClasses must be a positive integer',
      },
    },
    weightsFile: { type: String, required: true, trim: true },
  },
  { _id: false }
);

const thresholdsSchema = new mongoose.Schema(
  {
    min_usable_frames: { type: Number, required: true, min: 1 },
    min_pose_coverage: { type: Number, required: true, min: 0, max: 1 },
    min_any_hand_coverage: { type: Number, required: true, min: 0, max: 1 },
    min_shoulder_span: { type: Number, required: true, min: 0 },
    min_coord_std: { type: Number, required: true, min: 0 },
    min_confidence_threshold: { type: Number, required: true, min: 0, max: 1 },
    min_confidence_margin: { type: Number, required: true, min: 0, max: 1 },
  },
  { _id: false }
);

const recognitionSchema = new mongoose.Schema(
  {
    recognitionStatus: {
      type: String,
      required: [true, 'recognitionStatus is required'],
      enum: RECOGNITION_STATUSES,
    },
    predictedSign: {
      type: String,
      default: null,
      validate: {
        validator(value) {
          if (this.recognitionStatus === 'recognized') {
            return typeof value === 'string' && value.trim().length > 0;
          }
          return value === null;
        },
        message:
          'predictedSign must be a non-empty string when recognized and null otherwise',
      },
    },
    predictionScore: {
      type: Number,
      default: null,
      validate: {
        validator(value) {
          if (value === null) {
            return this.recognitionStatus !== 'recognized';
          }
          return Number.isFinite(value) && value >= 0 && value <= 1;
        },
        message: 'predictionScore must be between 0 and 1, or null for rejected inputs',
      },
    },
    topPredictions: {
      type: [predictionCandidateSchema],
      default: [],
      validate: {
        validator: (arr) => Array.isArray(arr) && arr.length <= 5,
        message: 'topPredictions must contain at most 5 candidates',
      },
    },
    languageScope: {
      type: String,
      required: true,
      enum: ['ISL'],
      default: 'ISL',
    },
    recognitionMode: {
      type: String,
      required: true,
      enum: ['isolated'],
      default: 'isolated',
    },
    framesProcessed: {
      type: Number,
      required: true,
      validate: {
        validator: (value) => Number.isInteger(value) && value >= 2,
        message: 'framesProcessed must be an integer of at least 2',
      },
    },
    detectionCoverage: {
      type: detectionCoverageSchema,
      required: true,
    },
    videoMetadata: {
      type: videoMetadataSchema,
      required: true,
    },
    processingTimeMs: {
      type: Number,
      required: true,
      min: 0,
    },
    stageTimingsMs: {
      type: stageTimingsSchema,
      required: true,
    },
    model: {
      type: modelInfoSchema,
      required: true,
    },
    thresholds: {
      type: thresholdsSchema,
      required: true,
    },
    warnings: {
      type: [String],
      default: [],
    },
    confirmedText: {
      type: String,
      default: null,
      trim: true,
      maxlength: [120, 'confirmedText must not exceed 120 characters'],
      validate: {
        validator(value) {
          if (value === null || value === undefined) {
            return true;
          }
          return typeof value === 'string' && value.trim().length > 0 && value.trim().length <= 120;
        },
        message: 'confirmedText must be null or a non-empty string up to 120 characters',
      },
    },
    confirmationSource: {
      type: String,
      default: null,
      enum: {
        values: ['predicted', 'alternative', 'manual', null],
        message: 'confirmationSource must be predicted, alternative, manual, or null',
      },
    },
    confirmedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    strict: true,
  }
);

const Recognition =
  mongoose.models.Recognition || mongoose.model('Recognition', recognitionSchema);

export default Recognition;
