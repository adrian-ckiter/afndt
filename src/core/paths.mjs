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
