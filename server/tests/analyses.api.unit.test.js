import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { createApp } from '../app.js';
import { createAnalysisService } from '../services/analysis.service.js';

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

describe('Analyses API Offline Validation & Database Error Handling Unit Tests', () => {
  let uploadDir;

  before(async () => {
    uploadDir = path.join(SERVER_ROOT, 'tmp', `analyses-unit-uploads-${Date.now()}`);
    await fs.mkdir(uploadDir, { recursive: true });
  });

  after(async () => {
    await fs.rm(uploadDir, { recursive: true, force: true });
  });

  it('returns HTTP 503 immediately when MongoDB is disconnected while /api/health stays 200', async () => {
    const app = createApp({
      tempUploadDir: uploadDir,
      checkDatabaseReady: () => false,
    });

    const healthRes = await request(app).get('/api/health');
    assert.equal(healthRes.status, 200);

    const postRes = await request(app)
      .post('/api/analyses')
      .attach('video', createMinimalMp4Buffer(), { filename: 'clip.mp4', contentType: 'video/mp4' });
    assert.equal(postRes.status, 503);
    assert.equal(postRes.body.status, 'error');
    assert.deepEqual(await fs.readdir(uploadDir), []);

    const listRes = await request(app).get('/api/analyses');
    assert.equal(listRes.status, 503);

    const getRes = await request(app).get('/api/analyses/507f1f77bcf86cd799439011');
    assert.equal(getRes.status, 503);

    const delRes = await request(app).delete('/api/analyses/507f1f77bcf86cd799439011');
    assert.equal(delRes.status, 503);
  });

  it('cleans up temporary uploaded video when database persistence fails after analysis', async () => {
    const failingModel = {
      async create() {
        throw new Error('mongodb+srv://secretUser:secretPass@cluster.example.net connection lost');
      },
    };

    const analysisService = createAnalysisService({
      AnalysisModel: failingModel,
      checkDatabaseReady: () => true,
    });

    const app = createApp({
      tempUploadDir: uploadDir,
      analysisService,
      probeVideo: async () => ({
        duration: 2.0,
        resolution: { width: 320, height: 240 },
        frameRate: 5,
        format: 'mp4',
      }),
      extractFrames: async () => [
        Buffer.alloc(320 * 240, 0),
        Buffer.alloc(320 * 240, 100),
      ],
    });

    const res = await request(app)
      .post('/api/analyses')
      .attach('video', createMinimalMp4Buffer(), { filename: 'clip.mp4', contentType: 'video/mp4' });

    assert.equal(res.status, 503);
    assert.deepEqual(res.body, {
      status: 'error',
      message: 'Database service is unavailable',
    });
    assert.doesNotMatch(JSON.stringify(res.body), /secretUser|secretPass|mongodb/i);
    assert.deepEqual(await fs.readdir(uploadDir), []);
  });

  it('rejects invalid pagination parameters and invalid ObjectIds with HTTP 400', async () => {
    const app = createApp({
      tempUploadDir: uploadDir,
      checkDatabaseReady: () => true,
    });

    for (const query of ['?page=0', '?page=-2', '?page=abc', '?limit=0', '?limit=51', '?limit=2.5']) {
      const res = await request(app).get(`/api/analyses${query}`);
      assert.equal(res.status, 400, `Expected 400 for query ${query}`);
    }

    for (const badId of ['not-an-objectid', '123456789012', 'zzzzzzzzzzzzzzzzzzzzzzzz']) {
      const getRes = await request(app).get(`/api/analyses/${badId}`);
      assert.equal(getRes.status, 400);

      const delRes = await request(app).delete(`/api/analyses/${badId}`);
      assert.equal(delRes.status, 400);
    }
  });

  it('rejects upload validation failures on POST /api/analyses and leaves zero temp files', async () => {
    const app = createApp({
      tempUploadDir: uploadDir,
      checkDatabaseReady: () => true,
    });

    const missingRes = await request(app).post('/api/analyses').field('note', 'empty');
    assert.equal(missingRes.status, 400);

    const unsupportedRes = await request(app)
      .post('/api/analyses')
      .attach('video', Buffer.from('plain text'), { filename: 'notes.txt', contentType: 'text/plain' });
    assert.equal(unsupportedRes.status, 415);

    assert.deepEqual(await fs.readdir(uploadDir), []);
  });
});
