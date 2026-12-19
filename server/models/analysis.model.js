import mongoose from 'mongoose';

const resolutionSchema = new mongoose.Schema(
  {
    width: {
      type: Number,
      required: [true, 'Resolution width is required'],
      validate: {
        validator: (value) => Number.isInteger(value) && value > 0,
        message: 'Resolution width must be a positive integer',
      },
    },
    height: {
      type: Number,
      required: [true, 'Resolution height is required'],
      validate: {
        validator: (value) => Number.isInteger(value) && value > 0,
        message: 'Resolution height must be a positive integer',
      },
    },
  },
  { _id: false }
);

const motionTimelineEntrySchema = new mongoose.Schema(
  {
    timestamp: {
      type: Number,
      required: [true, 'Timeline entry timestamp is required'],
      validate: {
        validator: (value) => Number.isFinite(value) && value >= 0,
        message: 'Timeline entry timestamp must be a non-negative finite number',
      },
    },
    motionPercentage: {
      type: Number,
      required: [true, 'Timeline entry motionPercentage is required'],
      min: [0, 'motionPercentage must be between 0 and 100'],
      max: [100, 'motionPercentage must be between 0 and 100'],
      validate: {
        validator: (value) => Number.isFinite(value) && value >= 0 && value <= 100,
        message: 'motionPercentage must be a finite number between 0 and 100',
      },
    },
  },
  { _id: false }
);

const analysisSchema = new mongoose.Schema(
  {
    duration: {
      type: Number,
      required: [true, 'Video duration is required'],
      validate: {
        validator: (value) => Number.isFinite(value) && value > 0,
        message: 'Duration must be a positive finite number in seconds',
      },
    },
    fileSize: {
      type: Number,
      required: [true, 'File size is required'],
      validate: {
        validator: (value) => Number.isInteger(value) && value > 0,
        message: 'fileSize must be a positive integer in bytes',
      },
    },
    resolution: {
      type: resolutionSchema,
      required: [true, 'Video resolution is required'],
    },
    framesAnalyzed: {
      type: Number,
      required: [true, 'framesAnalyzed is required'],
      validate: {
        validator: (value) => Number.isInteger(value) && value >= 2,
        message: 'framesAnalyzed must be an integer of at least 2',
      },
    },
    motionScore: {
      type: Number,
      required: [true, 'motionScore is required'],
      min: [0, 'motionScore must be between 0 and 100'],
      max: [100, 'motionScore must be between 0 and 100'],
      validate: {
        validator: (value) => Number.isFinite(value) && value >= 0 && value <= 100,
        message: 'motionScore must be a finite number between 0 and 100',
      },
    },
    motionTimeline: {
      type: [motionTimelineEntrySchema],
      required: [true, 'motionTimeline is required'],
      validate: {
        validator(timeline) {
          if (!Array.isArray(timeline) || timeline.length === 0) {
            return false;
          }

          if (Number.isInteger(this.framesAnalyzed) && timeline.length > this.framesAnalyzed - 1) {
            return false;
          }

          for (let i = 0; i < timeline.length; i += 1) {
            const entry = timeline[i];
            if (!entry || !Number.isFinite(entry.timestamp)) {
              return false;
            }
            if (Number.isFinite(this.duration) && this.duration > 0 && entry.timestamp > this.duration) {
              return false;
            }
            if (i > 0 && entry.timestamp <= timeline[i - 1].timestamp) {
              return false;
            }
          }

          return true;
        },
        message:
          'motionTimeline must contain 1 to (framesAnalyzed - 1) entries with strictly increasing timestamps within video duration',
      },
    },
  },
  {
    timestamps: true,
    strict: true,
  }
);

const Analysis = mongoose.models.Analysis || mongoose.model('Analysis', analysisSchema);

export default Analysis;
