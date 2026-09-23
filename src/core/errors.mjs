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

export class ContentError extends Error {
  /**
   * @param {string} code One of ERROR_CODES.
   * @param {string} message Human-readable explanation.
   * @param {{ cause?: unknown, details?: unknown }} [options]
   */
  constructor(code, message, options = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'ContentError';
    this.code = code;
    if (options.details !== undefined) {
      this.details = options.details;
    }
  }
}

/**
 * Wrap an unexpected filesystem/JSON failure with a stable error code.
 * @param {string} code
 * @param {string} message
 * @param {unknown} cause
 */
export function toContentError(code, message, cause) {
  if (cause instanceof ContentError) {
    return cause;
  }
  return new ContentError(code, message, { cause });
}
