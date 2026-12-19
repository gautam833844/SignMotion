import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import Recognition from '../models/recognition.model.js';

function createValidRecognitionPayload(overrides = {}) {
  return {
    recognitionStatus: 'recognized',
    predictedSign: 'Clock',
    predictionScore: 0.999998,
    topPredictions: [
      { rank: 1, label: 'Clock', rawGloss: '51. Clock', classId: 42, score: 0.999998 },
      { rank: 2, label: 'Spring', rawGloss: '62. Spring', classId: 210, score: 0.000001 },
    ],
    languageScope: 'ISL',
    recognitionMode: 'isolated',
    framesProcessed: 84,
    detectionCoverage: {
      totalFrames: 84,
      poseDetectedFrames: 84,
      leftHandDetectedFrames: 42,
      rightHandDetectedFrames: 83,
      anyHandDetectedFrames: 83,
      bothHandsDetectedFrames: 42,
      usableFrames: 83,
      poseCoverage: 1,
      leftHandCoverage: 0.5,
      rightHandCoverage: 0.9881,
      anyHandCoverage: 0.9881,
      usableFrameRatio: 0.9881,
      meanShoulderSpan: 0.2145,
    },
    videoMetadata: {
      containerFormat: 'mp4',
      fileSizeBytes: 512_000,
      fps: 25,
      durationSeconds: 3.36,
      originalResolution: { width: 1920, height: 1080 },
      processedResolution: { width: 960, height: 540 },
      totalFramesDecoded: 84,
      temporalSampled: false,
    },
    processingTimeMs: 9120.5,
    stageTimingsMs: {
      decodeMs: 620.1,
      landmarkExtractionMs: 8460.2,
      preprocessingMs: 1.2,
      modelInferenceMs: 38.9,
      totalMs: 9120.5,
    },
    model: {
      identifier: 'AI4Bharat/OpenHands-SL-GCN-INCLUDE-263',
      numClasses: 263,
      weightsFile: 'include_slgcn_weights.pt',
    },
    thresholds: {
      min_usable_frames: 8,
      min_pose_coverage: 0.5,
      min_any_hand_coverage: 0.25,
      min_shoulder_span: 0.02,
      min_coord_std: 0.0001,
      min_confidence_threshold: 0.4,
      min_confidence_margin: 0.1,
    },
    warnings: ['Scope is limited to 263 isolated Indian Sign Language (ISL) word glosses.'],
    ...overrides,
  };
}

describe('Recognition Mongoose Schema Validation', () => {
  it('validates recognized and rejected metadata records and strips raw paths or landmarks', async () => {
    const valid = new Recognition(
      createValidRecognitionPayload({
        filePath: 'D:\\SignMotion\\server\\tmp\\uploads\\temp.mp4',
        rawLandmarks: [[0.1, 0.2, 0.3]],
      })
    );
    await valid.validate();
    assert.equal(valid.predictedSign, 'Clock');
    assert.equal(valid.languageScope, 'ISL');
    assert.equal(valid.recognitionMode, 'isolated');
    assert.equal(valid.get('filePath'), undefined);
    assert.equal(valid.get('rawLandmarks'), undefined);
    assert.ok(Recognition.schema.path('createdAt'));
    assert.ok(Recognition.schema.path('updatedAt'));

    const uncertain = new Recognition(
      createValidRecognitionPayload({
        recognitionStatus: 'uncertain',
        predictedSign: null,
        predictionScore: 0.32,
      })
    );
    await uncertain.validate();

    const noPerson = new Recognition(
      createValidRecognitionPayload({
        recognitionStatus: 'no_person_detected',
        predictedSign: null,
        predictionScore: null,
        topPredictions: [],
      })
    );
    await noPerson.validate();
  });

  it('rejects unsupported languages, modes, inconsistent predictions, and >5 candidates', async () => {
    await assert.rejects(
      () => new Recognition(createValidRecognitionPayload({ languageScope: 'ASL' })).validate(),
      /not a valid enum value/
    );

    await assert.rejects(
      () => new Recognition(createValidRecognitionPayload({ recognitionMode: 'continuous' })).validate(),
      /not a valid enum value/
    );

    await assert.rejects(
      () =>
        new Recognition(
          createValidRecognitionPayload({
            recognitionStatus: 'uncertain',
            predictedSign: 'Dog',
          })
        ).validate(),
      /predictedSign must be a non-empty string when recognized and null otherwise/
    );

    await assert.rejects(
      () =>
        new Recognition(
          createValidRecognitionPayload({
            recognitionStatus: 'recognized',
            predictedSign: null,
          })
        ).validate(),
      /predictedSign must be a non-empty string when recognized and null otherwise/
    );

    const sixCandidates = Array.from({ length: 6 }, (_, idx) => ({
      rank: idx + 1,
      label: `Sign${idx}`,
      rawGloss: `${idx}. Sign${idx}`,
      classId: idx,
      score: 0.1,
    }));
    await assert.rejects(
      () => new Recognition(createValidRecognitionPayload({ topPredictions: sixCandidates })).validate(),
      /topPredictions must contain at most 5 candidates/
    );

    const confirmed = new Recognition(
      createValidRecognitionPayload({
        confirmedText: 'Wristwatch',
        confirmationSource: 'manual',
        confirmedAt: new Date(),
      })
    );
    await confirmed.validate();
    assert.equal(confirmed.confirmedText, 'Wristwatch');
    assert.equal(confirmed.confirmationSource, 'manual');

    await assert.rejects(
      () =>
        new Recognition(
          createValidRecognitionPayload({
            confirmedText: 'a'.repeat(121),
            confirmationSource: 'manual',
          })
        ).validate(),
      /120 characters/
    );
  });
});
