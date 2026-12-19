/**
 * Format a duration in seconds for display.
 * @param {number | null | undefined} seconds
 * @returns {string}
 */
export function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return '—';
  }
  return `${Number(seconds).toFixed(2).replace(/\.?0+$/, '')}s`;
}

/**
 * Format a byte count into KB or MB.
 * @param {number | null | undefined} bytes
 * @returns {string}
 */
export function formatFileSize(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return '—';
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Format video pixel dimensions.
 * @param {{ width?: number; height?: number } | null | undefined} resolution
 * @returns {string}
 */
export function formatResolution(resolution) {
  if (!resolution || !Number.isFinite(resolution.width) || !Number.isFinite(resolution.height)) {
    return '—';
  }
  return `${resolution.width} × ${resolution.height}`;
}

/**
 * Format a percentage value between 0 and 100.
 * @param {number | null | undefined} value
 * @returns {string}
 */
export function formatPercentage(value) {
  if (!Number.isFinite(value)) {
    return '—';
  }
  return `${Number(value).toFixed(2).replace(/\.?0+$/, '')}%`;
}

/**
 * Format an ISO timestamp into a readable local date/time string.
 * @param {string | null | undefined} isoString
 * @returns {string}
 */
export function formatTimestamp(isoString) {
  if (!isoString) {
    return '—';
  }
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return '—';
  }
  return date.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * Format a normalized 0..1 ratio (such as softmax score or detection coverage) as 0-100%.
 * Never displays a rounded 100% when the underlying value is strictly below 1.0.
 * @param {number | null | undefined} ratio
 * @returns {string}
 */
export function formatRatioPercent(ratio) {
  if (!Number.isFinite(ratio)) {
    return '—';
  }
  const clamped = Math.min(1, Math.max(0, ratio));
  if (clamped === 1) {
    return '100%';
  }
  const pct = clamped * 100;
  const formatted = pct >= 99.95 ? '99.99' : pct.toFixed(2).replace(/\.?0+$/, '');
  return `${formatted}%`;
}

/**
 * Convert a 0..1 ratio into a clamped 0..100 numeric percentage without rounding < 1 to 100.
 * @param {number | null | undefined} ratio
 * @returns {number}
 */
export function ratioToPercentNumber(ratio) {
  if (!Number.isFinite(ratio)) {
    return 0;
  }
  const clamped = Math.min(1, Math.max(0, ratio));
  if (clamped === 1) {
    return 100;
  }
  return Math.min(99.99, Number((clamped * 100).toFixed(2)));
}

/**
 * Format elapsed milliseconds cleanly for recognition processing and UI timers.
 * @param {number | null | undefined} ms
 * @returns {string}
 */
export function formatProcessingDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) {
    return '—';
  }
  if (ms < 1000) {
    return `${Math.round(ms)} ms`;
  }
  return `${(ms / 1000).toFixed(1)}s`;
}

/**
 * Map internal recognition status codes into concise user-facing labels.
 * @param {string | null | undefined} status
 * @returns {string}
 */
export function formatRecognitionStatusLabel(status) {
  switch (status) {
    case 'recognized':
      return 'Predicted';
    case 'uncertain':
      return 'Uncertain';
    case 'no_person_detected':
      return 'No Person Detected';
    case 'insufficient_pose_coverage':
      return 'Insufficient Pose';
    case 'insufficient_hand_coverage':
      return 'Insufficient Hands';
    case 'insufficient_usable_frames':
      return 'Insufficient Frames';
    case 'degenerate_skeleton':
      return 'Unusable Skeleton';
    default:
      return status || 'Unknown';
  }
}

/**
 * Build a sanitized JSON report object free of machine paths or raw skeletal landmarks.
 * @param {Record<string, any> | null | undefined} record
 */
export function buildSafeRecognitionReport(record) {
  if (!record) {
    return null;
  }

  return {
    id: record.id ?? null,
    createdAt: record.createdAt ?? null,
    recognitionStatus: record.recognitionStatus ?? null,
    predictedSign: record.predictedSign ?? null,
    predictionScorePercent: Number.isFinite(record.predictionScore)
      ? ratioToPercentNumber(record.predictionScore)
      : null,
    confirmedText: record.confirmedText ?? null,
    confirmationSource: record.confirmationSource ?? null,
    confirmedAt: record.confirmedAt ?? null,
    languageScope: record.languageScope ?? 'ISL',
    recognitionMode: record.recognitionMode ?? 'isolated',
    topPredictions: Array.isArray(record.topPredictions)
      ? record.topPredictions.slice(0, 5).map((item) => ({
          rank: item.rank,
          label: item.label,
          rawGloss: item.rawGloss,
          scorePercent: ratioToPercentNumber(item.score),
        }))
      : [],
    detectionCoverage: record.detectionCoverage
      ? {
          totalFrames: record.detectionCoverage.totalFrames,
          usableFrames: record.detectionCoverage.usableFrames,
          poseCoveragePercent: ratioToPercentNumber(record.detectionCoverage.poseCoverage),
          anyHandCoveragePercent: ratioToPercentNumber(record.detectionCoverage.anyHandCoverage),
          leftHandCoveragePercent: ratioToPercentNumber(record.detectionCoverage.leftHandCoverage),
          rightHandCoveragePercent: ratioToPercentNumber(record.detectionCoverage.rightHandCoverage),
          usableFrameRatioPercent: ratioToPercentNumber(record.detectionCoverage.usableFrameRatio),
        }
      : null,
    videoMetadata: record.videoMetadata
      ? {
          containerFormat: record.videoMetadata.containerFormat,
          fileSizeBytes: record.videoMetadata.fileSizeBytes,
          fps: record.videoMetadata.fps,
          durationSeconds: record.videoMetadata.durationSeconds,
          analyzedDurationSeconds:
            record.videoMetadata.analyzedDurationSeconds ?? record.videoMetadata.durationSeconds,
          trimApplied: Boolean(record.videoMetadata.trimApplied),
          trimRange: record.videoMetadata.trimRange ?? null,
          originalResolution: record.videoMetadata.originalResolution ?? null,
          processedResolution: record.videoMetadata.processedResolution ?? null,
          totalFramesDecoded: record.videoMetadata.totalFramesDecoded,
          temporalSampled: Boolean(record.videoMetadata.temporalSampled),
        }
      : null,
    processingTimeMs: record.processingTimeMs ?? null,
    stageTimingsMs: record.stageTimingsMs ?? null,
    model: record.model ?? null,
    warnings: Array.isArray(record.warnings) ? record.warnings : [],
  };
}

/**
 * Format a sanitized plain-text (.txt) recognition report preserving model predictions separately
 * from user-confirmed communication text.
 * @param {Record<string, any> | null | undefined} record
 * @returns {string}
 */
export function buildPlainTextReport(record) {
  const safe = buildSafeRecognitionReport(record);
  if (!safe) {
    return '';
  }

  const lines = [
    'SignMotion — Isolated ISL Recognition Report',
    '===========================================',
    `Record ID: ${safe.id || 'N/A'}`,
    `Created: ${formatTimestamp(safe.createdAt)}`,
    `Recognition Status: ${formatRecognitionStatusLabel(safe.recognitionStatus)} (${safe.recognitionStatus})`,
    `Language / Mode: ${safe.languageScope} · ${safe.recognitionMode}`,
    '',
    'Text Output',
    '-----------',
    `Model Predicted Sign: ${safe.predictedSign || 'None (unconfirmed / rejected)'}`,
    `Model Prediction Score (uncalibrated): ${
      safe.predictionScorePercent !== null ? `${safe.predictionScorePercent}%` : 'N/A'
    }`,
    `User-Confirmed / Corrected Text: ${safe.confirmedText || 'Not confirmed'}`,
    `Confirmation Source: ${safe.confirmationSource || 'N/A'}`,
    'Note: User-confirmed text records chosen wording only; it does not independently verify linguistic meaning.',
    '',
    'Top Alternative Predictions',
    '---------------------------',
  ];

  if (safe.topPredictions.length === 0) {
    lines.push('None');
  } else {
    for (const item of safe.topPredictions) {
      lines.push(`#${item.rank}: ${item.label} (${item.scorePercent}%)`);
    }
  }

  lines.push('', 'Video & Coverage Summary', '------------------------');
  if (safe.videoMetadata) {
    lines.push(
      `Format / Size: ${safe.videoMetadata.containerFormat?.toUpperCase()} · ${formatFileSize(
        safe.videoMetadata.fileSizeBytes
      )}`,
      `Original Duration: ${formatDuration(safe.videoMetadata.durationSeconds)}`,
      `Analyzed Duration: ${formatDuration(safe.videoMetadata.analyzedDurationSeconds)}${
        safe.videoMetadata.trimApplied && safe.videoMetadata.trimRange
          ? ` (Trimmed ${safe.videoMetadata.trimRange.startSeconds}s–${safe.videoMetadata.trimRange.endSeconds}s)`
          : ''
      }`,
      `Resolution: ${formatResolution(safe.videoMetadata.originalResolution)} -> ${formatResolution(
        safe.videoMetadata.processedResolution
      )} @ ${safe.videoMetadata.fps} fps`
    );
  }
  lines.push(`Processing Time: ${formatProcessingDuration(safe.processingTimeMs)}`);

  if (safe.detectionCoverage) {
    lines.push(
      `Body Pose Coverage: ${safe.detectionCoverage.poseCoveragePercent}%`,
      `Any Hand Coverage: ${safe.detectionCoverage.anyHandCoveragePercent}%`,
      `Usable Frames: ${safe.detectionCoverage.usableFrames} / ${safe.detectionCoverage.totalFrames}`
    );
  }

  lines.push(
    '',
    'Model & Limitations',
    '-------------------',
    `Model: ${safe.model?.identifier || 'AI4Bharat/OpenHands-SL-GCN-INCLUDE-263'} (${
      safe.model?.numClasses ?? 263
    } classes)`
  );
  if (safe.detectionCoverage && safe.detectionCoverage.anyHandCoveragePercent < 50) {
    lines.push(
      `- Advisory: Low detected hand coverage (${safe.detectionCoverage.anyHandCoveragePercent}%, below 50%). Not a guarantee of accuracy or language detection.`
    );
  }
  if (
    safe.topPredictions.length >= 2 &&
    Number.isFinite(safe.topPredictions[0].scorePercent) &&
    Number.isFinite(safe.topPredictions[1].scorePercent)
  ) {
    const pp = safe.topPredictions[0].scorePercent - safe.topPredictions[1].scorePercent;
    if (pp < 15) {
      lines.push(
        `- Advisory: Narrow gap between top two prediction scores (${pp.toFixed(1)} percentage points, below 15 pp). Review alternative candidates.`
      );
    }
  }
  for (const w of safe.warnings) {
    lines.push(`- ${w}`);
  }

  return `${lines.join('\n')}\n`;
}
