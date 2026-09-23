/**
 * Typed error codes shared by the content registry modules.
 * Keeping the catalogue in one place makes CLI reporting and tests deterministic.
 */
export const ERROR_CODES = Object.freeze({
  INVALID_PATH: 'INVALID_PATH',
  PATH_ESCAPE: 'PATH_ESCAPE',
  INVALID_NAME: 'INVALID_NAME',
  UNSAFE_FILE: 'UNSAFE_FILE',
  INVALID_ID: 'INVALID_ID',
  DUPLICATE_ID: 'DUPLICATE_ID',
  MANIFEST_INVALID: 'MANIFEST_INVALID',
  SOURCE_MISSING: 'SOURCE_MISSING',
  TARGET_EXISTS: 'TARGET_EXISTS',
  ROLLBACK_UNAVAILABLE: 'ROLLBACK_UNAVAILABLE',
  LIMIT_EXCEEDED: 'LIMIT_EXCEEDED',
  IO_ERROR: 'IO_ERROR',
  USAGE: 'USAGE',
});
