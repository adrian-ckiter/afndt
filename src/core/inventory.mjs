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
