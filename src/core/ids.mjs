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
