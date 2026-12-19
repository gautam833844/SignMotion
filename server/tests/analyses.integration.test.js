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
import Analysis from '../models/analysis.model.js';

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

describe('Analyses Persistence & History API Live MongoDB Integration Tests', () => {
  let fixtureDir;
  let uploadDir;
  let stationaryMp4;
  let movingMp4;
  const createdIds = [];

  before(async () => {
    const stamp = Date.now();
    fixtureDir = path.join(SERVER_ROOT, 'tmp', `analyses-int-fixtures-${stamp}`);
    uploadDir = path.join(SERVER_ROOT, 'tmp', `analyses-int-uploads-${stamp}`);
    await fs.mkdir(fixtureDir, { recursive: true });
    await fs.mkdir(uploadDir, { recursive: true });

    stationaryMp4 = path.join(fixtureDir, 'stationary.mp4');
    movingMp4 = path.join(fixtureDir, 'moving.mp4');

    await generateFixture([
      '-f', 'lavfi', '-i', 'color=c=black:s=320x240:r=10:d=2',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      stationaryMp4,
    ]);

    await generateFixture([
      '-f', 'lavfi', '-i', "color=c=black:s=320x240:r=10:d=2[bg];color=c=white:s=80x80:r=10:d=2[box];[bg][box]overlay=x='t*120':y=80",
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      movingMp4,
    ]);

    await connectDatabase(TEST_DB_URI);
  });

  after(async () => {
    // Clean up only the synthetic records created by this test suite.
    if (createdIds.length > 0) {
      await Analysis.deleteMany({ _id: { $in: createdIds } });
    }
    await disconnectDatabase();
    await fs.rm(fixtureDir, { recursive: true, force: true });
    await fs.rm(uploadDir, { recursive: true, force: true });
  });

  it('creates, lists with pagination, retrieves by id, and deletes synthetic analysis records cleanly', async () => {
    const app = createApp({ tempUploadDir: uploadDir });

    // 1. Create first record (stationary)
    const firstRes = await request(app)
      .post('/api/analyses')
      .attach('video', stationaryMp4, { filename: 'stationary.mp4', contentType: 'video/mp4' });

    assert.equal(firstRes.status, 201);
    assert.equal(firstRes.body.status, 'success');
    assert.ok(firstRes.body.data.id);
    assert.equal(firstRes.body.data.motionScore, 0);
    assert.ok(Array.isArray(firstRes.body.data.motionTimeline));
    createdIds.push(firstRes.body.data.id);

    // 2. Create second record (moving)
    const secondRes = await request(app)
      .post('/api/analyses')
      .attach('video', movingMp4, { filename: 'moving.mp4', contentType: 'video/mp4' });

    assert.equal(secondRes.status, 201);
    assert.equal(secondRes.body.data.motionScore, 5);
    assert.equal(secondRes.body.data.framesAnalyzed, 10);
    assert.equal(secondRes.body.data.motionTimeline.length, 9);
    createdIds.push(secondRes.body.data.id);

    assert.deepEqual(await fs.readdir(uploadDir), []);

    // 3. List history (newest first, timeline excluded)
    const listRes = await request(app).get('/api/analyses');
    assert.equal(listRes.status, 200);
    assert.equal(listRes.body.status, 'success');
    assert.ok(listRes.body.pagination.totalItems >= 2);
    assert.equal(listRes.body.pagination.limit, 10);
    assert.equal(listRes.body.data[0].id, secondRes.body.data.id);
    assert.equal('motionTimeline' in listRes.body.data[0], false);

    // 4. Paginate history (?page=2&limit=1)
    const pageTwoRes = await request(app).get('/api/analyses?page=2&limit=1');
    assert.equal(pageTwoRes.status, 200);
    assert.equal(pageTwoRes.body.data.length, 1);
    assert.equal(pageTwoRes.body.data[0].id, firstRes.body.data.id);
    assert.equal(pageTwoRes.body.pagination.page, 2);
    assert.equal(pageTwoRes.body.pagination.limit, 1);
    assert.equal(pageTwoRes.body.pagination.hasPrevPage, true);

    // 5. Retrieve complete record by ID
    const detailRes = await request(app).get(`/api/analyses/${secondRes.body.data.id}`);
    assert.equal(detailRes.status, 200);
    assert.equal(detailRes.body.data.id, secondRes.body.data.id);
    assert.equal(detailRes.body.data.motionScore, 5);
    assert.equal(detailRes.body.data.motionTimeline.length, 9);

    // 6. Nonexistent valid ObjectId -> 404
    const missingIdRes = await request(app).get('/api/analyses/000000000000000000000000');
    assert.equal(missingIdRes.status, 404);

    // 7. Delete second record, verify 404 on subsequent GET and DELETE
    const delRes = await request(app).delete(`/api/analyses/${secondRes.body.data.id}`);
    assert.equal(delRes.status, 200);
    assert.equal(delRes.body.data.id, secondRes.body.data.id);

    const afterDelGet = await request(app).get(`/api/analyses/${secondRes.body.data.id}`);
    assert.equal(afterDelGet.status, 404);

    const afterDelDelete = await request(app).delete(`/api/analyses/${secondRes.body.data.id}`);
    assert.equal(afterDelDelete.status, 404);

    // 8. Delete first synthetic record cleanly
    const delFirstRes = await request(app).delete(`/api/analyses/${firstRes.body.data.id}`);
    assert.equal(delFirstRes.status, 200);
  });

  it('keeps existing POST /api/videos/validate and POST /api/videos/analyze endpoints functional', async () => {
    const app = createApp({ tempUploadDir: uploadDir });

    const validateRes = await request(app)
      .post('/api/videos/validate')
      .attach('video', movingMp4, { filename: 'moving.mp4', contentType: 'video/mp4' });
    assert.equal(validateRes.status, 200);
    assert.equal(validateRes.body.format, 'mp4');

    const analyzeRes = await request(app)
      .post('/api/videos/analyze')
      .attach('video', movingMp4, { filename: 'moving.mp4', contentType: 'video/mp4' });
    assert.equal(analyzeRes.status, 200);
    assert.equal(analyzeRes.body.motionScore, 5);
    assert.deepEqual(await fs.readdir(uploadDir), []);
  });
});
