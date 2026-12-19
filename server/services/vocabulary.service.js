import fs from 'node:fs/promises';
import path from 'node:path';
import { HttpError } from '../middleware/error.middleware.js';

const MODEL_IDENTIFIER = 'AI4Bharat/OpenHands-SL-GCN-INCLUDE-263';

/**
 * Strip numeric list prefix such as "1.Dog" -> "Dog" while keeping gloss text intact.
 * Matches recognition/src/metadata.py normalize_gloss_label().
 * @param {string} rawGloss
 * @returns {string}
 */
export function normalizeGlossLabel(rawGloss) {
  return String(rawGloss || '').replace(/^\d+\./, '').trim();
}

/**
 * Parse the INCLUDE train split CSV and build the exact sorted 263-sign vocabulary.
 * @param {string} csvContent
 */
export function parseIncludeVocabularyCsv(csvContent) {
  const lines = csvContent.split(/\r?\n/).filter((line) => line.trim() !== '');
  if (lines.length < 2) {
    throw new Error('Vocabulary metadata CSV is empty');
  }

  const header = lines[0].split(',').map((col) => col.trim());
  const wordIdx = header.indexOf('Word');
  const categoryIdx = header.indexOf('Category');
  if (wordIdx === -1) {
    throw new Error('Vocabulary metadata CSV is missing required "Word" column');
  }

  const glossCategories = new Map();
  for (let i = 1; i < lines.length; i += 1) {
    const parts = lines[i].split(',');
    const rawGloss = parts[wordIdx]?.trim();
    if (!rawGloss) {
      continue;
    }
    const rawCategory =
      categoryIdx >= 0 && parts[categoryIdx] ? parts[categoryIdx].trim().replace(/_/g, ' ') : 'General';
    if (!glossCategories.has(rawGloss)) {
      glossCategories.set(rawGloss, rawCategory);
    }
  }

  if (glossCategories.size === 0) {
    throw new Error('No sign vocabulary entries found in CSV');
  }

  // Match Python sorted() code-point lexicographical order so classId aligns with SL-GCN output indices.
  const sortedGlosses = Array.from(glossCategories.keys()).sort((a, b) =>
    a < b ? -1 : a > b ? 1 : 0
  );

  const items = sortedGlosses.map((rawGloss, classId) => ({
    classId,
    rawGloss,
    label: normalizeGlossLabel(rawGloss),
    category: glossCategories.get(rawGloss) || 'General',
  }));

  const categories = Array.from(new Set(items.map((item) => item.category))).sort((a, b) =>
    a.localeCompare(b)
  );

  return Object.freeze({
    languageScope: 'ISL',
    recognitionMode: 'isolated',
    modelIdentifier: MODEL_IDENTIFIER,
    totalCount: items.length,
    categories,
    items,
  });
}

/**
 * Create a cached vocabulary reader service backed by INCLUDE train split metadata.
 * @param {{ csvPath?: string; repoRoot?: string }} [options]
 */
export function createVocabularyService({ csvPath, repoRoot } = {}) {
  const resolvedCsvPath =
    csvPath ??
    path.join(
      repoRoot ?? path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '../..'),
      'recognition',
      'models',
      'include_metadata',
      'Train_Test_Split',
      'train_include.csv'
    );

  let cachedVocabulary = null;

  return {
    async getVocabulary() {
      if (cachedVocabulary) {
        return cachedVocabulary;
      }

      try {
        const content = await fs.readFile(resolvedCsvPath, 'utf8');
        cachedVocabulary = parseIncludeVocabularyCsv(content);
        return cachedVocabulary;
      } catch (err) {
        if (err instanceof HttpError) {
          throw err;
        }
        throw new HttpError(503, 'Supported sign vocabulary metadata is currently unavailable');
      }
    },
  };
}
