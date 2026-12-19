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
import {
  SMART_TRIM_WARNING_MESSAGE,
  analyzeMotionTimelineForTrim,
} from '../services/trimSuggestion.service.js';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SERVER_ROOT = path.resolve(__dirname, '..');

function makeTimeline(durationSeconds, sampleFps, activeFn) {
  const step = 1 / sampleFps;
  const items = [];
  for (let i = 1; i * step <= durationSeconds + 0.0001; i += 1) {
    const timestamp = Number((i * step).toFixed(3));
    items.push({
      timestamp,
      motionPercentage: Number(activeFn(timestamp).toFixed(2)),
    });
  }
  return items;
}

describe('Smart Trim Suggestion Algorithm & Endpoint Tests', () => {
  it('does not suggest trimming genuine short clips under 6 seconds', () => {
    const timeline = makeTimeline(3.4, 4, (t) => (t <= 2.8 ? 2.4 : 0));
    const result = analyzeMotionTimelineForTrim({
      duration: 3.4,
      motionTimeline: timeline,
      sampleFps: 4,
    });

    assert.equal(result.shouldSuggest, false);
    assert.equal(result.reason, 'clip_already_short');
    assert.equal(result.suggestedStartSeconds, 0);
    assert.equal(result.suggestedEndSeconds, 3.4);
  });

  it('detects excessive trailing repeated/inactive footage on extended clips', () => {
    const timeline = makeTimeline(20, 4, (t) => (t >= 0.25 && t <= 3.0 ? 2.2 : 0));
    const result = analyzeMotionTimelineForTrim({
      duration: 20,
      motionTimeline: timeline,
      sampleFps: 4,
    });

    assert.equal(result.shouldSuggest, true);
    assert.equal(result.message, SMART_TRIM_WARNING_MESSAGE);
    assert.equal(result.originalDurationSeconds, 20);
    assert.equal(result.suggestedStartSeconds, 0);
    assert.ok(result.suggestedEndSeconds >= 3.0 && result.suggestedEndSeconds <= 4.5);
    assert.ok(result.trailingInactiveSeconds >= 16.5);
  });

  it('detects excessive leading and trailing inactive footage around a middle sign', () => {
    const timeline = makeTimeline(15, 4, (t) => (t >= 5.5 && t <= 8.5 ? 3.1 : 0.02));
    const result = analyzeMotionTimelineForTrim({
      duration: 15,
      motionTimeline: timeline,
      sampleFps: 4,
    });

    assert.equal(result.shouldSuggest, true);
    assert.equal(result.message, SMART_TRIM_WARNING_MESSAGE);
    assert.ok(result.suggestedStartSeconds >= 4.5 && result.suggestedStartSeconds <= 5.5);
    assert.ok(result.suggestedEndSeconds >= 8.5 && result.suggestedEndSeconds <= 9.5);
    assert.ok(result.suggestedDurationSeconds < 6.0);
  });

  it('does not suggest trimming stationary gestures with low uniform motion', () => {
    const timeline = makeTimeline(12, 4, () => 0.12);
    const result = analyzeMotionTimelineForTrim({
      duration: 12,
      motionTimeline: timeline,
      sampleFps: 4,
    });

    assert.equal(result.shouldSuggest, false);
    assert.equal(result.reason, 'stationary_low_motion_scene');
  });

  it('does not suggest trimming zero-motion no-person footage', () => {
    const timeline = makeTimeline(10, 4, () => 0);
    const result = analyzeMotionTimelineForTrim({
      duration: 10,
      motionTimeline: timeline,
      sampleFps: 4,
    });

    assert.equal(result.shouldSuggest, false);
    assert.equal(result.reason, 'zero_motion_scene');
  });
});

describe('POST /api/recognition/suggest-trim Endpoint Integration', () => {
  let fixtureDir;
  let uploadDir;
  let extendedMp4;
  let shortMp4;
  let blankLongMp4;
  let app;

  before(async () => {
    const stamp = Date.now();
    fixtureDir = path.join(SERVER_ROOT, 'tmp', `trim-fixtures-${stamp}`);
    uploadDir = path.join(SERVER_ROOT, 'tmp', `trim-uploads-${stamp}`);
    await fs.mkdir(fixtureDir, { recursive: true });
    await fs.mkdir(uploadDir, { recursive: true });

    shortMp4 = path.join(fixtureDir, 'short.mp4');
    extendedMp4 = path.join(fixtureDir, 'extended-tail.mp4');
    blankLongMp4 = path.join(fixtureDir, 'blank-10s.mp4');

    // Short 2.5s animated testsrc video
    await execFileAsync(
      env.ffmpegPath,
      [
        '-y',
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        'testsrc=size=320x240:rate=25:duration=2.5',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        shortMp4,
      ],
      { shell: false, timeout: 20_000, windowsHide: true }
    );

    // Extended 12s clip: active moving box for 2.5s then repeated frozen frames for 9.5s
    await execFileAsync(
      env.ffmpegPath,
      [
        '-y',
        '-loglevel',
        'error',
        '-i',
        shortMp4,
        '-vf',
        'tpad=stop_mode=clone:stop_duration=10',
        '-t',
        '12',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        extendedMp4,
      ],
      { shell: false, timeout: 20_000, windowsHide: true }
    );

    // 10s blank/no-person static video
    await execFileAsync(
      env.ffmpegPath,
      [
        '-y',
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=black:s=320x240:r=25:d=10',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        blankLongMp4,
      ],
      { shell: false, timeout: 20_000, windowsHide: true }
    );

    app = createApp({
      tempUploadDir: uploadDir,
      recognitionEnabled: false,
    });
  });

  after(async () => {
    await fs.rm(fixtureDir, { recursive: true, force: true });
    await fs.rm(uploadDir, { recursive: true, force: true });
  });

  it('suggests trimming for extended trailing-static clip and leaves zero temp uploads', async () => {
    const res = await request(app)
      .post('/api/recognition/suggest-trim')
      .attach('video', extendedMp4);

    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'success');
    assert.equal(res.body.data.shouldSuggest, true);
    assert.equal(res.body.data.message, SMART_TRIM_WARNING_MESSAGE);
    assert.equal(res.body.data.suggestedStartSeconds, 0);
    assert.ok(res.body.data.suggestedEndSeconds < 5.0);

    const remaining = await fs.readdir(uploadDir);
    assert.deepEqual(remaining, []);
  });

  it('returns shouldSuggest=false for short clips and blank videos with zero leftover files', async () => {
    const shortRes = await request(app)
      .post('/api/recognition/suggest-trim')
      .attach('video', shortMp4);
    assert.equal(shortRes.status, 200);
    assert.equal(shortRes.body.data.shouldSuggest, false);

    const blankRes = await request(app)
      .post('/api/recognition/suggest-trim')
      .attach('video', blankLongMp4);
    assert.equal(blankRes.status, 200);
    assert.equal(blankRes.body.data.shouldSuggest, false);

    const remaining = await fs.readdir(uploadDir);
    assert.deepEqual(remaining, []);
  });
});
