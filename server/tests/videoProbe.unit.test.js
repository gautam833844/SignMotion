import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { createApp } from '../app.js';
import { HttpError } from '../middleware/error.middleware.js';
import { probeVideoFile } from '../services/videoProbe.service.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SERVER_ROOT = path.resolve(__dirname, '..');

function createMinimalMp4Buffer(brand = 'isom') {
  const buf = Buffer.alloc(32, 0);
  buf.writeUInt32BE(32, 0);
  buf.write('ftyp', 4, 'ascii');
  buf.write(brand, 8, 'ascii');
  return buf;
}

describe('Video Upload Middleware & Mocked FFprobe Unit Tests', () => {
  let tempUploadDir;
  let sampleMp4Path;

  before(async () => {
    tempUploadDir = path.join(SERVER_ROOT, 'tmp', `unit-uploads-${Date.now()}`);
    await fs.mkdir(tempUploadDir, { recursive: true });
    sampleMp4Path = path.join(tempUploadDir, 'probe-unit-sample.mp4');
    await fs.writeFile(sampleMp4Path, createMinimalMp4Buffer('isom'));
  });

  after(async () => {
    await fs.rm(tempUploadDir, { recursive: true, force: true });
  });

  it('rejects external URLs and paths outside allowedDir in probeVideoFile', async () => {
    await assert.rejects(
      () =>
        probeVideoFile('https://example.com/video.mp4', {
          ffprobePath: 'ffprobe',
          timeoutMs: 1000,
          maxDurationSeconds: 15,
          allowedDir: tempUploadDir,
        }),
      (err) => err instanceof HttpError && err.statusCode === 400
    );

    await assert.rejects(
      () =>
        probeVideoFile(path.join(SERVER_ROOT, 'package.json'), {
          ffprobePath: 'ffprobe',
          timeoutMs: 1000,
          maxDurationSeconds: 15,
          allowedDir: tempUploadDir,
        }),
      (err) => err instanceof HttpError && err.statusCode === 400
    );
  });

  it('maps FFprobe missing executable (ENOENT), timeout, and corrupt exit errors cleanly', async () => {
    await assert.rejects(
      () =>
        probeVideoFile(sampleMp4Path, {
          ffprobePath: 'nonexistent-ffprobe-bin',
          timeoutMs: 1000,
          maxDurationSeconds: 15,
          allowedDir: tempUploadDir,
          execFileFn(_cmd, _args, _opts, cb) {
            const err = new Error('spawn ENOENT');
            err.code = 'ENOENT';
            cb(err);
          },
        }),
      (err) => err instanceof HttpError && err.statusCode === 500 && !err.message.includes('nonexistent-ffprobe-bin')
    );

    await assert.rejects(
      () =>
        probeVideoFile(sampleMp4Path, {
          ffprobePath: 'ffprobe',
          timeoutMs: 50,
          maxDurationSeconds: 15,
          allowedDir: tempUploadDir,
          execFileFn(_cmd, _args, _opts, cb) {
            const err = new Error('Process timed out');
            err.killed = true;
            err.signal = 'SIGTERM';
            cb(err);
          },
        }),
      (err) => err instanceof HttpError && err.statusCode === 504
    );

    await assert.rejects(
      () =>
        probeVideoFile(sampleMp4Path, {
          ffprobePath: 'ffprobe',
          timeoutMs: 1000,
          maxDurationSeconds: 15,
          allowedDir: tempUploadDir,
          execFileFn(_cmd, _args, _opts, cb) {
            const err = new Error('Invalid data found when processing input');
            err.code = 1;
            cb(err);
          },
        }),
      (err) => err instanceof HttpError && err.statusCode === 400
    );
  });

  it('rejects QuickTime MOV disguised as MP4, missing video stream, and excessive resolution', async () => {
    const movDisguisedPath = path.join(tempUploadDir, 'fake-mov.mp4');
    await fs.writeFile(movDisguisedPath, createMinimalMp4Buffer('qt  '));

    await assert.rejects(
      () =>
        probeVideoFile(movDisguisedPath, {
          ffprobePath: 'ffprobe',
          timeoutMs: 1000,
          maxDurationSeconds: 15,
          allowedDir: tempUploadDir,
          execFileFn(_cmd, _args, _opts, cb) {
            cb(
              null,
              JSON.stringify({
                format: { format_name: 'mov,mp4,m4a,3gp,3g2,mj2', duration: '2.0' },
                streams: [{ codec_type: 'video', codec_name: 'h264', width: 640, height: 480, avg_frame_rate: '30/1' }],
              })
            );
          },
        }),
      (err) => err instanceof HttpError && err.statusCode === 415
    );

    await assert.rejects(
      () =>
        probeVideoFile(sampleMp4Path, {
          ffprobePath: 'ffprobe',
          timeoutMs: 1000,
          maxDurationSeconds: 15,
          allowedDir: tempUploadDir,
          execFileFn(_cmd, _args, _opts, cb) {
            cb(
              null,
              JSON.stringify({
                format: { format_name: 'mov,mp4,m4a,3gp,3g2,mj2', duration: '2.0' },
                streams: [{ codec_type: 'audio', codec_name: 'aac' }],
              })
            );
          },
        }),
      (err) => err instanceof HttpError && err.statusCode === 415
    );

    await assert.rejects(
      () =>
        probeVideoFile(sampleMp4Path, {
          ffprobePath: 'ffprobe',
          timeoutMs: 1000,
          maxDurationSeconds: 15,
          allowedDir: tempUploadDir,
          execFileFn(_cmd, _args, _opts, cb) {
            cb(
              null,
              JSON.stringify({
                format: { format_name: 'mov,mp4,m4a,3gp,3g2,mj2', duration: '2.0' },
                streams: [{ codec_type: 'video', codec_name: 'h264', width: 7680, height: 4320, avg_frame_rate: '30/1' }],
              })
            );
          },
        }),
      (err) => err instanceof HttpError && err.statusCode === 400
    );
  });

  it('rejects missing video, unsupported file type, wrong field, multiple files, and oversized files with zero leftover temp files', async () => {
    const isolatedDir = path.join(tempUploadDir, 'upload-cases');
    await fs.mkdir(isolatedDir, { recursive: true });

    const mockedApp = createApp({
      tempUploadDir: isolatedDir,
      maxVideoSizeMb: 1,
      maxVideoSizeBytes: 512,
      probeVideo: async () => ({
        duration: 2.0,
        resolution: { width: 320, height: 240 },
        frameRate: 30,
        format: 'mp4',
      }),
    });

    // Missing video (empty multipart)
    const missingRes = await request(mockedApp).post('/api/videos/validate').field('note', 'no-file');
    assert.equal(missingRes.status, 400);

    // Unsupported file type (.txt)
    const badTypeRes = await request(mockedApp)
      .post('/api/videos/validate')
      .attach('video', Buffer.from('hello'), { filename: 'notes.txt', contentType: 'text/plain' });
    assert.equal(badTypeRes.status, 415);

    // Wrong field name
    const wrongFieldRes = await request(mockedApp)
      .post('/api/videos/validate')
      .attach('file', createMinimalMp4Buffer(), { filename: 'clip.mp4', contentType: 'video/mp4' });
    assert.equal(wrongFieldRes.status, 400);

    // Multiple uploaded files
    const multiFileRes = await request(mockedApp)
      .post('/api/videos/validate')
      .attach('video', createMinimalMp4Buffer(), { filename: 'one.mp4', contentType: 'video/mp4' })
      .attach('video', createMinimalMp4Buffer(), { filename: 'two.mp4', contentType: 'video/mp4' });
    assert.equal(multiFileRes.status, 400);

    // Oversized file (> 512 bytes)
    const oversizedRes = await request(mockedApp)
      .post('/api/videos/validate')
      .attach('video', Buffer.alloc(1024, 1), { filename: 'big.mp4', contentType: 'video/mp4' });
    assert.equal(oversizedRes.status, 413);

    const remainingFiles = await fs.readdir(isolatedDir);
    assert.deepEqual(remainingFiles, []);
  });

  it('cleans up temporary files after mocked probe success and mocked probe failure', async () => {
    const isolatedDir = path.join(tempUploadDir, 'cleanup-cases');
    await fs.mkdir(isolatedDir, { recursive: true });

    let capturedPathOnSuccess = null;
    const successApp = createApp({
      tempUploadDir: isolatedDir,
      maxVideoSizeMb: 1,
      maxVideoSizeBytes: 1024 * 1024,
      probeVideo: async (filePath) => {
        capturedPathOnSuccess = filePath;
        return {
          duration: 1.5,
          resolution: { width: 640, height: 480 },
          frameRate: 24,
          format: 'mp4',
        };
      },
    });

    const okRes = await request(successApp)
      .post('/api/videos/validate')
      .attach('video', createMinimalMp4Buffer(), { filename: 'user-secret-name.mp4', contentType: 'video/mp4' });

    assert.equal(okRes.status, 200);
    assert.ok(capturedPathOnSuccess);
    assert.equal(path.basename(capturedPathOnSuccess).includes('user-secret-name'), false);
    assert.equal(JSON.stringify(okRes.body).includes(capturedPathOnSuccess), false);
    assert.deepEqual(await fs.readdir(isolatedDir), []);

    const failureApp = createApp({
      tempUploadDir: isolatedDir,
      maxVideoSizeMb: 1,
      maxVideoSizeBytes: 1024 * 1024,
      probeVideo: async () => {
        throw new HttpError(504, 'Video metadata inspection timed out');
      },
    });

    const failRes = await request(failureApp)
      .post('/api/videos/validate')
      .attach('video', createMinimalMp4Buffer(), { filename: 'slow.mp4', contentType: 'video/mp4' });

    assert.equal(failRes.status, 504);
    assert.deepEqual(await fs.readdir(isolatedDir), []);
  });
});
