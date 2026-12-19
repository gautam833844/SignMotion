export const MAX_VIDEO_SIZE_MB = 25;
export const MAX_VIDEO_SIZE_BYTES = MAX_VIDEO_SIZE_MB * 1024 * 1024;
export const MAX_VIDEO_DURATION_SECONDS = 30;

const ALLOWED_EXTENSIONS = new Set(['.mp4', '.webm']);
const ALLOWED_MIME_TYPES = new Set(['video/mp4', 'video/webm']);

/**
 * Extract lowercased file extension including dot.
 * @param {string} filename
 * @returns {string}
 */
function getExtension(filename) {
  const dotIndex = filename.lastIndexOf('.');
  return dotIndex >= 0 ? filename.slice(dotIndex).toLowerCase() : '';
}

/**
 * Validate a selected File on the client before preview/upload.
 * Note: backend FFprobe validation remains authoritative.
 * @param {File | null | undefined} file
 * @returns {{ valid: boolean; error: string | null }}
 */
export function validateSelectedVideoFile(file) {
  if (!file) {
    return { valid: false, error: 'Please select an MP4 or WebM video file.' };
  }

  const ext = getExtension(file.name || '');
  const mime = (file.type || '').toLowerCase();

  if (!ALLOWED_EXTENSIONS.has(ext) || (mime && !ALLOWED_MIME_TYPES.has(mime))) {
    return {
      valid: false,
      error: 'Unsupported format. Please choose an MP4 (.mp4) or WebM (.webm) video file.',
    };
  }

  if (file.size <= 0) {
    return { valid: false, error: 'The selected file is empty.' };
  }

  if (file.size > MAX_VIDEO_SIZE_BYTES) {
    return {
      valid: false,
      error: `File exceeds the ${MAX_VIDEO_SIZE_MB} MB upload limit.`,
    };
  }

  return { valid: true, error: null };
}

/**
 * Validate browser-detected video duration against the maximum limit when available.
 * @param {number | null | undefined} durationSeconds
 * @returns {{ valid: boolean; error: string | null }}
 */
export function validateVideoDuration(durationSeconds) {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    return { valid: true, error: null };
  }

  if (durationSeconds > MAX_VIDEO_DURATION_SECONDS) {
    return {
      valid: false,
      error: `Video duration (${durationSeconds.toFixed(1)}s) exceeds the ${MAX_VIDEO_DURATION_SECONDS}s limit.`,
    };
  }

  return { valid: true, error: null };
}
