import fs from 'node:fs/promises';
import path from 'node:path';
import { ContentError, ERROR_CODES, toContentError } from './errors.mjs';
import {
  MAX_ARTICLES,
  MAX_FILE_BYTES,
  classifySourceName,
  isArticleFileName,
  resolveWithin,
} from './paths.mjs';

/** Root-level documentation files that must never be treated as corpus articles. */
export const ROOT_DOC_FILES = Object.freeze(
  new Set(['README.md', 'CHANGELOG.md', 'CONTRIBUTING.md', 'LICENSE.md', 'CODE_OF_CONDUCT.md'])
);

/**
 * Determine whether a root-level `.md` entry is an article to migrate.
 * @param {string} name
 * @returns {boolean}
 */
export function isRootArticle(name) {
  return isArticleFileName(name) && !ROOT_DOC_FILES.has(name);
}

/**
 * Compute SHA-256 of a file's exact bytes.
 * @param {string} absolutePath
 * @returns {Promise<string>}
 */
export async function sha256File(absolutePath) {
  const { createHash } = await import('node:crypto');
  const buf = await fs.readFile(absolutePath);
  return createHash('sha256').update(buf).digest('hex');
}

/**
 * Inspect a single article at the corpus root and build its descriptor.
 *
 * @param {string} rootDir
 * @param {string} name Root-level filename (no directories).
 * @returns {Promise<{ name: string, sourcePath: string, bytes: number, sha256: string, year: string | null, section: string | null, title: string, publisher: string | null }>}
 */
