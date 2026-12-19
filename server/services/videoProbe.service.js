import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import { HttpError } from '../middleware/error.middleware.js';
import { validateLocalVideoPath } from '../utils/localVideoPath.js';

const DEFAULT_MAX_WIDTH = 3840;
const DEFAULT_MAX_HEIGHT = 2160;
const MAX_FRAME_RATE = 240;
const MAX_PROBE_BUFFER_BYTES = 1024 * 1024;

/**
 * Inspect leading container header bytes to distinguish MP4 vs MOV and WebM vs MKV.
 * @param {string} filePath
 * @returns {Promise<'mp4' | 'webm' | null>}
 */
async function detectContainerHeader(filePath) {
  const handle = await fs.open(filePath, 'r');
  try {
    const buffer = Buffer.alloc(256);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);

    if (bytesRead >= 12 && buffer.subarray(4, 8).toString('ascii') === 'ftyp') {
      const majorBrand = buffer.subarray(8, 12).toString('ascii');
      if (majorBrand === 'qt  ') {
        return null;
      }
      return 'mp4';
    }

    if (
      bytesRead >= 4 &&
      buffer[0] === 0x1a &&
      buffer[1] === 0x45 &&
      buffer[2] === 0xdf &&
      buffer[3] === 0xa3
    ) {
      if (buffer.subarray(0, bytesRead).includes(Buffer.from('webm'))) {
        return 'webm';
      }
      return null;
    }

    return null;
  } finally {
    await handle.close();
  }
}

/**
 * Parse FFprobe rational frame rate strings such as "30/1" or "30000/1001".
 * @param {unknown} rawRate
 * @returns {number | null}
 */
function parseFrameRate(rawRate) {
  if (typeof rawRate !== 'string' || !rawRate.includes('/')) {
    return null;
  }

  const [numStr, denStr] = rawRate.split('/');
  const num = Number(numStr);
  const den = Number(denStr);

  if (!Number.isFinite(num) || !Number.isFinite(den) || num <= 0 || den <= 0) {
    return null;
  }

  const fps = num / den;
  if (!Number.isFinite(fps) || fps <= 0 || fps > MAX_FRAME_RATE) {
    return null;
  }

  return Number(fps.toFixed(2));
}

/**
 * Execute FFprobe safely without shell interpolation and capture bounded JSON output.
 * @param {string} ffprobePath
 * @param {string[]} args
 * @param {number} timeoutMs
 * @param {typeof execFile} execFileFn
 * @returns {Promise<string>}
 */
function runFfprobe(ffprobePath, args, timeoutMs, execFileFn) {
  return new Promise((resolve, reject) => {
    execFileFn(
      ffprobePath,
      args,
      {
        shell: false,
        timeout: timeoutMs,
        maxBuffer: MAX_PROBE_BUFFER_BYTES,
        windowsHide: true,
      },
      (error, stdout) => {
        if (error) {
          return reject(error);
        }
        return resolve(stdout);
      }
    );
  });
}

/**
 * Validate a local uploaded file and extract verified video metadata via FFprobe.
 * Rejects URLs, external paths, unsupported containers, corrupt files, missing video streams,
 * and videos exceeding duration or resolution limits.
 *
 * @param {string} filePath
 * @param {{
 *   ffprobePath: string;
 *   timeoutMs: number;
 *   maxDurationSeconds: number;
 *   allowedDir?: string | null;
 *   maxWidth?: number;
 *   maxHeight?: number;
 *   execFileFn?: typeof execFile;
 * }} options
 */
export async function probeVideoFile(
  filePath,
  {
    ffprobePath,
    timeoutMs,
    maxDurationSeconds,
    allowedDir = null,
    maxWidth = DEFAULT_MAX_WIDTH,
    maxHeight = DEFAULT_MAX_HEIGHT,
    execFileFn = execFile,
  }
) {
  const resolvedPath = await validateLocalVideoPath(filePath, allowedDir);

  const args = [
    '-v',
    'error',
    '-protocol_whitelist',
    'file',
    '-print_format',
    'json',
    '-show_format',
    '-show_streams',
    resolvedPath,
  ];

  let rawOutput;
  try {
    rawOutput = await runFfprobe(ffprobePath, args, timeoutMs, execFileFn);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      throw new HttpError(500, 'Video inspection service is unavailable');
    }
    if (err && (err.killed || err.signal === 'SIGTERM' || err.code === 'ETIMEDOUT')) {
      throw new HttpError(504, 'Video metadata inspection timed out');
    }
    if (err && err.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
      throw new HttpError(400, 'Video metadata output exceeded safe limits');
    }
    throw new HttpError(400, 'Invalid or corrupt video file');
  }

  let parsed;
  try {
    parsed = JSON.parse(rawOutput);
  } catch {
    throw new HttpError(400, 'Invalid or corrupt video metadata');
  }

  const formatNames = String(parsed?.format?.format_name || '')
    .toLowerCase()
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);

  const headerType = await detectContainerHeader(resolvedPath);
  let normalizedFormat = null;
  if (formatNames.includes('mp4') && headerType === 'mp4') {
    normalizedFormat = 'mp4';
  } else if (formatNames.includes('webm') && headerType === 'webm') {
    normalizedFormat = 'webm';
  }

  if (!normalizedFormat) {
    throw new HttpError(415, 'Unsupported video container format; only valid MP4 and WebM files are allowed');
  }

  const streams = Array.isArray(parsed?.streams) ? parsed.streams : [];
  const videoStream = streams.find(
    (stream) =>
      stream &&
      stream.codec_type === 'video' &&
      stream.disposition?.attached_pic !== 1 &&
      typeof stream.codec_name === 'string' &&
      stream.codec_name !== 'unknown'
  );

  if (!videoStream) {
    throw new HttpError(415, 'Uploaded file does not contain a valid video stream');
  }

  const duration = Number(parsed?.format?.duration ?? videoStream.duration);
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new HttpError(400, 'Video metadata does not report a valid positive duration');
  }

  if (duration > maxDurationSeconds) {
    throw new HttpError(400, `Video duration exceeds the maximum allowed limit of ${maxDurationSeconds} seconds`);
  }

  const width = videoStream.width;
  const height = videoStream.height;
  if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0) {
    throw new HttpError(400, 'Video metadata does not report valid resolution dimensions');
  }

  if (width > maxWidth || height > maxHeight) {
    throw new HttpError(400, `Video resolution exceeds the maximum allowed limit of ${maxWidth}x${maxHeight}`);
  }

  const frameRate =
    parseFrameRate(videoStream.avg_frame_rate) ?? parseFrameRate(videoStream.r_frame_rate);
  if (frameRate === null) {
    throw new HttpError(400, 'Video metadata does not report a valid frame rate');
  }

  return {
    duration: Number(duration.toFixed(3)),
    resolution: { width, height },
    frameRate,
    format: normalizedFormat,
  };
}
