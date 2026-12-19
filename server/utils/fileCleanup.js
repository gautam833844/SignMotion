import fs from 'node:fs/promises';

/**
 * Remove a temporary file if it exists, ignoring ENOENT.
 * @param {string | null | undefined} filePath
 * @returns {Promise<boolean>} true if deleted, false if already absent
 */
export async function removeTempFile(filePath) {
  if (typeof filePath !== 'string' || filePath.trim() === '') {
    return false;
  }

  try {
    await fs.unlink(filePath);
    return true;
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return false;
    }
    console.error('[SignMotion Cleanup Error] Failed to remove temporary file:', err.message);
    return false;
  }
}

/**
 * Remove a collection of temporary file paths in parallel.
 * @param {Iterable<string>} filePaths
 */
export async function removeTempFiles(filePaths) {
  if (!filePaths) {
    return;
  }
  await Promise.all(Array.from(filePaths, (filePath) => removeTempFile(filePath)));
}
