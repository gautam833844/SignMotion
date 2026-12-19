import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const envPath = path.resolve(__dirname, '../.env');

dotenv.config({ path: envPath, quiet: true });

const ALLOWED_NODE_ENVS = new Set(['development', 'test', 'production']);
const ALLOWED_LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);
const SERVER_ROOT = path.resolve(__dirname, '..');
const PROJECT_ROOT = path.resolve(SERVER_ROOT, '..');
const DEFAULT_PYTHON_RELATIVE_PATH =
  process.platform === 'win32'
    ? '../recognition/.venv/Scripts/python.exe'
    : '../recognition/.venv/bin/python';

/**
 * Validate local-only server bind host to prevent unintended public exposure.
 * @param {string | undefined} rawHost
 * @returns {string}
 */
function parseHost(rawHost) {
  const value = parseString(rawHost, '127.0.0.1', 'HOST');
  if (!ALLOWED_LOCAL_HOSTS.has(value)) {
    throw new Error(
      `Invalid HOST configuration: "${value}". Only loopback hosts (${Array.from(ALLOWED_LOCAL_HOSTS).join(', ')}) are permitted.`
    );
  }
  return value;
}

/**
 * Parse a positive number from an environment variable with an upper bound.
 * @param {string | undefined} rawValue
 * @param {number} defaultValue
 * @param {string} name
 * @param {{ integer?: boolean; min?: number; max?: number }} [options]
 * @returns {number}
 */
function parsePositiveNumber(rawValue, defaultValue, name, { integer = false, min = 1, max = Infinity } = {}) {
  if (rawValue === undefined || rawValue.trim() === '') {
    return defaultValue;
  }

  const trimmed = rawValue.trim();
  const parsed = Number(trimmed);
  const validShape = integer ? /^\d+$/.test(trimmed) && Number.isInteger(parsed) : Number.isFinite(parsed);

  if (!validShape || parsed < min || parsed > max) {
    throw new Error(`Invalid ${name} configuration: "${rawValue}".`);
  }

  return parsed;
}

/**
 * Resolve and validate the temporary upload directory strictly inside the server project root.
 * @param {string | undefined} rawDir
 * @returns {string}
 */
function parseTempUploadDir(rawDir) {
  const configured = rawDir === undefined || rawDir.trim() === '' ? './tmp/uploads' : rawDir.trim();
  const resolved = path.resolve(SERVER_ROOT, configured);
  const relative = path.relative(SERVER_ROOT, resolved);

  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(`Invalid TEMP_UPLOAD_DIR configuration: "${configured}" must resolve inside server/.`);
  }

  return resolved;
}

/**
 * Parse and validate a TCP port number from environment input.
 * @param {string | undefined} rawPort
 * @returns {number}
 */
function parsePort(rawPort) {
  if (rawPort === undefined || rawPort.trim() === '') {
    return 5000;
  }

  const trimmed = rawPort.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(`Invalid PORT configuration: "${rawPort}". Expected an integer between 1 and 65535.`);
  }

  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    throw new Error(`Invalid PORT configuration: "${rawPort}". Expected an integer between 1 and 65535.`);
  }

  return parsed;
}

/**
 * Validate non-empty string configuration values with an optional fallback.
 * @param {string | undefined} rawValue
 * @param {string} defaultValue
 * @param {string} name
 * @returns {string}
 */
function parseString(rawValue, defaultValue, name) {
  if (rawValue === undefined) {
    return defaultValue;
  }

  const trimmed = rawValue.trim();
  if (!trimmed) {
    throw new Error(`Invalid ${name} configuration: value must not be empty.`);
  }

  return trimmed;
}

/**
 * Validate NODE_ENV configuration.
 * @param {string | undefined} rawNodeEnv
 * @returns {string}
 */
function parseNodeEnv(rawNodeEnv) {
  const value = parseString(rawNodeEnv, 'development', 'NODE_ENV');
  if (!ALLOWED_NODE_ENVS.has(value)) {
    throw new Error(
      `Invalid NODE_ENV configuration: "${value}". Expected one of: ${Array.from(ALLOWED_NODE_ENVS).join(', ')}.`
    );
  }
  return value;
}

/**
 * Validate and normalize CLIENT_ORIGIN configuration (single origin URL or comma-separated list).
 * Rejects non-HTTP(S) protocols, credentials, non-root paths, query strings, and hash fragments.
 * @param {string | undefined} rawOrigin
 * @returns {string | string[]}
 */
function parseClientOrigin(rawOrigin) {
  const value = parseString(rawOrigin, 'http://localhost:5173', 'CLIENT_ORIGIN');
  const rawSegments = value.split(',').map((origin) => origin.trim());

  if (rawSegments.length === 0 || rawSegments.some((segment) => segment === '')) {
    throw new Error('Invalid CLIENT_ORIGIN configuration: expected non-empty comma-separated origins.');
  }

  const normalizedOrigins = [];
  const seen = new Set();

  for (const origin of rawSegments) {
    let parsedUrl;
    try {
      parsedUrl = new URL(origin);
    } catch {
      throw new Error(`Invalid CLIENT_ORIGIN configuration: "${origin}" is not a valid URL.`);
    }

    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      throw new Error(`Invalid CLIENT_ORIGIN protocol for "${origin}". Expected http: or https:.`);
    }

    if (parsedUrl.username !== '' || parsedUrl.password !== '') {
      throw new Error(`Invalid CLIENT_ORIGIN configuration: "${origin}" must not contain credentials.`);
    }

    if (parsedUrl.pathname !== '/' || parsedUrl.search !== '' || parsedUrl.hash !== '') {
      throw new Error(
        `Invalid CLIENT_ORIGIN configuration: "${origin}" must be an origin without path, query, or hash.`
      );
    }

    if (parsedUrl.origin === 'null') {
      throw new Error(`Invalid CLIENT_ORIGIN configuration: "${origin}" does not have a valid origin.`);
    }

    if (!seen.has(parsedUrl.origin)) {
      seen.add(parsedUrl.origin);
      normalizedOrigins.push(parsedUrl.origin);
    }
  }

  return normalizedOrigins.length === 1 ? normalizedOrigins[0] : normalizedOrigins;
}

/**
 * Validate optional MONGODB_URI configuration.
 * Returns null when omitted/blank so liveness and offline tests can run without a live database.
 * @param {string | undefined} rawUri
 * @returns {string | null}
 */
function parseMongoUri(rawUri) {
  if (rawUri === undefined || rawUri.trim() === '') {
    return null;
  }

  const trimmed = rawUri.trim();
  if (!/^mongodb(\+srv)?:\/\/\S+$/i.test(trimmed)) {
    throw new Error('Invalid MONGODB_URI configuration: expected a valid mongodb:// or mongodb+srv:// URI.');
  }

  return trimmed;
}

/**
 * Parse a strict boolean environment flag ("true" or "false").
 * @param {string | undefined} rawValue
 * @param {boolean} defaultValue
 * @param {string} name
 * @returns {boolean}
 */
function parseBoolean(rawValue, defaultValue, name) {
  if (rawValue === undefined || rawValue.trim() === '') {
    return defaultValue;
  }

  const normalized = rawValue.trim().toLowerCase();
  if (normalized === 'true') {
    return true;
  }
  if (normalized === 'false') {
    return false;
  }

  throw new Error(`Invalid ${name} configuration: expected "true" or "false".`);
}

/**
 * Resolve the configured Python executable path (resolving relative paths from server/).
 * @param {string | undefined} rawPythonPath
 * @returns {string}
 */
function parseRecognitionPythonPath(rawPythonPath) {
  const configured =
    rawPythonPath === undefined || rawPythonPath.trim() === ''
      ? DEFAULT_PYTHON_RELATIVE_PATH
      : rawPythonPath.trim();

  if (configured.includes('/') || configured.includes('\\') || configured.startsWith('.')) {
    return path.resolve(SERVER_ROOT, configured);
  }

  return configured;
}

/**
 * Build a validated, immutable configuration object from environment variables.
 * @param {NodeJS.ProcessEnv} [sourceEnv=process.env]
 */
export function loadEnv(sourceEnv = process.env) {
  const nodeEnv = parseNodeEnv(sourceEnv.NODE_ENV);
  const maxVideoSizeMb = parsePositiveNumber(sourceEnv.MAX_VIDEO_SIZE_MB, 25, 'MAX_VIDEO_SIZE_MB', {
    min: 0.1,
    max: 500,
  });

  return Object.freeze({
    host: parseHost(sourceEnv.HOST),
    port: parsePort(sourceEnv.PORT),
    nodeEnv,
    isProduction: nodeEnv === 'production',
    clientOrigin: parseClientOrigin(sourceEnv.CLIENT_ORIGIN),
    ffmpegPath: parseString(sourceEnv.FFMPEG_PATH, 'ffmpeg', 'FFMPEG_PATH'),
    ffprobePath: parseString(sourceEnv.FFPROBE_PATH, 'ffprobe', 'FFPROBE_PATH'),
    mongoUri: parseMongoUri(sourceEnv.MONGODB_URI),
    maxVideoSizeMb,
    maxVideoSizeBytes: Math.round(maxVideoSizeMb * 1024 * 1024),
    maxVideoDurationSeconds: parsePositiveNumber(
      sourceEnv.MAX_VIDEO_DURATION_SECONDS,
      30,
      'MAX_VIDEO_DURATION_SECONDS',
      { min: 1, max: 300 }
    ),
    tempUploadDir: parseTempUploadDir(sourceEnv.TEMP_UPLOAD_DIR),
    ffprobeTimeoutMs: parsePositiveNumber(sourceEnv.FFPROBE_TIMEOUT_MS, 10_000, 'FFPROBE_TIMEOUT_MS', {
      integer: true,
      min: 100,
      max: 120_000,
    }),
    analysisWidth: parsePositiveNumber(sourceEnv.ANALYSIS_WIDTH, 320, 'ANALYSIS_WIDTH', {
      integer: true,
      min: 64,
      max: 1280,
    }),
    analysisHeight: parsePositiveNumber(sourceEnv.ANALYSIS_HEIGHT, 240, 'ANALYSIS_HEIGHT', {
      integer: true,
      min: 64,
      max: 1280,
    }),
    analysisSampleFps: parsePositiveNumber(sourceEnv.ANALYSIS_SAMPLE_FPS, 5, 'ANALYSIS_SAMPLE_FPS', {
      min: 0.5,
      max: 30,
    }),
    motionThreshold: parsePositiveNumber(sourceEnv.MOTION_THRESHOLD, 25, 'MOTION_THRESHOLD', {
      integer: true,
      min: 0,
      max: 254,
    }),
    maxAnalysisFrames: parsePositiveNumber(sourceEnv.MAX_ANALYSIS_FRAMES, 75, 'MAX_ANALYSIS_FRAMES', {
      integer: true,
      min: 2,
      max: 300,
    }),
    ffmpegTimeoutMs: parsePositiveNumber(sourceEnv.FFMPEG_TIMEOUT_MS, 60_000, 'FFMPEG_TIMEOUT_MS', {
      integer: true,
      min: 500,
      max: 300_000,
    }),
    recognitionEnabled: parseBoolean(sourceEnv.RECOGNITION_ENABLED, true, 'RECOGNITION_ENABLED'),
    recognitionPythonPath: parseRecognitionPythonPath(sourceEnv.RECOGNITION_PYTHON_PATH),
    recognitionRepoRoot: PROJECT_ROOT,
    recognitionTimeoutMs: parsePositiveNumber(sourceEnv.RECOGNITION_TIMEOUT_MS, 180_000, 'RECOGNITION_TIMEOUT_MS', {
      integer: true,
      min: 1_000,
      max: 600_000,
    }),
    recognitionStartupTimeoutMs: parsePositiveNumber(
      sourceEnv.RECOGNITION_STARTUP_TIMEOUT_MS,
      30_000,
      'RECOGNITION_STARTUP_TIMEOUT_MS',
      {
        integer: true,
        min: 1_000,
        max: 120_000,
      }
    ),
    recognitionMaxQueueSize: parsePositiveNumber(
      sourceEnv.RECOGNITION_MAX_QUEUE_SIZE,
      5,
      'RECOGNITION_MAX_QUEUE_SIZE',
      {
        integer: true,
        min: 0,
        max: 50,
      }
    ),
    recognitionModelComplexity: parsePositiveNumber(
      sourceEnv.RECOGNITION_MODEL_COMPLEXITY,
      2,
      'RECOGNITION_MODEL_COMPLEXITY',
      {
        integer: true,
        min: 1,
        max: 2,
      }
    ),
    recognitionMaxDimension: parsePositiveNumber(
      sourceEnv.RECOGNITION_MAX_DIMENSION,
      960,
      'RECOGNITION_MAX_DIMENSION',
      {
        integer: true,
        min: 160,
        max: 1920,
      }
    ),
    recognitionConfidenceThreshold: parsePositiveNumber(
      sourceEnv.RECOGNITION_CONFIDENCE_THRESHOLD,
      0.4,
      'RECOGNITION_CONFIDENCE_THRESHOLD',
      {
        min: 0.05,
        max: 0.99,
      }
    ),
  });
}

export const env = loadEnv();
export default env;
