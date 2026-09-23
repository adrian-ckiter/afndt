import { ContentError, ERROR_CODES } from './errors.mjs';
import { isArticleFileName } from './paths.mjs';

export const ID_MAX_LENGTH = 80;
export const MAX_ID_SUFFIX = 10_000;

const VALID_ID = /^[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*$/u;

/**
 * Check the syntactic shape of a generated article ID.
 * Unicode letters (including CJK) and digits are allowed, separated by single hyphens.
 *
 * @param {unknown} id
 * @returns {boolean}
 */
export function isValidId(id) {
  return (
    typeof id === 'string' &&
    id.length > 0 &&
    id.length <= ID_MAX_LENGTH + 8 &&
    !id.includes('--') &&
    VALID_ID.test(id)
  );
}

/**
 * Derive a stable, human-readable ID from an article filename.
 * The result is a NFKC-normalized, lowercased slug truncated to ID_MAX_LENGTH
 * Unicode code points; no filesystem access and no time-dependent input.
 *
 * @param {string} name Article filename ending in `.md`.
 * @returns {string}
 */
