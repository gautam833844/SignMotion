import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { loadEnv } from '../config/env.js';

describe('Environment Configuration Validation', () => {
  it('applies safe default values when optional variables are omitted or PORT is blank', () => {
    const config = loadEnv({ PORT: '   ' });

    assert.equal(config.host, '127.0.0.1');
    assert.equal(config.port, 5000);
    assert.equal(config.nodeEnv, 'development');
    assert.equal(config.isProduction, false);
    assert.equal(config.clientOrigin, 'http://localhost:5173');
    assert.equal(config.ffmpegPath, 'ffmpeg');
    assert.equal(config.ffprobePath, 'ffprobe');
    assert.equal(config.mongoUri, null);
    assert.equal(config.maxVideoSizeMb, 25);
    assert.equal(config.maxVideoSizeBytes, 25 * 1024 * 1024);
    assert.equal(config.maxVideoDurationSeconds, 30);
    assert.match(config.tempUploadDir, /server[\\/]tmp[\\/]uploads$/);
    assert.equal(config.ffprobeTimeoutMs, 10_000);
    assert.equal(config.analysisWidth, 320);
    assert.equal(config.analysisHeight, 240);
    assert.equal(config.analysisSampleFps, 5);
    assert.equal(config.motionThreshold, 25);
    assert.equal(config.maxAnalysisFrames, 75);
    assert.equal(config.ffmpegTimeoutMs, 60_000);
    assert.equal(config.recognitionEnabled, true);
    assert.match(config.recognitionPythonPath, /recognition[\\/]\.venv[\\/]/);
    assert.equal(config.recognitionTimeoutMs, 180_000);
    assert.equal(config.recognitionStartupTimeoutMs, 30_000);
    assert.equal(config.recognitionMaxQueueSize, 5);
    assert.equal(config.recognitionModelComplexity, 2);
    assert.equal(config.recognitionMaxDimension, 960);
    assert.equal(config.recognitionConfidenceThreshold, 0.4);
  });

  it('normalizes CLIENT_ORIGIN trailing slashes and supports multiple comma-separated origins', () => {
    const single = loadEnv({ CLIENT_ORIGIN: 'http://localhost:5173/' });
    assert.equal(single.clientOrigin, 'http://localhost:5173');

    const multi = loadEnv({
      CLIENT_ORIGIN: 'http://localhost:5173/, https://app.signmotion.example/ , http://localhost:5173',
    });
    assert.deepEqual(multi.clientOrigin, [
      'http://localhost:5173',
      'https://app.signmotion.example',
    ]);
  });

  it('accepts custom executable names and production environment', () => {
    const config = loadEnv({
      PORT: '5050',
      NODE_ENV: 'production',
      CLIENT_ORIGIN: 'https://signmotion.example.com',
      FFMPEG_PATH: 'ffmpeg',
      FFPROBE_PATH: 'ffprobe',
    });

    assert.equal(config.port, 5050);
    assert.equal(config.nodeEnv, 'production');
    assert.equal(config.isProduction, true);
    assert.equal(config.clientOrigin, 'https://signmotion.example.com');
  });

  it('rejects invalid PORT values', () => {
    assert.throws(() => loadEnv({ PORT: 'not-a-number' }), /Invalid PORT configuration/);
    assert.throws(() => loadEnv({ PORT: '5000.5' }), /Invalid PORT configuration/);
    assert.throws(() => loadEnv({ PORT: '0x1388' }), /Invalid PORT configuration/);
    assert.throws(() => loadEnv({ PORT: '0' }), /Invalid PORT configuration/);
    assert.throws(() => loadEnv({ PORT: '70000' }), /Invalid PORT configuration/);
  });

  it('rejects invalid CLIENT_ORIGIN URLs, empty segments, and inappropriate URL components', () => {
    assert.throws(() => loadEnv({ CLIENT_ORIGIN: '   ' }), /Invalid CLIENT_ORIGIN configuration/);
    assert.throws(() => loadEnv({ CLIENT_ORIGIN: 'not-a-url' }), /Invalid CLIENT_ORIGIN configuration/);
    assert.throws(() => loadEnv({ CLIENT_ORIGIN: 'http://localhost:5173,' }), /Invalid CLIENT_ORIGIN configuration/);
    assert.throws(() => loadEnv({ CLIENT_ORIGIN: 'ftp://localhost:5173' }), /Invalid CLIENT_ORIGIN protocol/);
    assert.throws(() => loadEnv({ CLIENT_ORIGIN: 'http://user:pass@localhost:5173' }), /must not contain credentials/);
    assert.throws(() => loadEnv({ CLIENT_ORIGIN: 'http://localhost:5173/api' }), /must be an origin/);
    assert.throws(() => loadEnv({ CLIENT_ORIGIN: 'http://localhost:5173?foo=bar' }), /must be an origin/);
    assert.throws(() => loadEnv({ CLIENT_ORIGIN: 'http://localhost:5173#hash' }), /must be an origin/);
  });

  it('rejects invalid NODE_ENV and empty FFmpeg executable names', () => {
    assert.throws(() => loadEnv({ NODE_ENV: 'invalid_env' }), /Invalid NODE_ENV configuration/);
    assert.throws(() => loadEnv({ HOST: '0.0.0.0' }), /Invalid HOST configuration/);
    assert.throws(() => loadEnv({ NODE_ENV: '   ' }), /Invalid NODE_ENV configuration/);
    assert.throws(() => loadEnv({ FFMPEG_PATH: '   ' }), /Invalid FFMPEG_PATH configuration/);
    assert.throws(() => loadEnv({ FFPROBE_PATH: '' }), /Invalid FFPROBE_PATH configuration/);
  });

  it('accepts valid MONGODB_URI schemes and rejects malformed database URIs', () => {
    const local = loadEnv({ MONGODB_URI: 'mongodb://127.0.0.1:27017/signmotion_test' });
    assert.equal(local.mongoUri, 'mongodb://127.0.0.1:27017/signmotion_test');

    const srv = loadEnv({ MONGODB_URI: 'mongodb+srv://user:pass@cluster.example.mongodb.net/signmotion' });
    assert.equal(srv.mongoUri, 'mongodb+srv://user:pass@cluster.example.mongodb.net/signmotion');

    assert.throws(() => loadEnv({ MONGODB_URI: 'http://localhost:27017/db' }), /Invalid MONGODB_URI configuration/);
  });

  it('validates upload size, duration, timeout, and project-scoped TEMP_UPLOAD_DIR', () => {
    const custom = loadEnv({
      MAX_VIDEO_SIZE_MB: '10',
      MAX_VIDEO_DURATION_SECONDS: '12',
      TEMP_UPLOAD_DIR: './tmp/custom-uploads',
      FFPROBE_TIMEOUT_MS: '5000',
    });

    assert.equal(custom.maxVideoSizeMb, 10);
    assert.equal(custom.maxVideoSizeBytes, 10 * 1024 * 1024);
    assert.equal(custom.maxVideoDurationSeconds, 12);
    assert.match(custom.tempUploadDir, /server[\\/]tmp[\\/]custom-uploads$/);
    assert.equal(custom.ffprobeTimeoutMs, 5000);

    assert.throws(() => loadEnv({ MAX_VIDEO_SIZE_MB: '0' }), /Invalid MAX_VIDEO_SIZE_MB/);
    assert.throws(() => loadEnv({ MAX_VIDEO_DURATION_SECONDS: '-5' }), /Invalid MAX_VIDEO_DURATION_SECONDS/);
    assert.throws(() => loadEnv({ FFPROBE_TIMEOUT_MS: '10.5' }), /Invalid FFPROBE_TIMEOUT_MS/);
    assert.throws(() => loadEnv({ TEMP_UPLOAD_DIR: '../outside-server' }), /Invalid TEMP_UPLOAD_DIR/);
  });

  it('validates motion analysis resolution, FPS, threshold, frame limit, and FFmpeg timeout', () => {
    const custom = loadEnv({
      ANALYSIS_WIDTH: '160',
      ANALYSIS_HEIGHT: '120',
      ANALYSIS_SAMPLE_FPS: '4',
      MOTION_THRESHOLD: '30',
      MAX_ANALYSIS_FRAMES: '50',
      FFMPEG_TIMEOUT_MS: '30000',
    });

    assert.equal(custom.analysisWidth, 160);
    assert.equal(custom.analysisHeight, 120);
    assert.equal(custom.analysisSampleFps, 4);
    assert.equal(custom.motionThreshold, 30);
    assert.equal(custom.maxAnalysisFrames, 50);
    assert.equal(custom.ffmpegTimeoutMs, 30_000);

    assert.throws(() => loadEnv({ ANALYSIS_WIDTH: '16' }), /Invalid ANALYSIS_WIDTH/);
    assert.throws(() => loadEnv({ ANALYSIS_HEIGHT: '2000' }), /Invalid ANALYSIS_HEIGHT/);
    assert.throws(() => loadEnv({ ANALYSIS_SAMPLE_FPS: '0' }), /Invalid ANALYSIS_SAMPLE_FPS/);
    assert.throws(() => loadEnv({ MOTION_THRESHOLD: '255' }), /Invalid MOTION_THRESHOLD/);
    assert.throws(() => loadEnv({ MAX_ANALYSIS_FRAMES: '1' }), /Invalid MAX_ANALYSIS_FRAMES/);
    assert.throws(() => loadEnv({ FFMPEG_TIMEOUT_MS: '100' }), /Invalid FFMPEG_TIMEOUT_MS/);
  });

  it('validates sign recognition worker environment configuration', () => {
    const custom = loadEnv({
      RECOGNITION_ENABLED: 'false',
      RECOGNITION_PYTHON_PATH: 'python',
      RECOGNITION_TIMEOUT_MS: '90000',
      RECOGNITION_STARTUP_TIMEOUT_MS: '15000',
      RECOGNITION_MAX_QUEUE_SIZE: '2',
      RECOGNITION_MODEL_COMPLEXITY: '1',
      RECOGNITION_MAX_DIMENSION: '640',
      RECOGNITION_CONFIDENCE_THRESHOLD: '0.55',
    });

    assert.equal(custom.recognitionEnabled, false);
    assert.equal(custom.recognitionPythonPath, 'python');
    assert.equal(custom.recognitionTimeoutMs, 90_000);
    assert.equal(custom.recognitionStartupTimeoutMs, 15_000);
    assert.equal(custom.recognitionMaxQueueSize, 2);
    assert.equal(custom.recognitionModelComplexity, 1);
    assert.equal(custom.recognitionMaxDimension, 640);
    assert.equal(custom.recognitionConfidenceThreshold, 0.55);

    assert.throws(() => loadEnv({ RECOGNITION_ENABLED: 'maybe' }), /Invalid RECOGNITION_ENABLED/);
    assert.throws(() => loadEnv({ RECOGNITION_TIMEOUT_MS: '100' }), /Invalid RECOGNITION_TIMEOUT_MS/);
    assert.throws(() => loadEnv({ RECOGNITION_MODEL_COMPLEXITY: '3' }), /Invalid RECOGNITION_MODEL_COMPLEXITY/);
    assert.throws(() => loadEnv({ RECOGNITION_MAX_QUEUE_SIZE: '-1' }), /Invalid RECOGNITION_MAX_QUEUE_SIZE/);
    assert.throws(
      () => loadEnv({ RECOGNITION_CONFIDENCE_THRESHOLD: '1.5' }),
      /Invalid RECOGNITION_CONFIDENCE_THRESHOLD/
    );
  });
});
