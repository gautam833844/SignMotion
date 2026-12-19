import { spawn } from 'node:child_process';
import { HttpError } from '../middleware/error.middleware.js';
import { validateLocalVideoPath } from '../utils/localVideoPath.js';

const MAX_DIAGNOSTIC_BYTES = 16 * 1024;
const FORCE_KILL_DELAY_MS = 500;

/**
 * Assemble complete fixed-size raw grayscale frames across arbitrary stdout chunk boundaries
 * while enforcing strict memory and frame-count limits.
 */
export class FrameChunkAssembler {
  /**
   * @param {number} frameByteLength
   * @param {number} maxFrames
   */
  constructor(frameByteLength, maxFrames) {
    if (!Number.isInteger(frameByteLength) || frameByteLength <= 0) {
      throw new Error('frameByteLength must be a positive integer');
    }
    if (!Number.isInteger(maxFrames) || maxFrames < 2) {
      throw new Error('maxFrames must be an integer of at least 2');
    }

    this.frameByteLength = frameByteLength;
    this.maxFrames = maxFrames;
    this.maxTotalBytes = frameByteLength * maxFrames;
    this.totalBytesReceived = 0;
    this.pendingChunks = [];
    this.pendingLength = 0;
    this.frames = [];
  }

  /**
   * Ingest an arbitrary raw stdout Buffer chunk and extract complete frames.
   * @param {Buffer} chunk
   */
  push(chunk) {
    if (!chunk || chunk.length === 0) {
      return;
    }

    this.totalBytesReceived += chunk.length;
    if (this.totalBytesReceived > this.maxTotalBytes) {
      throw new HttpError(400, 'Extracted video frame stream exceeded configured frame limit');
    }

    this.pendingChunks.push(chunk);
    this.pendingLength += chunk.length;

    if (this.pendingLength < this.frameByteLength) {
      return;
    }

    const combined =
      this.pendingChunks.length === 1
        ? this.pendingChunks[0]
        : Buffer.concat(this.pendingChunks, this.pendingLength);

    let offset = 0;
    while (offset + this.frameByteLength <= combined.length) {
      // Copy each frame slice so the larger combined chunk buffer can be GC'd cleanly.
      this.frames.push(Buffer.from(combined.subarray(offset, offset + this.frameByteLength)));
      offset += this.frameByteLength;
    }

    const remaining = combined.length - offset;
    this.pendingChunks = remaining > 0 ? [Buffer.from(combined.subarray(offset))] : [];
    this.pendingLength = remaining;
  }

  /**
   * Verify no partial frame remains and at least two usable frames were extracted.
   * @returns {Buffer[]}
   */
  finalize() {
    if (this.pendingLength !== 0) {
      throw new HttpError(400, 'Incomplete raw video frame extracted from stream');
    }

    if (this.frames.length < 2) {
      throw new HttpError(400, 'Video produced fewer than two usable frames for motion analysis');
    }

    return this.frames;
  }
}

/**
 * Terminate a spawned FFmpeg process cleanly with a SIGKILL fallback.
 * @param {import('node:child_process').ChildProcess} child
 */
function terminateChild(child) {
  if (!child || child.exitCode !== null || child.killed) {
    return;
  }

  try {
    child.kill('SIGTERM');
  } catch {
    return;
  }

  const forceTimer = setTimeout(() => {
    if (child.exitCode === null) {
      try {
        child.kill('SIGKILL');
      } catch {
        // Ignore if already exited.
      }
    }
  }, FORCE_KILL_DELAY_MS);
  forceTimer.unref();
}

/**
 * Extract sampled 8-bit grayscale frames from a validated local video file via FFmpeg stdout pipe.
 *
 * @param {string} filePath
 * @param {{
 *   ffmpegPath: string;
 *   width: number;
 *   height: number;
 *   sampleFps: number;
 *   maxFrames: number;
 *   timeoutMs: number;
 *   allowedDir?: string | null;
 *   signal?: AbortSignal;
 *   spawnFn?: typeof spawn;
 * }} options
 * @returns {Promise<Buffer[]>}
 */
export async function extractGrayscaleFrames(
  filePath,
  {
    ffmpegPath,
    width,
    height,
    sampleFps,
    maxFrames,
    timeoutMs,
    allowedDir = null,
    signal,
    spawnFn = spawn,
  }
) {
  if (signal?.aborted) {
    throw new HttpError(499, 'Video analysis request was aborted');
  }

  const resolvedPath = await validateLocalVideoPath(filePath, allowedDir);
  const frameByteLength = width * height;
  const assembler = new FrameChunkAssembler(frameByteLength, maxFrames);

  const videoFilter = [
    `fps=${sampleFps}`,
    `scale=${width}:${height}:force_original_aspect_ratio=decrease`,
    `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:black`,
    'format=gray',
  ].join(',');

  const args = [
    '-hide_banner',
    '-loglevel',
    'error',
    '-protocol_whitelist',
    'file,pipe',
    '-i',
    resolvedPath,
    '-an',
    '-sn',
    '-dn',
    '-vf',
    videoFilter,
    '-frames:v',
    String(maxFrames),
    '-f',
    'rawvideo',
    '-pix_fmt',
    'gray',
    'pipe:1',
  ];

  return new Promise((resolve, reject) => {
    let settled = false;
    let timedOut = false;
    let aborted = false;
    let streamError = null;
    let diagnosticBytes = 0;

    let child;
    try {
      child = spawnFn(ffmpegPath, args, {
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        reject(new HttpError(500, 'Video processing service is unavailable'));
        return;
      }
      reject(new HttpError(500, 'Failed to start video frame extraction'));
      return;
    }

    const cleanupListeners = () => {
      clearTimeout(timer);
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
    };

    const finishError = (err) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanupListeners();
      reject(err);
    };

    const onAbort = () => {
      if (aborted || settled) {
        return;
      }
      aborted = true;
      terminateChild(child);
      const abortFallback = setTimeout(() => {
        finishError(new HttpError(499, 'Video analysis request was aborted'));
      }, FORCE_KILL_DELAY_MS + 500);
      abortFallback.unref();
    };

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    const timer = setTimeout(() => {
      if (timedOut || settled) {
        return;
      }
      timedOut = true;
      terminateChild(child);
      // Wait briefly for child 'close' so Windows releases the input file handle before cleanup.
      const timeoutFallback = setTimeout(() => {
        finishError(new HttpError(504, 'Video frame extraction timed out'));
      }, FORCE_KILL_DELAY_MS + 500);
      timeoutFallback.unref();
    }, timeoutMs);
    timer.unref();

    child.stdout?.on('data', (chunk) => {
      if (settled) {
        return;
      }
      try {
        assembler.push(chunk);
      } catch (err) {
        streamError = err;
        terminateChild(child);
        finishError(err);
      }
    });

    child.stderr?.on('data', (chunk) => {
      if (diagnosticBytes < MAX_DIAGNOSTIC_BYTES) {
        diagnosticBytes += chunk.length;
      }
    });

    child.on('error', (err) => {
      if (err && err.code === 'ENOENT') {
        finishError(new HttpError(500, 'Video processing service is unavailable'));
        return;
      }
      finishError(new HttpError(500, 'Video frame extraction failed'));
    });

    child.on('close', (code) => {
      if (settled) {
        return;
      }

      if (aborted) {
        finishError(new HttpError(499, 'Video analysis request was aborted'));
        return;
      }

      if (timedOut) {
        finishError(new HttpError(504, 'Video frame extraction timed out'));
        return;
      }

      if (streamError) {
        finishError(streamError);
        return;
      }

      if (code !== 0) {
        finishError(new HttpError(400, 'Failed to extract frames from video'));
        return;
      }

      try {
        const frames = assembler.finalize();
        settled = true;
        cleanupListeners();
        resolve(frames);
      } catch (err) {
        finishError(err);
      }
    });
  });
}
