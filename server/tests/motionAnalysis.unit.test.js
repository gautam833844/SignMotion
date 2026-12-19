import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { createApp } from '../app.js';
import { HttpError } from '../middleware/error.middleware.js';
import { extractGrayscaleFrames, FrameChunkAssembler } from '../services/frameExtractor.service.js';
import { analyzeGrayscaleMotion } from '../services/motionAnalysis.service.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SERVER_ROOT = path.resolve(__dirname, '..');

function makeFrame(width, height, fillValue = 0) {
  return Buffer.alloc(width * height, fillValue);
}

function createMockChildProcess() {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.exitCode = null;
  child.killed = false;
  child.kill = () => {
    child.killed = true;
    child.exitCode = 1;
    queueMicrotask(() => child.emit('close', 1));
    return true;
  };
  return child;
}

describe('Motion Analysis Algorithm & Frame Extraction Unit Tests', () => {
  let tempDir;
  let dummyMp4;

  before(async () => {
    tempDir = path.join(SERVER_ROOT, 'tmp', `motion-unit-${Date.now()}`);
    await fs.mkdir(tempDir, { recursive: true });
    dummyMp4 = path.join(tempDir, 'dummy.mp4');
    const buf = Buffer.alloc(32, 0);
    buf.writeUInt32BE(32, 0);
    buf.write('ftyp', 4, 'ascii');
    buf.write('isom', 8, 'ascii');
    await fs.writeFile(dummyMp4, buf);
  });

  after(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('returns 0% motion for identical grayscale frames', () => {
    const f1 = makeFrame(4, 4, 120);
    const f2 = makeFrame(4, 4, 120);
    const f3 = makeFrame(4, 4, 120);

    const result = analyzeGrayscaleMotion({
      frames: [f1, f2, f3],
      width: 4,
      height: 4,
      duration: 1.0,
      sampleFps: 5,
      motionThreshold: 25,
    });

    assert.equal(result.framesAnalyzed, 3);
    assert.equal(result.motionScore, 0);
    assert.deepEqual(result.motionTimeline, [
      { timestamp: 0.2, motionPercentage: 0 },
      { timestamp: 0.4, motionPercentage: 0 },
    ]);
  });

  it('returns 100% motion for completely different grayscale frames', () => {
    const black = makeFrame(4, 4, 0);
    const white = makeFrame(4, 4, 255);

    const result = analyzeGrayscaleMotion({
      frames: [black, white],
      width: 4,
      height: 4,
      duration: 1.0,
      sampleFps: 5,
      motionThreshold: 25,
    });

    assert.equal(result.framesAnalyzed, 2);
    assert.equal(result.motionScore, 100);
    assert.deepEqual(result.motionTimeline, [{ timestamp: 0.2, motionPercentage: 100 }]);
  });

  it('calculates expected motion percentage for partially changed frames', () => {
    const f1 = makeFrame(4, 2, 10); // 8 pixels
    const f2 = makeFrame(4, 2, 10);
    f2[0] = 60;
    f2[3] = 70;
    f2[7] = 200; // 3 of 8 pixels changed -> 37.5%

    const result = analyzeGrayscaleMotion({
      frames: [f1, f2],
      width: 4,
      height: 2,
      duration: 2.0,
      sampleFps: 2,
      motionThreshold: 25,
    });

    assert.equal(result.motionScore, 37.5);
    assert.deepEqual(result.motionTimeline, [{ timestamp: 0.5, motionPercentage: 37.5 }]);
  });

  it('treats pixel differences equal to threshold as unchanged and strictly above threshold as changed', () => {
    const f1 = Buffer.from([100, 100, 100, 100]);
    const f2 = Buffer.from([125, 75, 126, 74]); // diffs: 25 (ignore), 25 (ignore), 26 (count), 26 (count) -> 50%

    const result = analyzeGrayscaleMotion({
      frames: [f1, f2],
      width: 2,
      height: 2,
      duration: 1.0,
      sampleFps: 5,
      motionThreshold: 25,
    });

    assert.equal(result.motionScore, 50);
    assert.equal(result.motionTimeline[0].motionPercentage, 50);
  });

  it('rejects invalid frame dimensions and insufficient frames', () => {
    assert.throws(
      () =>
        analyzeGrayscaleMotion({
          frames: [makeFrame(4, 4, 0), makeFrame(4, 3, 0)],
          width: 4,
          height: 4,
          duration: 1.0,
          sampleFps: 5,
          motionThreshold: 25,
        }),
      (err) => err instanceof HttpError && err.statusCode === 400
    );

    assert.throws(
      () =>
        analyzeGrayscaleMotion({
          frames: [makeFrame(4, 4, 0)],
          width: 4,
          height: 4,
          duration: 1.0,
          sampleFps: 5,
          motionThreshold: 25,
        }),
      (err) => err instanceof HttpError && err.statusCode === 400
    );

    assert.throws(
      () =>
        analyzeGrayscaleMotion({
          frames: [],
          width: 4,
          height: 4,
          duration: 1.0,
          sampleFps: 5,
          motionThreshold: 25,
        }),
      (err) => err instanceof HttpError && err.statusCode === 400
    );
  });

  it('preserves exact sampling timestamps, aligns boundary rounding cleanly, and rejects excessive overflow', () => {
    const f0 = Buffer.from([0, 0, 0, 0, 0, 0]); // 6 pixels
    const f1 = Buffer.from([50, 0, 0, 0, 0, 0]); // 1/6 = 16.6666...%
    const f2 = Buffer.from([50, 50, 50, 0, 0, 0]); // 2/6 = 33.3333...%
    const f3 = Buffer.from([0, 0, 0, 0, 0, 0]); // 3/6 = 50%
    // Mean = (16.6666... + 33.3333... + 50) / 3 = 33.3333... -> 33.33

    const result = analyzeGrayscaleMotion({
      frames: [f0, f1, f2, f3],
      width: 3,
      height: 2,
      duration: 0.5, // nominal 3 / 5 = 0.6 within one sample step of 0.5; earlier timestamps stay 0.2, 0.4
      sampleFps: 5,
      motionThreshold: 25,
    });

    assert.equal(result.framesAnalyzed, 4);
    assert.equal(result.motionTimeline.length, 3);
    assert.equal(result.motionScore, 33.33);
    assert.deepEqual(
      result.motionTimeline.map((entry) => entry.timestamp),
      [0.2, 0.4, 0.5]
    );

    // Regression: container rounding like 1.999s with 11 frames at 5fps aligns only the final timestamp
    const elevenFrames = Array.from({ length: 11 }, () => makeFrame(2, 2, 0));
    const boundaryResult = analyzeGrayscaleMotion({
      frames: elevenFrames,
      width: 2,
      height: 2,
      duration: 1.999,
      sampleFps: 5,
      motionThreshold: 25,
    });
    assert.equal(boundaryResult.motionTimeline[0].timestamp, 0.2);
    assert.equal(boundaryResult.motionTimeline[8].timestamp, 1.8);
    assert.equal(boundaryResult.motionTimeline[9].timestamp, 1.999);

    // Reject truly excessive frames instead of compressing timestamps
    const sixFrames = Array.from({ length: 6 }, () => makeFrame(2, 2, 0));
    assert.throws(
      () =>
        analyzeGrayscaleMotion({
          frames: sixFrames,
          width: 2,
          height: 2,
          duration: 0.5,
          sampleFps: 5,
          motionThreshold: 25,
        }),
      (err) => err instanceof HttpError && err.statusCode === 400
    );
  });

  it('reconstructs frames across arbitrary chunk boundaries and rejects incomplete frames', () => {
    const assembler = new FrameChunkAssembler(6, 5);
    const frameA = Buffer.from([1, 2, 3, 4, 5, 6]);
    const frameB = Buffer.from([7, 8, 9, 10, 11, 12]);
    const combined = Buffer.concat([frameA, frameB]);

    // Feed irregular 1, 4, 3, 4 byte slices
    assembler.push(combined.subarray(0, 1));
    assembler.push(combined.subarray(1, 5));
    assembler.push(combined.subarray(5, 8));
    assembler.push(combined.subarray(8, 12));

    const frames = assembler.finalize();
    assert.equal(frames.length, 2);
    assert.deepEqual(frames[0], frameA);
    assert.deepEqual(frames[1], frameB);

    const incomplete = new FrameChunkAssembler(6, 5);
    incomplete.push(combined);
    incomplete.push(Buffer.from([99, 100]));
    assert.throws(() => incomplete.finalize(), /Incomplete raw video frame/);
  });

  it('rejects FFmpeg ENOENT, timeout, and rejects concurrent requests beyond limit with HTTP 503', async () => {
    await assert.rejects(
      () =>
        extractGrayscaleFrames(dummyMp4, {
          ffmpegPath: 'missing-ffmpeg-bin',
          width: 4,
          height: 4,
          sampleFps: 5,
          maxFrames: 10,
          timeoutMs: 1000,
          allowedDir: tempDir,
          spawnFn() {
            const child = createMockChildProcess();
            queueMicrotask(() => {
              const err = new Error('spawn ENOENT');
              err.code = 'ENOENT';
              child.emit('error', err);
            });
            return child;
          },
        }),
      (err) => err instanceof HttpError && err.statusCode === 500 && !err.message.includes('missing-ffmpeg-bin')
    );

    await assert.rejects(
      () =>
        extractGrayscaleFrames(dummyMp4, {
          ffmpegPath: 'ffmpeg',
          width: 4,
          height: 4,
          sampleFps: 5,
          maxFrames: 10,
          timeoutMs: 40,
          allowedDir: tempDir,
          spawnFn() {
            return createMockChildProcess();
          },
        }),
      (err) => err instanceof HttpError && err.statusCode === 504
    );

    const uploadDir = path.join(tempDir, 'concurrency-uploads');
    await fs.mkdir(uploadDir, { recursive: true });
    let markEnteredFirst;
    const enteredFirst = new Promise((resolve) => {
      markEnteredFirst = resolve;
    });
    let releaseFirst;
    const firstBlocked = new Promise((resolve) => {
      releaseFirst = resolve;
    });

    const app = createApp({
      tempUploadDir: uploadDir,
      maxConcurrentAnalyses: 1,
      probeVideo: async () => ({
        duration: 1.0,
        resolution: { width: 320, height: 240 },
        frameRate: 5,
        format: 'mp4',
      }),
      extractFrames: async () => {
        markEnteredFirst();
        await firstBlocked;
        return [makeFrame(320, 240, 0), makeFrame(320, 240, 0)];
      },
    });

    const mp4Buf = await fs.readFile(dummyMp4);
    const firstReq = request(app)
      .post('/api/videos/analyze')
      .attach('video', mp4Buf, { filename: 'first.mp4', contentType: 'video/mp4' })
      .then((res) => res);

    // Wait until firstReq has acquired the concurrency slot and entered extractFrames.
    await enteredFirst;

    const secondRes = await request(app)
      .post('/api/videos/analyze')
      .attach('video', mp4Buf, { filename: 'second.mp4', contentType: 'video/mp4' });
    assert.equal(secondRes.status, 503);

    releaseFirst();
    const firstRes = await firstReq;
    assert.equal(firstRes.status, 200);
    assert.deepEqual(await fs.readdir(uploadDir), []);
  });
});
