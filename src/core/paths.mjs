import path from 'node:path';
import { ContentError, ERROR_CODES } from './errors.mjs';

export const MAX_NAME_LENGTH = 240;
export const MAX_FILE_BYTES = 32 * 1024 * 1024;
export const MAX_ARTICLES = 10_000;

const WINDOWS_DRIVE = /^[a-zA-Z]:/;

/**
 * Reject any path that is absolute, escapes the tree, or uses platform-specific
 * separators. Manifest paths are always POSIX-style relative paths.
 *
 * @param {unknown} value
 * @param {string} [label]
 * @returns {string}
 */
export function assertRelativePath(value, label = 'path') {
  if (typeof value !== 'string' || value.length === 0) {
    throw new ContentError(ERROR_CODES.INVALID_PATH, `${label} must be a non-empty string`);
  }
  if (value.length > 1024) {
    throw new ContentError(ERROR_CODES.INVALID_PATH, `${label} exceeds the maximum length`);
  }
  if (value.includes('\0') || /[\r\n]/.test(value)) {
    throw new ContentError(ERROR_CODES.INVALID_PATH, `${label} contains control characters`);
  }
  if (value.includes('\\')) {
    throw new ContentError(ERROR_CODES.INVALID_PATH, `${label} must use POSIX separators, not backslashes`);
  }
  if (path.isAbsolute(value) || WINDOWS_DRIVE.test(value) || value.startsWith('//')) {
    throw new ContentError(ERROR_CODES.INVALID_PATH, `${label} must be relative: ${value}`);
  }
  const segments = value.split('/');
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) {
    throw new ContentError(ERROR_CODES.INVALID_PATH, `${label} contains an empty or traversal segment: ${value}`);
  }
  return value;
}

/**
 * Resolve a validated relative path inside `rootDir` and confirm containment.
 *
 * @param {string} rootDir
 * @param {string} relativePath
 * @param {string} [label]
 * @returns {string} Absolute path guaranteed to be inside rootDir.
 */
export function resolveWithin(rootDir, relativePath, label = 'path') {
  assertRelativePath(relativePath, label);
  const root = path.resolve(rootDir);
  const resolved = path.resolve(root, relativePath);
  const rel = path.relative(root, resolved);
  if (rel === '' || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw new ContentError(ERROR_CODES.PATH_ESCAPE, `${label} resolves outside the workspace root: ${relativePath}`);
  }
  return resolved;
}

/**
 * Validate a bare Markdown article filename from the corpus root.
 * @param {unknown} name
 * @returns {boolean}
 */
export function isArticleFileName(name) {
  return (
    typeof name === 'string' &&
    name.length > 3 &&
    name.length <= MAX_NAME_LENGTH &&
    name.endsWith('.md') &&
    !name.startsWith('.') &&
    !name.includes('/') &&
    !name.includes('\\') &&
    !/[\0\r\n]/.test(name)
  );
}

/**
 * Parse the corpus naming convention `YYYY<section>：<title>-<publisher>.md`.
 * Missing parts fall back to null instead of throwing so that legacy names
 * can still be inventoried safely.
 *
 * @param {string} name
 * @returns {{ year: string | null, section: string | null, title: string, publisher: string | null }}
 */
export function classifySourceName(name) {
  if (!isArticleFileName(name)) {
    throw new ContentError(ERROR_CODES.INVALID_NAME, `Not a valid article filename: ${String(name)}`);
  }
  const stem = name.slice(0, -3);
  const colonIndex = stem.search(/[：:]/u);
  if (colonIndex === -1) {
    return { year: null, section: null, title: stem, publisher: null };
  }
  const prefix = stem.slice(0, colonIndex);
  const rest = stem.slice(colonIndex + 1);
  const yearMatch = /^(\d{4})(.+)$/u.exec(prefix);
  const year = yearMatch ? yearMatch[1] : null;
  const section = yearMatch ? yearMatch[2] : prefix;
  const dashIndex = rest.lastIndexOf('-');
  const title = dashIndex === -1 ? rest : rest.slice(0, dashIndex);
  const publisher = dashIndex === -1 ? null : rest.slice(dashIndex + 1);
  return {
    year,
    section: section || null,
    title: title || stem,
    publisher: publisher || null,
  };
}

/**
 * Locale-independent deterministic ordering for generated IDs and paths.
 * @param {string} a
 * @param {string} b
 */
export function compareCodePoints(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}
