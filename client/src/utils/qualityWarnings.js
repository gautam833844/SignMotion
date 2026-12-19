import { formatRatioPercent } from './formatters.js';

export const ADVISORY_HAND_COVERAGE_THRESHOLD = 0.5;
export const ADVISORY_SCORE_MARGIN_THRESHOLD = 0.15;
export const ADVISORY_QUALITY_NOTE =
  'These are advisory quality indicators — not guarantees of accuracy or language detection. For better results, upload a well-framed video with clearly visible hands and one supported ISL sign.';

/**
 * Compute non-blocking advisory quality warnings from an existing recognition record.
 * Never alters backend recognition thresholds or blocks display of results.
 *
 * @param {Record<string, any> | null | undefined} record
 * @returns {{
 *   warnings: Array<{ code: 'low_hand_coverage' | 'narrow_top2_margin'; message: string }>;
 *   lowHandCoverage: boolean;
 *   narrowMargin: boolean;
 *   scoreMargin: number | null;
 *   advisoryNote: string;
 * }}
 */
export function getQualityAdvisoryWarnings(record) {
  const warnings = [];
  if (!record || typeof record !== 'object') {
    return {
      warnings,
      lowHandCoverage: false,
      narrowMargin: false,
      scoreMargin: null,
      advisoryNote: ADVISORY_QUALITY_NOTE,
    };
  }

  const anyHandCoverage = record?.detectionCoverage?.anyHandCoverage;
  const lowHandCoverage =
    Number.isFinite(anyHandCoverage) &&
    anyHandCoverage < ADVISORY_HAND_COVERAGE_THRESHOLD;

  if (lowHandCoverage) {
    warnings.push({
      code: 'low_hand_coverage',
      message: `Low detected hand coverage (${formatRatioPercent(anyHandCoverage)} of frames, below 50%). Inactive frames or occluded hands can make predictions unstable.`,
    });
  }

  let scoreMargin = null;
  let narrowMargin = false;
  const top = Array.isArray(record?.topPredictions) ? record.topPredictions : [];
  if (
    top.length >= 2 &&
    Number.isFinite(top[0]?.score) &&
    Number.isFinite(top[1]?.score)
  ) {
    scoreMargin = Math.max(0, top[0].score - top[1].score);
    if (scoreMargin < ADVISORY_SCORE_MARGIN_THRESHOLD) {
      narrowMargin = true;
      const ppDiff = (scoreMargin * 100).toFixed(1).replace(/\.0$/, '');
      warnings.push({
        code: 'narrow_top2_margin',
        message: `Narrow gap between the top two prediction scores (${ppDiff} percentage points, below 15 percentage points). Consider reviewing the alternative candidates.`,
      });
    }
  }

  return {
    warnings,
    lowHandCoverage,
    narrowMargin,
    scoreMargin,
    advisoryNote: ADVISORY_QUALITY_NOTE,
  };
}
