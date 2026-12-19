import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { createApp } from '../app.js';
import { createRecognitionService } from '../services/recognition.service.js';
import { createRecognitionWorker } from '../services/recognitionWorker.service.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SERVER_ROOT = path.resolve(__dirname, '..');

function createMinimalMp4Buffer() {
  const buf = Buffer.alloc(32, 0);
  buf.writeUInt32BE(32, 0);
  buf.write('ftyp', 4, 'ascii');
  buf.write('isom', 8, 'ascii');
  return buf;
}

const FAKE_NODE_WORKER_SCRIPT = `
const readline = require('node:readline');
const fs = require('node:fs');
process.stdout.write(JSON.stringify({
  type: 'ready',
  model: { identifier: 'AI4Bharat/OpenHands-SL-GCN-INCLUDE-263', numClasses: 263, weightsFile: 'include_slgcn_weights.pt' },
  config: { modelComplexity: 2, maxDimension: 960, confidenceThreshold: 0.4, languageScope: 'ISL', recognitionMode: 'isolated' }
}) + '\\n');

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  if (!line.trim()) return;
  const req = JSON.parse(line);
  if (req.command === 'shutdown') {
    process.stdout.write(JSON.stringify({ requestId: req.requestId, ok: true, type: 'shutdown' }) + '\\n');
    process.exit(0);
  }
  const modeHint = req.videoPath || '';
  if (modeHint.includes('hang')) {
    return; // Deliberately hang without replying to test timeout/cancellation.
  }
  if (modeHint.includes('lock-then-hang')) {
    // Hold an open file descriptor until killed so test proves unlink runs strictly AFTER process exit.
    fs.openSync(req.videoPath, 'r');
    return;
  }
  if (modeHint.includes('crash')) {
    process.exit(2);
  }
  const delayMs = modeHint.includes('slow') ? 120 : 10;
  setTimeout(() => {
    process.stdout.write(JSON.stringify({
      requestId: req.requestId,
      ok: true,
      result: {
        recognitionStatus: modeHint.includes('uncertain') ? 'uncertain' : 'recognized',
        predictedSign: modeHint.includes('uncertain') ? null : 'Clock',
        predictionScore: modeHint.includes('uncertain') ? 0.28 : 0.995,
        topPredictions: [
          { rank: 1, label: 'Clock', rawGloss: '51. Clock', classId: 42, score: modeHint.includes('uncertain') ? 0.28 : 0.995 }
        ],
        languageScope: 'ISL',
        recognitionMode: 'isolated',
        framesProcessed: 50,
        detectionCoverage: {
          totalFrames: 50, poseDetectedFrames: 50, leftHandDetectedFrames: 20, rightHandDetectedFrames: 45,
          anyHandDetectedFrames: 45, bothHandsDetectedFrames: 20, usableFrames: 45,
          poseCoverage: 1, leftHandCoverage: 0.4, rightHandCoverage: 0.9, anyHandCoverage: 0.9,
          usableFrameRatio: 0.9, meanShoulderSpan: 0.21
        },
        videoMetadata: {
          containerFormat: 'mp4', fileSizeBytes: 2048, fps: 25, durationSeconds: 2,
          originalResolution: { width: 640, height: 480 },
          processedResolution: { width: 640, height: 480 },
          totalFramesDecoded: 50, temporalSampled: false
        },
        processingTimeMs: 42.5,
        stageTimingsMs: { decodeMs: 5, landmarkExtractionMs: 30, preprocessingMs: 1, modelInferenceMs: 6.5, totalMs: 42.5 },
        model: { identifier: 'AI4Bharat/OpenHands-SL-GCN-INCLUDE-263', numClasses: 263, weightsFile: 'include_slgcn_weights.pt' },
        thresholds: {
          min_usable_frames: 8, min_pose_coverage: 0.5, min_any_hand_coverage: 0.25,
          min_shoulder_span: 0.02, min_coord_std: 0.0001, min_confidence_threshold: 0.4, min_confidence_margin: 0.1
        },
        warnings: ['Scope notice test']
      }
    }) + '\\n');
  }, delayMs);
});
`;

describe('Recognition Worker Service Lifecycle & API Unit Tests', () => {
  let tempDir;
  let uploadDir;

  before(async () => {
    tempDir = path.join(SERVER_ROOT, 'tmp', `rec-worker-unit-${Date.now()}`);
    uploadDir = path.join(tempDir, 'uploads');
    await fs.mkdir(uploadDir, { recursive: true });
  });

  after(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('spawns without shell, tracks readiness, limits active job to 1, and enforces bounded queue', async () => {
    const { spawn } = await import('node:child_process');
    let observedShellOption = null;
    const syncWorker = createRecognitionWorker({
      pythonPath: process.execPath,
      cwd: SERVER_ROOT,
      scriptArgs: ['-e', FAKE_NODE_WORKER_SCRIPT],
      maxQueueSize: 1,
      timeoutMs: 2000,
      spawnFn: (cmd, args, opts) => {
        observedShellOption = opts.shell;
        return spawn(cmd, args, opts);
      },
    });

    assert.equal(syncWorker.getStatus().state, 'stopped');
    assert.equal(syncWorker.getStatus().ready, false);

    await syncWorker.start();
    assert.equal(observedShellOption, false);
    assert.equal(syncWorker.getStatus().state, 'ready');
    assert.equal(syncWorker.getStatus().ready, true);
    assert.equal(syncWorker.getStatus().model.loaded, true);

    const p1 = syncWorker.recognize({ videoPath: 'slow-1.mp4', language: 'ISL', mode: 'isolated' });
    const p2 = syncWorker.recognize({ videoPath: 'slow-2.mp4', language: 'ISL', mode: 'isolated' });

    await assert.rejects(
      () => syncWorker.recognize({ videoPath: 'overflow-3.mp4', language: 'ISL', mode: 'isolated' }),
      (err) => err.statusCode === 503 && /queue is full/i.test(err.message)
    );

    const [r1, r2] = await Promise.all([p1, p2]);
    assert.equal(r1.predictedSign, 'Clock');
    assert.equal(r2.predictedSign, 'Clock');
    assert.equal(syncWorker.getStatus().activeJobs, 0);
    assert.equal(syncWorker.getStatus().queuedJobs, 0);

    await syncWorker.shutdown();
    assert.equal(syncWorker.getStatus().state, 'stopped');
  });

  it('recovers from timeout and unexpected worker crash, and releases locked files before settling cancellation', async () => {
    const worker = createRecognitionWorker({
      pythonPath: process.execPath,
      cwd: SERVER_ROOT,
      scriptArgs: ['-e', FAKE_NODE_WORKER_SCRIPT],
      timeoutMs: 180,
      maxQueueSize: 2,
    });

    await worker.start();

    // 1. Timeout kills worker and respawns cleanly on next call
    await assert.rejects(
      () => worker.recognize({ videoPath: 'hang.mp4' }),
      (err) => err.statusCode === 504 && /timed out/i.test(err.message)
    );
    const recoveredAfterTimeout = await worker.recognize({ videoPath: 'normal.mp4' });
    assert.equal(recoveredAfterTimeout.predictedSign, 'Clock');
    assert.ok(worker.getStatus().restartCount >= 1);

    // 2. Crash recovery
    await assert.rejects(
      () => worker.recognize({ videoPath: 'crash.mp4' }),
      (err) => err.statusCode === 503 && /crashed/i.test(err.message)
    );
    const recoveredAfterCrash = await worker.recognize({ videoPath: 'normal2.mp4' });
    assert.equal(recoveredAfterCrash.predictedSign, 'Clock');
    assert.ok(worker.getStatus().restartCount >= 2);

    // 3. Cancellation while holding open file descriptor: must terminate worker BEFORE rejection settles so unlink works
    const lockedFile = path.join(tempDir, 'lock-then-hang-test.mp4');
    await fs.writeFile(lockedFile, createMinimalMp4Buffer());
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 70);

    await assert.rejects(
      () => worker.recognize({ videoPath: lockedFile, signal: controller.signal }),
      (err) => err.statusCode === 499 && /cancelled/i.test(err.message)
    );
    // Delete immediately right after settle — passes cleanly even on Windows if child exited!
    await fs.unlink(lockedFile);

    await worker.shutdown();
  });

  it('exposes GET /api/recognition/status and POST /api/recognition/analyze with validation, scope gating, DB persistence, and temp cleanup', async () => {
    const savedDocs = [];
    const fakeModel = {
      async create(payload) {
        const doc = {
          _id: '507f1f77bcf86cd799439099',
          ...payload,
          createdAt: new Date('2026-12-18T14:00:00.000Z'),
          updatedAt: new Date('2026-12-18T14:00:00.000Z'),
        };
        savedDocs.push(doc);
        return { toObject: () => doc };
      },
    };

    const worker = createRecognitionWorker({
      pythonPath: process.execPath,
      cwd: SERVER_ROOT,
      scriptArgs: ['-e', FAKE_NODE_WORKER_SCRIPT],
      timeoutMs: 2000,
    });

    const app = createApp({
      tempUploadDir: uploadDir,
      checkDatabaseReady: () => true,
      recognitionService: createRecognitionService({
        RecognitionModel: fakeModel,
        checkDatabaseReady: () => true,
      }),
      recognitionWorker: worker,
      probeVideo: async () => ({
        duration: 2.0,
        resolution: { width: 640, height: 480 },
        frameRate: 25,
        format: 'mp4',
      }),
    });

    try {
      const statusBefore = await request(app).get('/api/recognition/status');
      assert.equal(statusBefore.status, 200);
      assert.equal(statusBefore.body.data.languageScope, 'ISL');
      assert.equal(statusBefore.body.data.databaseReady, true);
      assert.equal(statusBefore.body.data.timeoutMs, 2000);

      // Unsupported language in query
      const badQueryLang = await request(app)
        .post('/api/recognition/analyze?language=JSL')
        .attach('video', createMinimalMp4Buffer(), { filename: 'clip.mp4', contentType: 'video/mp4' });
      assert.equal(badQueryLang.status, 400);
      assert.match(badQueryLang.body.message, /Unsupported sign language "JSL"/);
      assert.deepEqual(await fs.readdir(uploadDir), []);

      // Unsupported language & mode in multipart body
      const badBodyLang = await request(app)
        .post('/api/recognition/analyze')
        .field('language', 'ASL')
        .attach('video', createMinimalMp4Buffer(), { filename: 'clip.mp4', contentType: 'video/mp4' });
      assert.equal(badBodyLang.status, 400);
      assert.deepEqual(await fs.readdir(uploadDir), []);

      const badMode = await request(app)
        .post('/api/recognition/analyze')
        .field('mode', 'continuous')
        .attach('video', createMinimalMp4Buffer(), { filename: 'clip.mp4', contentType: 'video/mp4' });
      assert.equal(badMode.status, 400);
      assert.deepEqual(await fs.readdir(uploadDir), []);

      // Valid request stores record and returns contract fields
      const okRes = await request(app)
        .post('/api/recognition/analyze')
        .attach('video', createMinimalMp4Buffer(), { filename: 'clip.mp4', contentType: 'video/mp4' });

      assert.equal(okRes.status, 200);
      assert.equal(okRes.body.status, 'success');
      assert.equal(okRes.body.data.id, '507f1f77bcf86cd799439099');
      assert.equal(okRes.body.data.predictedSign, 'Clock');
      assert.equal(okRes.body.data.recognitionStatus, 'recognized');
      assert.equal(okRes.body.data.languageScope, 'ISL');
      assert.equal(okRes.body.data.model.identifier, 'AI4Bharat/OpenHands-SL-GCN-INCLUDE-263');
      assert.equal(savedDocs.length, 1);
      assert.deepEqual(await fs.readdir(uploadDir), []);
    } finally {
      await worker.shutdown();
    }
  });

  it('returns HTTP 503 when MongoDB is unavailable and deletes temp uploads on DB save failure', async () => {
    const failingWorker = createRecognitionWorker({
      pythonPath: process.execPath,
      cwd: SERVER_ROOT,
      scriptArgs: ['-e', FAKE_NODE_WORKER_SCRIPT],
    });

    const disconnectedApp = createApp({
      tempUploadDir: uploadDir,
      checkDatabaseReady: () => false,
      recognitionWorker: failingWorker,
      probeVideo: async () => ({
        duration: 2.0,
        resolution: { width: 640, height: 480 },
        frameRate: 25,
        format: 'mp4',
      }),
    });

    const offlineRes = await request(disconnectedApp)
      .post('/api/recognition/analyze')
      .attach('video', createMinimalMp4Buffer(), { filename: 'clip.mp4', contentType: 'video/mp4' });
    assert.equal(offlineRes.status, 503);
    assert.deepEqual(await fs.readdir(uploadDir), []);

    const dbErrorApp = createApp({
      tempUploadDir: uploadDir,
      checkDatabaseReady: () => true,
      recognitionService: createRecognitionService({
        RecognitionModel: {
          async create() {
            throw new Error('mongodb://secret:pass@localhost/signmotion lost');
          },
        },
        checkDatabaseReady: () => true,
      }),
      recognitionWorker: failingWorker,
      probeVideo: async () => ({
        duration: 2.0,
        resolution: { width: 640, height: 480 },
        frameRate: 25,
        format: 'mp4',
      }),
    });

    try {
      const saveFailRes = await request(dbErrorApp)
        .post('/api/recognition/analyze')
        .attach('video', createMinimalMp4Buffer(), { filename: 'clip.mp4', contentType: 'video/mp4' });
      assert.equal(saveFailRes.status, 503);
      assert.doesNotMatch(JSON.stringify(saveFailRes.body), /secret|mongodb/i);
      assert.deepEqual(await fs.readdir(uploadDir), []);
    } finally {
      await failingWorker.shutdown();
    }
  });

  it('serves vocabulary, validates history pagination/IDs, and updates confirmedText independently', async () => {
    const app = createApp({
      tempUploadDir: uploadDir,
      checkDatabaseReady: () => true,
      recognitionWorker: createRecognitionWorker({
        pythonPath: process.execPath,
        cwd: SERVER_ROOT,
        scriptArgs: ['-e', FAKE_NODE_WORKER_SCRIPT],
      }),
    });

    // Real vocabulary CSV endpoint (263 isolated ISL glosses)
    const vocabRes = await request(app).get('/api/recognition/vocabulary');
    assert.equal(vocabRes.status, 200);
    assert.equal(vocabRes.body.data.languageScope, 'ISL');
    assert.equal(vocabRes.body.data.totalCount, 263);
    assert.equal(vocabRes.body.data.items.length, 263);
    assert.ok(vocabRes.body.data.categories.length >= 10);

    // Invalid pagination & invalid ObjectIds
    const badPage = await request(app).get('/api/recognition/records?page=0');
    assert.equal(badPage.status, 400);
    const badLimit = await request(app).get('/api/recognition/records?limit=51');
    assert.equal(badLimit.status, 400);

    const badGetId = await request(app).get('/api/recognition/records/not-an-id');
    assert.equal(badGetId.status, 400);
    const badPatchId = await request(app)
      .patch('/api/recognition/records/not-an-id')
      .send({ confirmedText: 'Clock' });
    assert.equal(badPatchId.status, 400);
    const badDeleteId = await request(app).delete('/api/recognition/records/not-an-id');
    assert.equal(badDeleteId.status, 400);

    // Confirmation validation
    const emptyText = await request(app)
      .patch('/api/recognition/records/507f1f77bcf86cd799439099')
      .send({ confirmedText: '   ' });
    assert.equal(emptyText.status, 400);

    const longText = await request(app)
      .patch('/api/recognition/records/507f1f77bcf86cd799439099')
      .send({ confirmedText: 'x'.repeat(121) });
    assert.equal(longText.status, 400);

    const badSource = await request(app)
      .patch('/api/recognition/records/507f1f77bcf86cd799439099')
      .send({ confirmedText: 'Clock', confirmationSource: 'unknown' });
    assert.equal(badSource.status, 400);

    // Filter parameter & trim boundary validation
    const badStatusFilter = await request(app).get('/api/recognition/records?status=invalid_state');
    assert.equal(badStatusFilter.status, 400);

    const badSearchLength = await request(app).get(
      `/api/recognition/records?search=${'a'.repeat(101)}`
    );
    assert.equal(badSearchLength.status, 400);

    const badTrim = await request(app)
      .post('/api/recognition/analyze')
      .field('trimStartSeconds', '5')
      .field('trimEndSeconds', '2')
      .attach('video', createMinimalMp4Buffer(), { filename: 'clip.mp4', contentType: 'video/mp4' });
    assert.equal(badTrim.status, 400);
    assert.deepEqual(await fs.readdir(uploadDir), []);
  });

  it('handles async stdin EPIPE without crashing Express and settles the active request exactly once', async () => {
    const { EventEmitter } = await import('node:events');
    const { PassThrough } = await import('node:stream');
    let spawnCount = 0;

    function createMockChild() {
      spawnCount += 1;
      const attempt = spawnCount;
      const child = new EventEmitter();
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      child.stdin = new PassThrough();
      child.exitCode = null;
      child.signalCode = null;
      child.killed = false;

      child.kill = () => {
        child.killed = true;
        child.exitCode = 1;
        queueMicrotask(() => child.emit('close', 1, null));
        return true;
      };

      const origWrite = child.stdin.write.bind(child.stdin);
      child.stdin.write = (chunk, ...rest) => {
        const line = String(chunk).trim();
        if (attempt === 1 && line) {
          // Simulate Python closing stdin asynchronously and emitting EPIPE right after write.
          const epipe = Object.assign(new Error('write EPIPE'), { code: 'EPIPE' });
          queueMicrotask(() => {
            child.stdin.emit('error', epipe);
            child.exitCode = 1;
            child.emit('close', 1, null);
          });
          return true;
        }
        if (attempt >= 2 && line) {
          const req = JSON.parse(line);
          if (req.command === 'shutdown') {
            child.exitCode = 0;
            queueMicrotask(() => child.emit('close', 0, null));
            return true;
          }
          queueMicrotask(() => {
            child.stdout.write(
              JSON.stringify({
                requestId: req.requestId,
                ok: true,
                result: { predictedSign: 'Clock', recognitionStatus: 'recognized' },
              }) + '\n'
            );
          });
          return true;
        }
        return origWrite(chunk, ...rest);
      };

      queueMicrotask(() => {
        child.stdout.write(
          JSON.stringify({
            type: 'ready',
            model: { identifier: 'mock', numClasses: 263, weightsFile: 'mock.pt' },
          }) + '\n'
        );
      });
      return child;
    }

    const worker = createRecognitionWorker({
      pythonPath: 'mock-python',
      cwd: SERVER_ROOT,
      timeoutMs: 1000,
      forceKillEscalationMs: 50,
      exitWaitTimeoutMs: 100,
      spawnFn: () => createMockChild(),
    });

    await worker.start();

    let settleCount = 0;
    const p1 = worker.recognize({ videoPath: 'epipe.mp4' }).then(
      () => {
        settleCount += 1;
        return 'resolved';
      },
      (err) => {
        settleCount += 1;
        return err;
      }
    );
    const outcome = await p1;
    assert.equal(settleCount, 1);
    assert.equal(outcome.statusCode, 503);
    assert.match(outcome.message, /communication failed/i);

    // Worker recovers cleanly on subsequent call.
    const recovered = await worker.recognize({ videoPath: 'recover.mp4' });
    assert.equal(recovered.predictedSign, 'Clock');
    assert.equal(spawnCount, 2);

    await worker.shutdown();
  });

  it('bounds hung worker termination, blocks unsafe reuse, and defers temp-file unlink until actual child exit', async () => {
    const { EventEmitter } = await import('node:events');
    const { PassThrough } = await import('node:stream');
    let killCalls = [];
    let spawnCount = 0;
    let releaseHungChild = null;

    const worker = createRecognitionWorker({
      pythonPath: 'mock-python',
      cwd: SERVER_ROOT,
      timeoutMs: 60,
      forceKillEscalationMs: 30,
      exitWaitTimeoutMs: 60,
      maxQueueSize: 2,
      spawnFn: () => {
        spawnCount += 1;
        const child = new EventEmitter();
        child.stdout = new PassThrough();
        child.stderr = new PassThrough();
        child.stdin = new PassThrough();
        child.exitCode = null;
        child.signalCode = null;
        child.killed = false;
        child.kill = (sig) => {
          killCalls.push(sig);
          // Deliberately refuse to emit 'close' to simulate an unkillable/hung OS child!
          return true;
        };
        releaseHungChild = () => {
          child.exitCode = 137;
          child.emit('close', 137, 'SIGKILL');
        };
        queueMicrotask(() => {
          child.stdout.write(
            JSON.stringify({
              type: 'ready',
              model: { identifier: 'mock', numClasses: 263, weightsFile: 'mock.pt' },
            }) + '\n'
          );
        });
        return child;
      },
    });

    const fakeApp = createApp({
      tempUploadDir: uploadDir,
      clientOrigin: 'http://localhost:5173',
      checkDatabaseReady: () => true,
      probeVideo: async () => ({
        duration: 2,
        resolution: { width: 640, height: 480 },
        frameRate: 25,
        format: 'mp4',
      }),
      recognitionWorker: worker,
      recognitionService: createRecognitionService({ checkDatabaseReady: () => true }),
    });

    await worker.start();
    const res = await request(fakeApp)
      .post('/api/recognition/analyze')
      .attach('video', createMinimalMp4Buffer(), { filename: 'hung.mp4', contentType: 'video/mp4' });

    assert.equal(res.status, 503);
    assert.match(res.body.message, /safely terminated/i);
    assert.ok(killCalls.includes('SIGTERM'));
    assert.ok(killCalls.includes('SIGKILL'));

    // Unsafe reuse/respawn is blocked while child exit remains unverified.
    assert.equal(worker.getStatus().ready, false);
    assert.equal(worker.getStatus().state, 'crashed');
    await assert.rejects(
      () => worker.recognize({ videoPath: 'second.mp4' }),
      (err) => err.statusCode === 503 && /safely terminated/i.test(err.message)
    );
    assert.equal(spawnCount, 1);

    // Temp file MUST remain on disk while the hung child has not yet exited (deferred cleanup).
    const beforeExitFiles = await fs.readdir(uploadDir);
    assert.equal(beforeExitFiles.length, 1);

    // Once the child actually exits, deferred cleanup removes the temp file automatically.
    releaseHungChild();
    await new Promise((resolve) => setTimeout(resolve, 60));
    const afterExitFiles = await fs.readdir(uploadDir);
    assert.deepEqual(afterExitFiles, []);

    await worker.shutdown();
  });
});
