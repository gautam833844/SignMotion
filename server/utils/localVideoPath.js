import fs from 'node:fs/promises';
import path from 'node:path';
import { HttpError } from '../middleware/error.middleware.js';

/**
 * Validate that an input path points to an existing local regular file (not a URL,
 * directory, or symlink) inside the allowed directory when provided.
 * @param {string} filePath
 * @param {string | null} [allowedDir=null]
 * @returns {Promise<string>} real resolved local file path
 */
export async function validateLocalVideoPath(filePath, allowedDir = null) {
  if (typeof filePath !== 'string' || filePath.trim() === '') {
    throw new HttpError(400, 'Invalid video file path');
  }

  // Reject URL schemes such as http://, https://, file://, rtmp:// while permitting Windows drive letters.
  if (/^[a-zA-Z][a-zA-Z\d+.-]*:/.test(filePath) && !/^[a-zA-Z]:[\\/]/.test(filePath)) {
    throw new HttpError(400, 'External video inputs are not supported');
  }

  const resolvedPath = path.resolve(filePath);

  let lstat;
  try {
    lstat = await fs.lstat(resolvedPath);
  } catch {
    throw new HttpError(400, 'Uploaded video file is inaccessible');
  }

  if (lstat.isSymbolicLink() || !lstat.isFile() || lstat.size <= 0) {
    throw new HttpError(400, 'Uploaded video file is empty or invalid');
  }

  const realFilePath = await fs.realpath(resolvedPath);

  if (allowedDir !== null) {
    let realAllowedDir;
    try {
      realAllowedDir = await fs.realpath(path.resolve(allowedDir));
    } catch {
      throw new HttpError(500, 'Configured upload directory is unavailable');
    }

    const relative = path.relative(realAllowedDir, realFilePath);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
      throw new HttpError(400, 'Video file must reside inside the configured upload directory');
    }
  }

  return realFilePath;
}
