import { HttpError } from '../middleware/error.middleware.js';

/**
 * Compute consecutive-frame pixel-difference motion statistics from 8-bit grayscale frames.
 *
 * @param {{
 *   frames: Array<Buffer | Uint8Array>;
 *   width: number;
 *   height: number;
 *   duration: number;
 *   sampleFps: number;
 *   motionThreshold: number;
 * }} input
 * @returns {{
 *   framesAnalyzed: number;
 *   motionScore: number;
 *   motionTimeline: Array<{ timestamp: number; motionPercentage: number }>;
 * }}
 */
export function analyzeGrayscaleMotion({
  frames,
  width,
  height,
  duration,
  sampleFps,
  motionThreshold,
}) {
  if (!Array.isArray(frames) || frames.length < 2) {
    throw new HttpError(400, 'At least two sampled frames are required for motion analysis');
  }

  if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0) {
    throw new HttpError(400, 'Analysis dimensions must be positive integers');
  }

  if (!Number.isFinite(duration) || duration <= 0) {
    throw new HttpError(400, 'Video duration must be a positive finite number');
  }

  if (!Number.isFinite(sampleFps) || sampleFps <= 0) {
    throw new HttpError(400, 'Sample frame rate must be a positive finite number');
  }

  if (!Number.isInteger(motionThreshold) || motionThreshold < 0 || motionThreshold >= 255) {
    throw new HttpError(400, 'Motion threshold must be an integer between 0 and 254');
  }

  const totalPixels = width * height;
  for (let idx = 0; idx < frames.length; idx += 1) {
    const frame = frames[idx];
    const isByteArray = Buffer.isBuffer(frame) || frame instanceof Uint8Array;
    if (!isByteArray || frame.length !== totalPixels) {
      throw new HttpError(400, `Sampled frame ${idx} does not match expected ${width}x${height} dimensions`);
    }
  }

  const pairCount = frames.length - 1;
  const nominalInterval = 1 / sampleFps;
  const motionTimeline = [];
  let percentageSum = 0;

  for (let i = 1; i < frames.length; i += 1) {
    const prev = frames[i - 1];
    const curr = frames[i];
    let changedPixels = 0;

    for (let p = 0; p < totalPixels; p += 1) {
      const diff = curr[p] >= prev[p] ? curr[p] - prev[p] : prev[p] - curr[p];
      if (diff > motionThreshold) {
        changedPixels += 1;
      }
    }

    const rawPercentage = Math.min(100, Math.max(0, (changedPixels / totalPixels) * 100));
    percentageSum += rawPercentage;

    // Preserve the true sampling timestamp; only align a trailing boundary-rounding frame to duration.
    let timestamp = Number((i * nominalInterval).toFixed(3));
    if (timestamp > duration) {
      const roundedDuration = Number(duration.toFixed(3));
      const prevTimestamp = motionTimeline.length > 0 ? motionTimeline[motionTimeline.length - 1].timestamp : 0;
      const withinSampleWindow = timestamp - roundedDuration <= nominalInterval + 0.005;

      if (withinSampleWindow && roundedDuration > prevTimestamp) {
        timestamp = roundedDuration;
      } else {
        throw new HttpError(400, 'Sampled frame timestamps exceed video duration');
      }
    }

    motionTimeline.push({
      timestamp,
      motionPercentage: Number(rawPercentage.toFixed(2)),
    });
  }

  const rawMeanScore = Math.min(100, Math.max(0, percentageSum / pairCount));

  return {
    framesAnalyzed: frames.length,
    motionScore: Number(rawMeanScore.toFixed(2)),
    motionTimeline,
  };
}
