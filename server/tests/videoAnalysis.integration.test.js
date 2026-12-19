import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import request from 'supertest';
import { createApp } from '../app.js';
import { env } from '../config/env.js';
import Analysis from '../models/analysis.model.js';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SERVER_ROOT = path.resolve(__dirname, '..');

async function generateFixture(args) {
  await execFileAsync(env.ffmpegPath, ['-y', '-loglevel', 'error', ...args], {
    shell: false,
    timeout: 20_000,
    windowsHide: true,
  });
}

describe('Real FFmpeg/FFprobe Motion Analysis Integration Tests', () => {
  let fixtureDir;
  let uploadDir;
  let stationaryMp4;
  let movingMp4;
  let movingWebm;
  let corruptMp4;

  before(async () => {
    const stamp = Date.now();
    fixtureDir = path.join(SERVER_ROOT, 'tmp', `analysis-fixtures-${stamp}`);
    uploadDir = path.join(SERVER_ROOT, 'tmp', `analysis-uploads-${stamp}`);
    await fs.mkdir(fixtureDir, { recursive: true });
    await fs.mkdir(uploadDir, { recursive: true });

    stationaryMp4 = path.join(fixtureDir, 'stationary-2s.mp4');
    movingMp4 = path.join(fixtureDir, 'moving-box-2s.mp4');
    movingWebm = path.join(fixtureDir, 'moving-box-2s.webm');
    corruptMp4 = path.join(fixtureDir, 'corrupt.mp4');

    // Solid color stationary video (2s, 320x240, 10fps)
    await generateFixture([
      '-f', 'lavfi', '-i', 'color=c=black:s=320x240:r=10:d=2',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      stationaryMp4,
    ]);

    // Moving white rectangle sweeping horizontally across a black background
    const movingFilter =
      "color=c=black:s=320x240:r=10:d=2[bg];color=c=white:s=80x80:r=10:d=2[box];[bg][box]overlay=x='t*120':y=80";

    await generateFixture([
      '-f', 'lavfi', '-i', movingFilter,
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      movingMp4,
    ]);

    await generateFixture([
      '-f', 'lavfi', '-i', movingFilter,
      '-c:v', 'libvpx', '-pix_fmt', 'yuv420p', '-b:v', '300k',
      movingWebm,
    ]);

    await fs.writeFile(corruptMp4, 'invalid corrupt stream bytes');
  });

  after(async () => {
    await fs.rm(fixtureDir, { recursive: true, force: true });
    await fs.rm(uploadDir, { recursive: true, force: true });
  });

  it('analyzes stationary vs moving synthetic MP4 videos and produces Mongoose-compatible results', async () => {
    const app = createApp({ tempUploadDir: uploadDir });

    const stationaryRes = await request(app)
      .post('/api/videos/analyze')
      .attach('video', stationaryMp4, { filename: 'stationary.mp4', contentType: 'video/mp4' });

    assert.equal(stationaryRes.status, 200);
    assert.equal(stationaryRes.body.status, 'success');
    assert.equal(stationaryRes.body.motionScore, 0);
    assert.ok(stationaryRes.body.framesAnalyzed >= 2);
    assert.equal(stationaryRes.body.motionTimeline.length, stationaryRes.body.framesAnalyzed - 1);

    const movingRes = await request(app)
      .post('/api/videos/analyze')
      .attach('video', movingMp4, { filename: 'moving.mp4', contentType: 'video/mp4' });

    assert.equal(movingRes.status, 200);
    assert.equal(movingRes.body.status, 'success');
    assert.ok(movingRes.body.motionScore > 0, 'moving video must report positive motionScore');
    assert.ok(movingRes.body.motionScore > stationaryRes.body.motionScore);
    assert.deepEqual(movingRes.body.resolution, { width: 320, height: 240 });
    assert.ok(movingRes.body.framesAnalyzed >= 2);
    assert.equal(movingRes.body.motionTimeline.length, movingRes.body.framesAnalyzed - 1);

    // Validate compatibility with the Mongoose Analysis schema without persisting
    const doc = new Analysis({
      duration: movingRes.body.duration,
      fileSize: movingRes.body.fileSize,
      resolution: movingRes.body.resolution,
      framesAnalyzed: movingRes.body.framesAnalyzed,
      motionScore: movingRes.body.motionScore,
      motionTimeline: movingRes.body.motionTimeline,
    });
    await doc.validate();

    assert.deepEqual(await fs.readdir(uploadDir), []);
  });

  it('analyzes a real synthetic moving WebM video and cleans up temp file', async () => {
    const app = createApp({ tempUploadDir: uploadDir });

    const res = await request(app)
      .post('/api/videos/analyze')
      .attach('video', movingWebm, { filename: 'moving.webm', contentType: 'video/webm' });

    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'success');
    assert.ok(res.body.motionScore > 0);
    assert.equal(res.body.motionTimeline.length, res.body.framesAnalyzed - 1);
    assert.deepEqual(await fs.readdir(uploadDir), []);
  });

  it('rejects corrupt input and cleans up temp file', async () => {
    const app = createApp({ tempUploadDir: uploadDir });

    const res = await request(app)
      .post('/api/videos/analyze')
      .attach('video', corruptMp4, { filename: 'corrupt.mp4', contentType: 'video/mp4' });

    assert.equal(res.status, 400);
    assert.equal(res.body.status, 'error');
    assert.deepEqual(await fs.readdir(uploadDir), []);
  });

  it('handles real FFmpeg timeout on very short timeout budget and cleans up temp file', async () => {
    const app = createApp({
      tempUploadDir: uploadDir,
      ffmpegTimeoutMs: 1, // 1ms forces real FFmpeg process timeout
    });

    const res = await request(app)
      .post('/api/videos/analyze')
      .attach('video', movingMp4, { filename: 'moving.mp4', contentType: 'video/mp4' });

    assert.equal(res.status, 504);
    assert.equal(res.body.status, 'error');
    assert.deepEqual(await fs.readdir(uploadDir), []);
  });
});
