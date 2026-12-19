import { analyzeGrayscaleMotion } from './motionAnalysis.service.js';
import { createConcurrencyLimiter } from '../utils/concurrencyLimiter.js';

export const SMART_TRIM_WARNING_MESSAGE =
  'Long inactive footage detected. Trimming the video may improve sign recognition.';

const DEFAULT_TRIM_CONFIG = {
  width: 160,
  height: 120,
  sampleFps: 4,
  maxFrames: 140, // Covers up to ~35s at 4 fps (0.25s temporal resolution)
  motionThreshold: 20,
  minClipDurationSeconds: 6.0,
  minPeakMotionPercent: 0.30,
  minInactiveSavedSeconds: 2.5,
  minInactiveRatio: 0.25,
  minEdgeInactiveSeconds: 2.0,
  maxBridgePauseSeconds: 1.5,
  padBeforeSeconds: 0.4,
  padAfterSeconds: 0.6,
  minSuggestedSpanSeconds: 0.8,
};

/**
 * Pure algorithm detecting unusually long repeated or near-identical frame runs at the edges
 * of a video clip and suggesting a trimmed active range when excess inactive footage exists.
 *
 * Explicitly conservative on short clips, uniform stationary holds, and zero-motion scenes so
 * stationary gestures or blank scenes are never silently stripped.
 *
 * @param {{
 *   duration: number;
 *   motionTimeline: Array<{ timestamp: number; motionPercentage: number }>;
 *   sampleFps?: number;
 * }} input
 */
export function analyzeMotionTimelineForTrim({
  duration,
  motionTimeline,
  sampleFps = DEFAULT_TRIM_CONFIG.sampleFps,
}) {
  const safeDuration = Number(Number(duration).toFixed(2));
  const emptyResult = {
    shouldSuggest: false,
    reason: 'no_excess_inactive_footage',
    message: null,
    originalDurationSeconds: safeDuration,
    suggestedStartSeconds: 0,
    suggestedEndSeconds: safeDuration,
    suggestedDurationSeconds: safeDuration,
    leadingInactiveSeconds: 0,
    trailingInactiveSeconds: 0,
    totalInactiveSavedSeconds: 0,
    peakMotionPercentage: 0,
    averageMotionPercentage: 0,
  };

  if (!Number.isFinite(safeDuration) || safeDuration <= 0) {
    return emptyResult;
  }

  if (safeDuration < DEFAULT_TRIM_CONFIG.minClipDurationSeconds) {
    return { ...emptyResult, reason: 'clip_already_short' };
  }

  if (!Array.isArray(motionTimeline) || motionTimeline.length < 2) {
    return { ...emptyResult, reason: 'insufficient_timeline_samples' };
  }

  let peakMotion = 0;
  let motionSum = 0;
  for (const point of motionTimeline) {
    const val = Number(point?.motionPercentage) || 0;
    if (val > peakMotion) {
      peakMotion = val;
    }
    motionSum += val;
  }

  const avgMotion = motionSum / motionTimeline.length;
  const roundedPeak = Number(peakMotion.toFixed(2));
  const roundedAvg = Number(avgMotion.toFixed(2));

  // Stationary signs or zero-motion scenes without localized activity bursts must not be trimmed.
  if (peakMotion < DEFAULT_TRIM_CONFIG.minPeakMotionPercent) {
    return {
      ...emptyResult,
      reason: peakMotion === 0 ? 'zero_motion_scene' : 'stationary_low_motion_scene',
      peakMotionPercentage: roundedPeak,
      averageMotionPercentage: roundedAvg,
    };
  }

  const activeThreshold = Math.max(0.15, Math.min(0.45, peakMotion * 0.12));
  const nominalStep = 1 / sampleFps;

  const activeTimes = [];
  for (const point of motionTimeline) {
    if ((Number(point.motionPercentage) || 0) >= activeThreshold) {
      activeTimes.push(Number(point.timestamp));
    }
  }

  if (activeTimes.length === 0) {
    return {
      ...emptyResult,
      reason: 'no_localized_activity',
      peakMotionPercentage: roundedPeak,
      averageMotionPercentage: roundedAvg,
    };
  }

  // Group contiguous active motion timestamps (bridging natural brief pauses <= 1.5s mid-sign)
  // and select the dominant active span so isolated tiny trailing noise doesn't prevent trimming.
  const clusters = [];
  let clusterStart = activeTimes[0];
  let clusterEnd = activeTimes[0];
  let clusterScore = 0;

  const findPointScore = (ts) => {
    const match = motionTimeline.find((p) => Number(p.timestamp) === ts);
    return match ? Number(match.motionPercentage) || 0 : 0;
  };

  clusterScore = findPointScore(activeTimes[0]);
  for (let i = 1; i < activeTimes.length; i += 1) {
    const ts = activeTimes[i];
    if (ts - clusterEnd <= DEFAULT_TRIM_CONFIG.maxBridgePauseSeconds) {
      clusterEnd = ts;
      clusterScore += findPointScore(ts);
    } else {
      clusters.push({ start: clusterStart, end: clusterEnd, score: clusterScore });
      clusterStart = ts;
      clusterEnd = ts;
      clusterScore = findPointScore(ts);
    }
  }
  clusters.push({ start: clusterStart, end: clusterEnd, score: clusterScore });

  // Merge clusters if they span most of the active motion, or pick the primary dominant cluster
  // when outlier noise/jitter is tiny (< 10% of peak cluster score) far away across static frames.
  let bestCluster = clusters[0];
  for (const cluster of clusters) {
    if (cluster.score > bestCluster.score) {
      bestCluster = cluster;
    }
  }

  let selectedStart = bestCluster.start;
  let selectedEnd = bestCluster.end;
  for (const cluster of clusters) {
    if (cluster.score >= bestCluster.score * 0.15) {
      selectedStart = Math.min(selectedStart, cluster.start);
      selectedEnd = Math.max(selectedEnd, cluster.end);
    }
  }

  const rawActiveStart = Math.max(0, selectedStart - nominalStep);
  const rawActiveEnd = Math.min(safeDuration, selectedEnd);

  const leadingInactiveSeconds = Number(rawActiveStart.toFixed(2));
  const trailingInactiveSeconds = Number(Math.max(0, safeDuration - rawActiveEnd).toFixed(2));

  const paddedStart = Number(
    Math.max(0, rawActiveStart - DEFAULT_TRIM_CONFIG.padBeforeSeconds).toFixed(1)
  );
  const paddedEnd = Number(
    Math.min(safeDuration, rawActiveEnd + DEFAULT_TRIM_CONFIG.padAfterSeconds).toFixed(1)
  );

  const suggestedSpan = Number((paddedEnd - paddedStart).toFixed(2));
  const savedSeconds = Number(Math.max(0, safeDuration - suggestedSpan).toFixed(2));
  const inactiveRatio = savedSeconds / safeDuration;

  const hasSufficientEdgeIdle =
    leadingInactiveSeconds >= DEFAULT_TRIM_CONFIG.minEdgeInactiveSeconds ||
    trailingInactiveSeconds >= DEFAULT_TRIM_CONFIG.minEdgeInactiveSeconds;

  const shouldSuggest =
    suggestedSpan >= DEFAULT_TRIM_CONFIG.minSuggestedSpanSeconds &&
    hasSufficientEdgeIdle &&
    savedSeconds >= DEFAULT_TRIM_CONFIG.minInactiveSavedSeconds &&
    inactiveRatio >= DEFAULT_TRIM_CONFIG.minInactiveRatio;

  if (!shouldSuggest) {
    return {
      ...emptyResult,
      reason: 'no_excess_inactive_footage',
      leadingInactiveSeconds,
      trailingInactiveSeconds,
      peakMotionPercentage: roundedPeak,
      averageMotionPercentage: roundedAvg,
    };
  }

  return {
    shouldSuggest: true,
    reason: 'long_inactive_footage_detected',
    message: SMART_TRIM_WARNING_MESSAGE,
    originalDurationSeconds: safeDuration,
    suggestedStartSeconds: paddedStart,
    suggestedEndSeconds: paddedEnd,
    suggestedDurationSeconds: suggestedSpan,
    leadingInactiveSeconds,
    trailingInactiveSeconds,
    totalInactiveSavedSeconds: savedSeconds,
    peakMotionPercentage: roundedPeak,
    averageMotionPercentage: roundedAvg,
  };
}

/**
 * Create a lightweight trim-inspection service reusing FFprobe metadata + FFmpeg grayscale analysis.
 * @param {{
 *   probeVideo: (filePath: string) => Promise<{ duration: number }>;
 *   extractFramesForTrim: (filePath: string, opts: { signal?: AbortSignal }) => Promise<Buffer[]>;
 *   analyzeMotion?: typeof analyzeGrayscaleMotion;
 *   config?: Partial<typeof DEFAULT_TRIM_CONFIG>;
 * }} deps
 */
export function createTrimSuggestionService({
  probeVideo,
  extractFramesForTrim,
  analyzeMotion = analyzeGrayscaleMotion,
  config = {},
}) {
  const settings = { ...DEFAULT_TRIM_CONFIG, ...config };
  const limiter = createConcurrencyLimiter(2);

  return {
    /**
     * Inspect an already uploaded local MP4/WebM clip for long leading/trailing inactive segments.
     * @param {string} filePath
     * @param {{ signal?: AbortSignal }} [options]
     */
    async inspectTrimSuggestion(filePath, { signal } = {}) {
      const releaseSlot = limiter.acquire();
      try {
        const metadata = await probeVideo(filePath);
        if (metadata.duration < settings.minClipDurationSeconds) {
          return analyzeMotionTimelineForTrim({
            duration: metadata.duration,
            motionTimeline: [],
            sampleFps: settings.sampleFps,
          });
        }

        const frames = await extractFramesForTrim(filePath, { signal });
        const motion = analyzeMotion({
          frames,
          width: settings.width,
          height: settings.height,
          duration: metadata.duration,
          sampleFps: settings.sampleFps,
          motionThreshold: settings.motionThreshold,
        });

        return analyzeMotionTimelineForTrim({
          duration: metadata.duration,
          motionTimeline: motion.motionTimeline,
          sampleFps: settings.sampleFps,
        });
      } finally {
        releaseSlot();
      }
    },
  };
}

export { DEFAULT_TRIM_CONFIG };
