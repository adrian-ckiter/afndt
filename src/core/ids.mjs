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
export function baseIdFromName(name) {
  if (!isArticleFileName(name)) {
    throw new ContentError(ERROR_CODES.INVALID_NAME, `Cannot derive ID from invalid filename: ${String(name)}`);
  }
  const stem = name.slice(0, -3);
  const slug = stem
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
  if (!slug) {
    throw new ContentError(ERROR_CODES.INVALID_NAME, `Filename produces an empty ID: ${name}`);
  }
  const codePoints = Array.from(slug);
  if (codePoints.length <= ID_MAX_LENGTH) {
    return slug;
  }
  const truncated = codePoints.slice(0, ID_MAX_LENGTH).join('').replace(/-+$/g, '');
  return truncated || 'article';
}

/**
 * Allocate a unique ID for `name`, appending `-2`, `-3`, ... on collision.
 * Mutates `usedIds` so callers can allocate a whole manifest in one pass.
 *
 * @param {string} name Article filename ending in `.md`.
 * @param {Set<string>} [usedIds]
 * @returns {string}
 */
export function allocateId(name, usedIds = new Set()) {
  const base = baseIdFromName(name);
  if (!usedIds.has(base)) {
    usedIds.add(base);
    return base;
  }
  for (let suffix = 2; suffix <= MAX_ID_SUFFIX; suffix += 1) {
    const candidate = `${base}-${suffix}`;
    if (!usedIds.has(candidate)) {
      usedIds.add(candidate);
      return candidate;
    }
  }
  throw new ContentError(ERROR_CODES.DUPLICATE_ID, `Unable to allocate a unique ID for ${name}`);
}
