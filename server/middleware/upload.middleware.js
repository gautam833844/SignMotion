import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import { HttpError } from './error.middleware.js';
import { removeTempFiles } from '../utils/fileCleanup.js';

const ALLOWED_MIME_EXTENSIONS = Object.freeze({
  'video/mp4': '.mp4',
  'video/webm': '.webm',
});

const ALLOWED_EXTENSIONS = new Set(['.mp4', '.webm']);

/**
 * Map a MulterError into an appropriate operational HttpError.
 * @param {multer.MulterError} err
 * @param {number} maxVideoSizeMb
 * @returns {HttpError}
 */
function mapMulterError(err, maxVideoSizeMb) {
  switch (err.code) {
    case 'LIMIT_FILE_SIZE':
      return new HttpError(413, `Video file exceeds the maximum allowed size of ${maxVideoSizeMb} MB`);
    case 'LIMIT_FILE_COUNT':
      return new HttpError(400, 'Only one video file may be uploaded per request');
    case 'LIMIT_UNEXPECTED_FILE':
      return new HttpError(400, 'Unexpected file field; upload a single file in field "video"');
    default:
      return new HttpError(400, 'Invalid multipart upload request');
  }
}

/**
 * Create single-video upload middleware enforcing disk storage, unique filenames,
 * size limits, initial MP4/WebM checks, and cleanup on failed or aborted uploads.
 * @param {{ tempUploadDir: string; maxVideoSizeBytes: number; maxVideoSizeMb: number }} config
 */
export function createUploadVideoMiddleware({ tempUploadDir, maxVideoSizeBytes, maxVideoSizeMb }) {
  const storage = multer.diskStorage({
    destination(req, _file, cb) {
      fs.mkdir(tempUploadDir, { recursive: true }, (err) => {
        cb(err, tempUploadDir);
      });
    },
    filename(req, file, cb) {
      const mime = (file.mimetype || '').toLowerCase();
      const safeExt = ALLOWED_MIME_EXTENSIONS[mime] ?? '.bin';
      const generatedName = `${crypto.randomUUID()}${safeExt}`;
      const targetPath = path.join(tempUploadDir, generatedName);

      if (!req._uploadedTempPaths) {
        req._uploadedTempPaths = new Set();
      }
      req._uploadedTempPaths.add(targetPath);

      cb(null, generatedName);
    },
  });

  const upload = multer({
    storage,
    limits: {
      fileSize: maxVideoSizeBytes,
      files: 1,
      fields: 10,
    },
    fileFilter(_req, file, cb) {
      const ext = path.extname(file.originalname || '').toLowerCase();
      const mime = (file.mimetype || '').toLowerCase();

      if (!ALLOWED_EXTENSIONS.has(ext) || !(mime in ALLOWED_MIME_EXTENSIONS)) {
        return cb(new HttpError(415, 'Unsupported media type. Only MP4 and WebM videos are allowed'));
      }

      return cb(null, true);
    },
  });

  const uploadSingle = upload.single('video');

  return function uploadVideoMiddleware(req, res, next) {
    if (!req.is('multipart/form-data')) {
      return next(new HttpError(400, 'Multipart form-data request with a "video" file field is required'));
    }

    const cleanupTracked = () => {
      const paths = req._uploadedTempPaths;
      if (paths && paths.size > 0) {
        const snapshot = Array.from(paths);
        paths.clear();
        return removeTempFiles(snapshot);
      }
      return Promise.resolve();
    };

    const onAborted = () => {
      if (req._deferUploadAbortCleanup && req.file) {
        return;
      }
      cleanupTracked();
    };

    const onClose = () => {
      req.off('aborted', onAborted);
      if (req._deferUploadAbortCleanup && req.file) {
        return;
      }
      if (!res.writableFinished) {
        cleanupTracked();
      }
    };

    req.once('aborted', onAborted);
    res.once('close', onClose);

    uploadSingle(req, res, async (err) => {
      if (err) {
        req.off('aborted', onAborted);
        res.off('close', onClose);
        await cleanupTracked();

        if (err instanceof multer.MulterError) {
          return next(mapMulterError(err, maxVideoSizeMb));
        }

        return next(err);
      }

      if (!req.file) {
        req.off('aborted', onAborted);
        res.off('close', onClose);
        await cleanupTracked();
        return next(new HttpError(400, 'Video file is required in field "video"'));
      }

      req._uploadedTempPaths?.add(req.file.path);
      return next();
    });
  };
}
