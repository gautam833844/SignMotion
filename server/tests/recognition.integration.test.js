import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import request from 'supertest';
import { createApp } from '../app.js';
import { connectDatabase, disconnectDatabase } from '../config/database.js';
import { env } from '../config/env.js';
import Recognition from '../models/recognition.model.js';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SERVER_ROOT = path.resolve(__dirname, '..');
const TEST_DB_URI = 'mongodb://127.0.0.1:27017/signmotion_test';

async function generateFixture(args) {
  await execFileAsync(env.ffmpegPath, ['-y', '-loglevel', 'error', ...args], {
    shell: false,
    timeout: 20_000,
    windowsHide: true,
  });
}

describe('Real Python Worker + Express + MongoDB Recognition Integration Tests', () => {
  let fixtureDir;
  let uploadDir;
  let blankMp4;
  let clip20sMp4;
  let clip32sMp4;
  let corruptMp4;
  let app;
  const createdIds = [];

  before(async () => {
    const stamp = Date.now();
    fixtureDir = path.join(SERVER_ROOT, 'tmp', `rec-int-fixtures-${stamp}`);
    uploadDir = path.join(SERVER_ROOT, 'tmp', `rec-int-uploads-${stamp}`);
    await fs.mkdir(fixtureDir, { recursive: true });
    await fs.mkdir(uploadDir, { recursive: true });

    blankMp4 = path.join(fixtureDir, 'no-person.mp4');
    clip20sMp4 = path.join(fixtureDir, 'long-20s.mp4');
    clip32sMp4 = path.join(fixtureDir, 'too-long-32s.mp4');
    corruptMp4 = path.join(fixtureDir, 'corrupt.mp4');

    await generateFixture([
      '-f', 'lavfi', '-i', 'color=c=black:s=320x240:r=25:d=1.5',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      blankMp4,
    ]);
    await generateFixture([
      '-f', 'lavfi', '-i', 'color=c=black:s=160x120:r=10:d=20',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      clip20sMp4,
    ]);
    await generateFixture([
      '-f', 'lavfi', '-i', 'color=c=black:s=160x120:r=10:d=32',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      clip32sMp4,
    ]);
    await fs.writeFile(corruptMp4, Buffer.from('ftypisom-corrupt-header-payload-invalid'));

    await connectDatabase(TEST_DB_URI);
    app = createApp({ tempUploadDir: uploadDir });
    await app.locals.recognitionWorker.start();
  });

  after(async () => {
    await app?.locals.recognitionWorker?.shutdown();
    if (createdIds.length > 0) {
      await Recognition.deleteMany({ _id: { $in: createdIds } });
    }
    await disconnectDatabase();
    await fs.rm(fixtureDir, { recursive: true, force: true });
    await fs.rm(uploadDir, { recursive: true, force: true });
  });

  it('reports live ready worker status, rejects unsupported language, handles no-person video cleanly, and cleans temp uploads', async () => {
    const statusRes = await request(app).get('/api/recognition/status');
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.body.data.ready, true);
    assert.equal(statusRes.body.data.state, 'ready');
    assert.equal(statusRes.body.data.model.loaded, true);
    assert.equal(statusRes.body.data.model.numClasses, 263);
    assert.equal(statusRes.body.data.config.modelComplexity, 2);
    assert.equal(statusRes.body.data.config.maxDimension, 960);

    // Unsupported language request
    const aslRes = await request(app)
      .post('/api/recognition/analyze')
      .field('language', 'ASL')
      .attach('video', blankMp4, { filename: 'no-person.mp4', contentType: 'video/mp4' });
    assert.equal(aslRes.status, 400);
    assert.match(aslRes.body.message, /Only isolated Indian Sign Language/i);
    assert.deepEqual(await fs.readdir(uploadDir), []);

    // Corrupt disguised video rejected by FFprobe before Python inference
    const corruptRes = await request(app)
      .post('/api/recognition/analyze')
      .attach('video', corruptMp4, { filename: 'fake.mp4', contentType: 'video/mp4' });
    assert.equal(corruptRes.status, 400);
    assert.deepEqual(await fs.readdir(uploadDir), []);

    // Valid MP4 with no person detected -> HTTP 200 with predictedSign: null and saved MongoDB record
    const noPersonRes = await request(app)
      .post('/api/recognition/analyze')
      .attach('video', blankMp4, { filename: 'no-person.mp4', contentType: 'video/mp4' });

    assert.equal(noPersonRes.status, 200);
    assert.equal(noPersonRes.body.status, 'success');
    assert.ok(noPersonRes.body.data.id);
    createdIds.push(noPersonRes.body.data.id);

    assert.equal(noPersonRes.body.data.recognitionStatus, 'no_person_detected');
    assert.equal(noPersonRes.body.data.predictedSign, null);
    assert.equal(noPersonRes.body.data.predictionScore, null);
    assert.equal(noPersonRes.body.data.languageScope, 'ISL');
    assert.equal(noPersonRes.body.data.detectionCoverage.poseCoverage, 0);
    assert.equal(noPersonRes.body.data.model.identifier, 'AI4Bharat/OpenHands-SL-GCN-INCLUDE-263');
    assert.ok(Array.isArray(noPersonRes.body.data.warnings) && noPersonRes.body.data.warnings.length > 0);
    assert.deepEqual(await fs.readdir(uploadDir), []);

    // Confirm real MongoDB persistence and absence of raw paths
    const savedDoc = await Recognition.findById(noPersonRes.body.data.id).lean();
    assert.ok(savedDoc);
    assert.equal(savedDoc.recognitionStatus, 'no_person_detected');
    assert.equal(savedDoc.predictedSign, null);

    // Confirm paginated recognition history endpoint
    const listRes = await request(app).get('/api/recognition/records?page=1&limit=10');
    assert.equal(listRes.status, 200);
    assert.ok(listRes.body.data.some((item) => item.id === noPersonRes.body.data.id));
    assert.ok(listRes.body.pagination.totalItems >= 1);

    // Confirm updating confirmedText preserves original model predictedSign
    const patchRes = await request(app)
      .patch(`/api/recognition/records/${noPersonRes.body.data.id}`)
      .send({ confirmedText: 'Need water', confirmationSource: 'manual' });
    assert.equal(patchRes.status, 200);
    assert.equal(patchRes.body.data.confirmedText, 'Need water');
    assert.equal(patchRes.body.data.confirmationSource, 'manual');
    assert.equal(patchRes.body.data.predictedSign, null);
    assert.equal(patchRes.body.data.recognitionStatus, 'no_person_detected');

    // Confirm full detail retrieval by ID
    const detailRes = await request(app).get(`/api/recognition/records/${noPersonRes.body.data.id}`);
    assert.equal(detailRes.status, 200);
    assert.equal(detailRes.body.data.confirmedText, 'Need water');

    // Confirm complete-history search & status filtering work across MongoDB records
    const searchHitRes = await request(app).get(
      '/api/recognition/records?page=1&limit=10&search=Need%20water&status=no_person_detected'
    );
    assert.equal(searchHitRes.status, 200);
    assert.ok(searchHitRes.body.data.some((item) => item.id === noPersonRes.body.data.id));

    const searchMissRes = await request(app).get(
      '/api/recognition/records?page=1&limit=10&status=recognized&search=Need%20water'
    );
    assert.equal(searchMissRes.status, 200);
    assert.equal(
      searchMissRes.body.data.some((item) => item.id === noPersonRes.body.data.id),
      false
    );

    // Confirm 20s valid clip (<=30s limit) succeeds with trim range and records original vs analyzed durations
    const trimmed20sRes = await request(app)
      .post('/api/recognition/analyze')
      .field('trimStartSeconds', '0')
      .field('trimEndSeconds', '3')
      .attach('video', clip20sMp4, { filename: 'long-20s.mp4', contentType: 'video/mp4' });
    assert.equal(trimmed20sRes.status, 200);
    createdIds.push(trimmed20sRes.body.data.id);
    assert.equal(trimmed20sRes.body.data.videoMetadata.trimApplied, true);
    assert.ok(trimmed20sRes.body.data.videoMetadata.durationSeconds >= 19.5);
    assert.ok(trimmed20sRes.body.data.videoMetadata.analyzedDurationSeconds <= 3.5);
    assert.deepEqual(trimmed20sRes.body.data.videoMetadata.trimRange, {
      startSeconds: 0,
      endSeconds: 3,
    });
    assert.deepEqual(await fs.readdir(uploadDir), []);

    // Confirm >30s clip is rejected even if trim range is short
    const over30sRes = await request(app)
      .post('/api/recognition/analyze')
      .field('trimStartSeconds', '0')
      .field('trimEndSeconds', '3')
      .attach('video', clip32sMp4, { filename: 'too-long-32s.mp4', contentType: 'video/mp4' });
    assert.equal(over30sRes.status, 400);
    assert.match(over30sRes.body.message, /30 seconds/i);
    assert.deepEqual(await fs.readdir(uploadDir), []);

    // Confirm deletion and 404 thereafter
    const delRes = await request(app).delete(`/api/recognition/records/${noPersonRes.body.data.id}`);
    assert.equal(delRes.status, 200);
    const afterDelRes = await request(app).get(`/api/recognition/records/${noPersonRes.body.data.id}`);
    assert.equal(afterDelRes.status, 404);
  });
});
