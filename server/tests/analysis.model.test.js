import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import Analysis from '../models/analysis.model.js';

function createValidPayload(overrides = {}) {
  return {
    duration: 4.5,
    fileSize: 1_048_576,
    resolution: {
      width: 1280,
      height: 720,
    },
    framesAnalyzed: 5,
    motionScore: 42.5,
    motionTimeline: [
      { timestamp: 0.5, motionPercentage: 12.4 },
      { timestamp: 1.5, motionPercentage: 48.2 },
      { timestamp: 2.5, motionPercentage: 66.8 },
      { timestamp: 3.5, motionPercentage: 42.6 },
    ],
    ...overrides,
  };
}

describe('Analysis Mongoose Schema Validation', () => {
  it('validates valid motion analysis metadata and configures Mongoose timestamps', async () => {
    const doc = new Analysis(createValidPayload());
    await doc.validate();

    assert.equal(doc.duration, 4.5);
    assert.equal(doc.fileSize, 1_048_576);
    assert.equal(doc.resolution.width, 1280);
    assert.equal(doc.resolution.height, 720);
    assert.equal(doc.framesAnalyzed, 5);
    assert.equal(doc.motionScore, 42.5);
    assert.equal(doc.motionTimeline.length, 4);
    assert.ok(Analysis.schema.path('createdAt'), 'createdAt timestamp path must exist');
    assert.ok(Analysis.schema.path('updatedAt'), 'updatedAt timestamp path must exist');
  });

  it('strips unexpected non-schema fields such as file paths or raw media properties', async () => {
    const doc = new Analysis(
      createValidPayload({
        filePath: 'C:\\temp\\gesture.mp4',
        rawFrames: ['frame1'],
      })
    );
    await doc.validate();

    assert.equal(doc.get('filePath'), undefined);
    assert.equal(doc.get('rawFrames'), undefined);
  });

  it('rejects missing required fields', async () => {
    const requiredFields = [
      'duration',
      'fileSize',
      'resolution',
      'framesAnalyzed',
      'motionScore',
      'motionTimeline',
    ];

    for (const field of requiredFields) {
      const payload = createValidPayload();
      delete payload[field];
      const doc = new Analysis(payload);
      await assert.rejects(() => doc.validate(), (err) => err.name === 'ValidationError');
    }

    const missingWidth = new Analysis(createValidPayload({ resolution: { height: 720 } }));
    await assert.rejects(() => missingWidth.validate(), /Resolution width is required/);

    const missingHeight = new Analysis(createValidPayload({ resolution: { width: 1280 } }));
    await assert.rejects(() => missingHeight.validate(), /Resolution height is required/);
  });

  it('rejects invalid motion percentages on motionScore and motionTimeline entries', async () => {
    const negativeScore = new Analysis(createValidPayload({ motionScore: -0.1 }));
    await assert.rejects(() => negativeScore.validate(), /between 0 and 100/);

    const highScore = new Analysis(createValidPayload({ motionScore: 100.1 }));
    await assert.rejects(() => highScore.validate(), /between 0 and 100/);

    const invalidTimelineHigh = new Analysis(
      createValidPayload({
        motionTimeline: [{ timestamp: 1.0, motionPercentage: 105 }],
      })
    );
    await assert.rejects(() => invalidTimelineHigh.validate(), /between 0 and 100/);

    const invalidTimelineNegative = new Analysis(
      createValidPayload({
        motionTimeline: [{ timestamp: 1.0, motionPercentage: -5 }],
      })
    );
    await assert.rejects(() => invalidTimelineNegative.validate(), /between 0 and 100/);
  });

  it('rejects invalid video duration, fileSize, and resolution dimensions', async () => {
    const zeroDuration = new Analysis(createValidPayload({ duration: 0 }));
    await assert.rejects(() => zeroDuration.validate(), /Duration must be a positive finite number/);

    const negativeDuration = new Analysis(createValidPayload({ duration: -2 }));
    await assert.rejects(() => negativeDuration.validate(), /Duration must be a positive finite number/);

    const floatFileSize = new Analysis(createValidPayload({ fileSize: 1024.5 }));
    await assert.rejects(() => floatFileSize.validate(), /positive integer/);

    const zeroWidth = new Analysis(createValidPayload({ resolution: { width: 0, height: 720 } }));
    await assert.rejects(() => zeroWidth.validate(), /Resolution width must be a positive integer/);
  });

  it('rejects invalid frame counts below 2 or non-integer values', async () => {
    const singleFrame = new Analysis(
      createValidPayload({
        framesAnalyzed: 1,
        motionTimeline: [{ timestamp: 0.5, motionPercentage: 10 }],
      })
    );
    await assert.rejects(() => singleFrame.validate(), /at least 2/);

    const floatFrames = new Analysis(createValidPayload({ framesAnalyzed: 3.5 }));
    await assert.rejects(() => floatFrames.validate(), /at least 2/);
  });

  it('rejects invalid motionTimeline counts, ordering, negative timestamps, and out-of-duration timestamps', async () => {
    const emptyTimeline = new Analysis(createValidPayload({ motionTimeline: [] }));
    await assert.rejects(() => emptyTimeline.validate(), /1 to \(framesAnalyzed - 1\)/);

    const tooManyEntries = new Analysis(
      createValidPayload({
        framesAnalyzed: 3,
        motionTimeline: [
          { timestamp: 0.5, motionPercentage: 10 },
          { timestamp: 1.0, motionPercentage: 20 },
          { timestamp: 1.5, motionPercentage: 30 },
        ],
      })
    );
    await assert.rejects(() => tooManyEntries.validate(), /1 to \(framesAnalyzed - 1\)/);

    const unorderedTimeline = new Analysis(
      createValidPayload({
        motionTimeline: [
          { timestamp: 2.0, motionPercentage: 10 },
          { timestamp: 1.0, motionPercentage: 20 },
        ],
      })
    );
    await assert.rejects(() => unorderedTimeline.validate(), /strictly increasing timestamps/);

    const duplicateTimestamp = new Analysis(
      createValidPayload({
        motionTimeline: [
          { timestamp: 1.0, motionPercentage: 10 },
          { timestamp: 1.0, motionPercentage: 20 },
        ],
      })
    );
    await assert.rejects(() => duplicateTimestamp.validate(), /strictly increasing timestamps/);

    const exceedsDuration = new Analysis(
      createValidPayload({
        duration: 3.0,
        motionTimeline: [
          { timestamp: 1.0, motionPercentage: 10 },
          { timestamp: 3.5, motionPercentage: 20 },
        ],
      })
    );
    await assert.rejects(() => exceedsDuration.validate(), /within video duration/);

    const negativeTimestamp = new Analysis(
      createValidPayload({
        motionTimeline: [{ timestamp: -0.2, motionPercentage: 10 }],
      })
    );
    await assert.rejects(() => negativeTimestamp.validate(), /non-negative finite number/);
  });
});
