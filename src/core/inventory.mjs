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
export async function inspectArticle(rootDir, name) {
  if (!isRootArticle(name)) {
    throw new ContentError(ERROR_CODES.UNSAFE_FILE, `Refusing to inspect a non-article file: ${String(name)}`);
  }
  const absolute = resolveWithin(rootDir, name, 'sourcePath');
  let stat;
  try {
    stat = await fs.lstat(absolute);
  } catch (cause) {
    throw toContentError(ERROR_CODES.SOURCE_MISSING, `Cannot stat article: ${name}`, cause);
  }
  if (!stat.isFile() || stat.isSymbolicLink()) {
    throw new ContentError(ERROR_CODES.UNSAFE_FILE, `Article must be a regular file, not a symlink or directory: ${name}`);
  }
  if (stat.size === 0) {
    throw new ContentError(ERROR_CODES.UNSAFE_FILE, `Article is empty: ${name}`);
  }
  if (stat.size > MAX_FILE_BYTES) {
    throw new ContentError(ERROR_CODES.LIMIT_EXCEEDED, `Article exceeds ${MAX_FILE_BYTES} bytes: ${name}`);
  }
  const meta = classifySourceName(name);
  return {
    name,
    sourcePath: name,
    bytes: stat.size,
    sha256: await sha256File(absolute),
    ...meta,
  };
}

/**
 * List all root-level Markdown articles in deterministic code-point order.
 * Symlinks, directories, hidden files and documentation files are excluded.
 *
 * @param {string} rootDir
 * @returns {Promise<Array<Awaited<ReturnType<typeof inspectArticle>>>>}
 */
export async function scanRootArticles(rootDir) {
  let entries;
  try {
    entries = await fs.readdir(rootDir, { withFileTypes: true });
  } catch (cause) {
    throw toContentError(ERROR_CODES.IO_ERROR, `Cannot read corpus root: ${rootDir}`, cause);
  }
  const names = entries
    .filter((entry) => entry.isFile() && isRootArticle(entry.name))
    .map((entry) => entry.name)
    .sort();
  if (names.length > MAX_ARTICLES) {
    throw new ContentError(ERROR_CODES.LIMIT_EXCEEDED, `Article count exceeds ${MAX_ARTICLES}`);
  }
  const articles = [];
  for (const name of names) {
    articles.push(await inspectArticle(rootDir, name));
  }
  return articles;
}

/**
 * Find root-level .md files that look like articles but are unsafe/unsupported
 * (e.g. symlinks, empty files, oversized files). Used by validation to report
 * leftover anomalies without silently ignoring them.
 *
 * @param {string} rootDir
 * @returns {Promise<string[]>}
 */
export async function findUnsafeRootMarkdown(rootDir) {
  let entries;
  try {
    entries = await fs.readdir(rootDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const suspicious = [];
  for (const entry of entries) {
    if (!entry.name.endsWith('.md') || ROOT_DOC_FILES.has(entry.name)) {
      continue;
    }
    if (!entry.isFile() || !isArticleFileName(entry.name)) {
      suspicious.push(entry.name);
      continue;
    }
    const absolute = resolveWithin(rootDir, entry.name, 'sourcePath');
    try {
      const stat = await fs.lstat(absolute);
      if (stat.size === 0 || stat.size > MAX_FILE_BYTES) {
        suspicious.push(entry.name);
      }
    } catch {
      suspicious.push(entry.name);
    }
  }
  return suspicious.sort();
}

export { path };
