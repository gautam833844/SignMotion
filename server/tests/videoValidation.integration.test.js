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

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SERVER_ROOT = path.resolve(__dirname, '..');

async function generateFixture(args) {
  await execFileAsync(env.ffmpegPath, ['-y', '-loglevel', 'error', ...args], {
    shell: false,
    timeout: 15_000,
    windowsHide: true,
  });
}

describe('Real FFprobe Video Validation Integration Tests', () => {
  let fixtureDir;
  let uploadDir;
  let validMp4;
  let validWebm;
  let longMp4;
  let audioOnlyMp4;
  let corruptMp4;

  before(async () => {
    const stamp = Date.now();
    fixtureDir = path.join(SERVER_ROOT, 'tmp', `integration-fixtures-${stamp}`);
    uploadDir = path.join(SERVER_ROOT, 'tmp', `integration-uploads-${stamp}`);
    await fs.mkdir(fixtureDir, { recursive: true });
    await fs.mkdir(uploadDir, { recursive: true });

    validMp4 = path.join(fixtureDir, 'valid-2s.mp4');
    validWebm = path.join(fixtureDir, 'valid-2s.webm');
    longMp4 = path.join(fixtureDir, 'too-long-4s.mp4');
    audioOnlyMp4 = path.join(fixtureDir, 'audio-only.mp4');
    corruptMp4 = path.join(fixtureDir, 'corrupt.mp4');

    await generateFixture([
      '-f', 'lavfi', '-i', 'color=c=blue:s=320x240:r=15:d=2',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      validMp4,
    ]);

    await generateFixture([
      '-f', 'lavfi', '-i', 'color=c=green:s=320x240:r=15:d=2',
      '-c:v', 'libvpx', '-b:v', '200k',
      validWebm,
    ]);

    await generateFixture([
      '-f', 'lavfi', '-i', 'color=c=red:s=320x240:r=15:d=4',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      longMp4,
    ]);

    await generateFixture([
      '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono', '-t', '1',
      '-c:a', 'aac',
      audioOnlyMp4,
    ]);

    await fs.writeFile(corruptMp4, 'this is not a real mp4 video stream');
  });

  after(async () => {
    await fs.rm(fixtureDir, { recursive: true, force: true });
    await fs.rm(uploadDir, { recursive: true, force: true });
  });

  it('validates a real synthetic MP4 via FFprobe and cleans up temp file', async () => {
    const app = createApp({ tempUploadDir: uploadDir, maxVideoDurationSeconds: 15 });

    const res = await request(app)
      .post('/api/videos/validate')
      .attach('video', validMp4, { filename: 'gesture.mp4', contentType: 'video/mp4' });

    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'success');
    assert.equal(res.body.message, 'Video validated successfully');
    assert.ok(res.body.duration > 1.5 && res.body.duration <= 2.5);
    assert.ok(res.body.fileSize > 0);
    assert.deepEqual(res.body.resolution, { width: 320, height: 240 });
    assert.equal(res.body.frameRate, 15);
    assert.equal(res.body.format, 'mp4');
    assert.deepEqual(await fs.readdir(uploadDir), []);
  });

  it('validates a real synthetic WebM via FFprobe and cleans up temp file', async () => {
    const app = createApp({ tempUploadDir: uploadDir, maxVideoDurationSeconds: 15 });

    const res = await request(app)
      .post('/api/videos/validate')
      .attach('video', validWebm, { filename: 'gesture.webm', contentType: 'video/webm' });

    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'success');
    assert.deepEqual(res.body.resolution, { width: 320, height: 240 });
    assert.equal(res.body.frameRate, 15);
    assert.equal(res.body.format, 'webm');
    assert.deepEqual(await fs.readdir(uploadDir), []);
  });

  it('rejects a corrupt file disguised with .mp4 extension/MIME and cleans up temp file', async () => {
    const app = createApp({ tempUploadDir: uploadDir });

    const res = await request(app)
      .post('/api/videos/validate')
      .attach('video', corruptMp4, { filename: 'fake.mp4', contentType: 'video/mp4' });

    assert.equal(res.status, 400);
    assert.equal(res.body.status, 'error');
    assert.deepEqual(await fs.readdir(uploadDir), []);
  });

  it('rejects an audio-only MP4 with no video stream and cleans up temp file', async () => {
    const app = createApp({ tempUploadDir: uploadDir });

    const res = await request(app)
      .post('/api/videos/validate')
      .attach('video', audioOnlyMp4, { filename: 'audio.mp4', contentType: 'video/mp4' });

    assert.equal(res.status, 415);
    assert.equal(res.body.status, 'error');
    assert.deepEqual(await fs.readdir(uploadDir), []);
  });

  it('rejects a real MP4 exceeding MAX_VIDEO_DURATION_SECONDS and cleans up temp file', async () => {
    const app = createApp({ tempUploadDir: uploadDir, maxVideoDurationSeconds: 2 });

    const res = await request(app)
      .post('/api/videos/validate')
      .attach('video', longMp4, { filename: 'long.mp4', contentType: 'video/mp4' });

    assert.equal(res.status, 400);
    assert.equal(res.body.status, 'error');
    assert.match(res.body.message, /duration exceeds/i);
    assert.deepEqual(await fs.readdir(uploadDir), []);
  });
});
