import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildPlainTextReport,
  buildSafeRecognitionReport,
  formatDuration,
  formatFileSize,
  formatProcessingDuration,
  formatRatioPercent,
  formatRecognitionStatusLabel,
  ratioToPercentNumber,
} from '../src/utils/formatters.js';
import {
  ADVISORY_HAND_COVERAGE_THRESHOLD,
  ADVISORY_QUALITY_NOTE,
  ADVISORY_SCORE_MARGIN_THRESHOLD,
  getQualityAdvisoryWarnings,
} from '../src/utils/qualityWarnings.js';
import {
  MAX_VIDEO_DURATION_SECONDS,
  MAX_VIDEO_SIZE_BYTES,
  validateSelectedVideoFile,
  validateVideoDuration,
} from '../src/utils/videoValidation.js';

describe('qualityWarnings.js', () => {
  it('handles null, undefined, and empty records safely', () => {
    for (const input of [null, undefined, {}, 'invalid']) {
      const res = getQualityAdvisoryWarnings(input);
      assert.equal(res.lowHandCoverage, false);
      assert.equal(res.narrowMargin, false);
      assert.equal(res.scoreMargin, null);
      assert.deepEqual(res.warnings, []);
      assert.equal(res.advisoryNote, ADVISORY_QUALITY_NOTE);
    }
  });

  it('flags hand coverage strictly below 50% and ignores exact 50% boundary', () => {
    const below = getQualityAdvisoryWarnings({
      detectionCoverage: { anyHandCoverage: 0.3167 },
      topPredictions: [
        { rank: 1, label: 'Page', score: 0.724 },
        { rank: 2, label: 'Dog', score: 0.131 },
      ],
    });
    assert.equal(below.lowHandCoverage, true);
    assert.equal(below.narrowMargin, false);
    assert.equal(below.warnings.length, 1);
    assert.equal(below.warnings[0].code, 'low_hand_coverage');
    assert.match(below.warnings[0].message, /31\.67%/);

    const exact = getQualityAdvisoryWarnings({
      detectionCoverage: { anyHandCoverage: ADVISORY_HAND_COVERAGE_THRESHOLD },
      topPredictions: [
        { rank: 1, label: 'Clock', score: 0.55 },
        { rank: 2, label: 'Book', score: 0.40 },
      ],
    });
    assert.equal(exact.lowHandCoverage, false);
    assert.equal(exact.narrowMargin, false);
    assert.deepEqual(exact.warnings, []);
  });

  it('flags top-2 score margin strictly below 15 pp when both scores are finite', () => {
    const narrow = getQualityAdvisoryWarnings({
      detectionCoverage: { anyHandCoverage: 0.85 },
      topPredictions: [
        { rank: 1, label: 'A', score: 0.52 },
        { rank: 2, label: 'B', score: 0.41 },
      ],
    });
    assert.equal(narrow.lowHandCoverage, false);
    assert.equal(narrow.narrowMargin, true);
    assert.equal(narrow.warnings[0].code, 'narrow_top2_margin');
    assert.match(narrow.warnings[0].message, /11 percentage points/);

    const exact = getQualityAdvisoryWarnings({
      detectionCoverage: { anyHandCoverage: 0.85 },
      topPredictions: [
        { rank: 1, label: 'A', score: 0.50 + ADVISORY_SCORE_MARGIN_THRESHOLD },
        { rank: 2, label: 'B', score: 0.50 },
      ],
    });
    assert.equal(exact.narrowMargin, false);

    const missingSecond = getQualityAdvisoryWarnings({
      detectionCoverage: { anyHandCoverage: 0.85 },
      topPredictions: [{ rank: 1, label: 'A', score: 0.45 }],
    });
    assert.equal(missingSecond.narrowMargin, false);
    assert.equal(missingSecond.scoreMargin, null);

    const nonFinite = getQualityAdvisoryWarnings({
      detectionCoverage: { anyHandCoverage: Number.NaN },
      topPredictions: [
        { rank: 1, label: 'A', score: 0.5 },
        { rank: 2, label: 'B', score: null },
      ],
    });
    assert.equal(nonFinite.lowHandCoverage, false);
    assert.equal(nonFinite.narrowMargin, false);
  });

  it('emits both warnings simultaneously when both conditions apply', () => {
    const both = getQualityAdvisoryWarnings({
      detectionCoverage: { anyHandCoverage: 0.30 },
      topPredictions: [
        { rank: 1, label: 'A', score: 0.46 },
        { rank: 2, label: 'B', score: 0.40 },
      ],
    });
    assert.equal(both.lowHandCoverage, true);
    assert.equal(both.narrowMargin, true);
    assert.deepEqual(
      both.warnings.map((w) => w.code),
      ['low_hand_coverage', 'narrow_top2_margin']
    );
  });
});

describe('formatters.js', () => {
  it('formats durations, file sizes, processing time, and status labels safely', () => {
    assert.equal(formatDuration(10.0), '10s');
    assert.equal(formatDuration(3.52), '3.52s');
    assert.equal(formatDuration(null), '—');
    assert.equal(formatDuration(-1), '—');

    assert.equal(formatFileSize(512), '512 B');
    assert.equal(formatFileSize(2048), '2.0 KB');
    assert.equal(formatFileSize(2 * 1024 * 1024), '2.00 MB');
    assert.equal(formatFileSize(undefined), '—');

    assert.equal(formatProcessingDuration(450), '450 ms');
    assert.equal(formatProcessingDuration(2500), '2.5s');
    assert.equal(formatProcessingDuration(Number.NaN), '—');

    assert.equal(formatRecognitionStatusLabel('recognized'), 'Predicted');
    assert.equal(formatRecognitionStatusLabel('uncertain'), 'Uncertain');
    assert.equal(formatRecognitionStatusLabel('no_person_detected'), 'No Person Detected');
    assert.equal(formatRecognitionStatusLabel(null), 'Unknown');
  });

  it('never rounds scores strictly below 1.0 up to 100%', () => {
    assert.equal(formatRatioPercent(1), '100%');
    assert.equal(formatRatioPercent(0.999998), '99.99%');
    assert.equal(ratioToPercentNumber(0.999998), 99.99);
    assert.equal(formatRatioPercent(0.723993), '72.4%');
    assert.equal(formatRatioPercent(null), '—');
    assert.equal(ratioToPercentNumber(undefined), 0);
  });

  it('builds safe JSON and plain-text reports including advisory lines and non-verification note', () => {
    assert.equal(buildSafeRecognitionReport(null), null);
    assert.equal(buildPlainTextReport(null), '');

    const record = {
      id: 'rec-1',
      recognitionStatus: 'recognized',
      predictedSign: 'Page',
      predictionScore: 0.723993,
      confirmedText: 'Page',
      confirmationSource: 'predicted',
      topPredictions: [
        { rank: 1, label: 'Page', rawGloss: '38.Page', score: 0.52 },
        { rank: 2, label: 'Dog', rawGloss: '1.Dog', score: 0.41 },
      ],
      detectionCoverage: {
        totalFrames: 100,
        usableFrames: 32,
        poseCoverage: 1,
        anyHandCoverage: 0.32,
        leftHandCoverage: 0.32,
        rightHandCoverage: 0.25,
        usableFrameRatio: 0.32,
      },
      warnings: ['Scope notice'],
    };

    const txt = buildPlainTextReport(record);
    assert.match(txt, /User-Confirmed \/ Corrected Text: Page/);
    assert.match(txt, /does not independently verify linguistic meaning/i);
    assert.match(txt, /Low detected hand coverage \(32%, below 50%\)/);
    assert.match(txt, /Narrow gap between top two prediction scores \(11\.0 percentage points/);
  });
});

describe('videoValidation.js', () => {
  it('accepts valid MP4 and WebM files up to exact 25 MB boundary', () => {
    assert.deepEqual(
      validateSelectedVideoFile({ name: 'clock.mp4', type: 'video/mp4', size: MAX_VIDEO_SIZE_BYTES }),
      { valid: true, error: null }
    );
    assert.deepEqual(
      validateSelectedVideoFile({ name: 'sign.WEBM', type: 'video/webm', size: 1024 }),
      { valid: true, error: null }
    );
    // Allows empty browser MIME type when extension is valid
    assert.deepEqual(
      validateSelectedVideoFile({ name: 'clip.mp4', type: '', size: 1024 }),
      { valid: true, error: null }
    );
  });

  it('rejects missing, unsupported, empty, and oversized files', () => {
    assert.equal(validateSelectedVideoFile(null).valid, false);
    assert.equal(
      validateSelectedVideoFile({ name: 'clip.mov', type: 'video/quicktime', size: 1024 }).valid,
      false
    );
    assert.equal(
      validateSelectedVideoFile({ name: 'fake.mp4', type: 'image/png', size: 1024 }).valid,
      false
    );
    assert.equal(
      validateSelectedVideoFile({ name: 'empty.mp4', type: 'video/mp4', size: 0 }).valid,
      false
    );
    assert.equal(
      validateSelectedVideoFile({
        name: 'big.mp4',
        type: 'video/mp4',
        size: MAX_VIDEO_SIZE_BYTES + 1,
      }).valid,
      false
    );
  });

  it('validates duration boundaries and treats missing/non-positive durations as deferred to backend', () => {
    assert.deepEqual(validateVideoDuration(null), { valid: true, error: null });
    assert.deepEqual(validateVideoDuration(0), { valid: true, error: null });
    assert.deepEqual(validateVideoDuration(Number.NaN), { valid: true, error: null });
    assert.deepEqual(validateVideoDuration(MAX_VIDEO_DURATION_SECONDS), {
      valid: true,
      error: null,
    });
    const over = validateVideoDuration(MAX_VIDEO_DURATION_SECONDS + 0.1);
    assert.equal(over.valid, false);
    assert.match(over.error, /30s limit/);
  });
});
