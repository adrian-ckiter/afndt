import fs from 'node:fs/promises';
import path from 'node:path';
import { ContentError, ERROR_CODES, toContentError } from './errors.mjs';
import { allocateId, isValidId } from './ids.mjs';
import { compareCodePoints, resolveWithin } from './paths.mjs';
import { findUnsafeRootMarkdown, isRootArticle, sha256File } from './inventory.mjs';

export const MANIFEST_VERSION = 1;
export const ARTICLES_DIR = 'content/articles';
export const MANIFEST_PATH = 'content/manifest.json';

/**
 * Build a deterministic manifest descriptor list from an inventory.
 * IDs are allocated in source-path order so re-running on the same corpus
 * always produces byte-identical JSON.
 *
 * @param {Array<import('./inventory.mjs').inspectArticle extends (...args: any[]) => Promise<infer T> ? T : never>} inventory
 * @returns {Array<{ id: string, sourcePath: string, targetPath: string, title: string, publisher: string | null, year: string | null, section: string | null, bytes: number, sha256: string }>}
 */
export function buildManifestEntries(inventory) {
  const ordered = [...inventory].sort((a, b) => compareCodePoints(a.sourcePath, b.sourcePath));
  const usedIds = new Set();
  return ordered.map((item) => {
    const id = allocateId(item.name, usedIds);
    return {
      id,
      sourcePath: item.sourcePath,
      targetPath: `${ARTICLES_DIR}/${id}.md`,
      title: item.title,
      publisher: item.publisher,
      year: item.year,
      section: item.section,
      bytes: item.bytes,
      sha256: item.sha256,
    };
  });
}

/**
 * Create the manifest object for a given inventory.
 * @param {Array<Parameters<typeof buildManifestEntries>[0][number]>} inventory
 */
export function createManifest(inventory) {
  const articles = buildManifestEntries(inventory);
  return {
    schemaVersion: MANIFEST_VERSION,
    articlesDir: ARTICLES_DIR,
    counts: {
      articles: articles.length,
      byYear: articles.reduce((acc, item) => {
        const key = item.year ?? 'unknown';
        acc[key] = (acc[key] ?? 0) + 1;
        return acc;
      }, {}),
    },
    articles,
  };
}

/**
 * Serialize a manifest with stable key order and trailing newline.
 * @param {ReturnType<typeof createManifest>} manifest
 * @returns {string}
 */
export function serializeManifest(manifest) {
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

/**
 * Read and structurally validate the manifest file from disk.
 * @param {string} rootDir
 * @returns {Promise<ReturnType<typeof createManifest>>}
 */
export async function readManifest(rootDir) {
  const manifestAbsolute = resolveWithin(rootDir, MANIFEST_PATH, 'manifestPath');
  let raw;
  try {
    raw = await fs.readFile(manifestAbsolute, 'utf8');
  } catch (cause) {
    throw toContentError(ERROR_CODES.SOURCE_MISSING, `Manifest not found: ${MANIFEST_PATH}`, cause);
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (cause) {
    throw toContentError(ERROR_CODES.MANIFEST_INVALID, 'Manifest is not valid JSON', cause);
  }
  assertManifestShape(parsed);
  return parsed;
}

/**
 * Validate the schema and invariants of a manifest object.
 * @param {unknown} value
 * @returns {asserts value is ReturnType<typeof createManifest>}
 */
export function assertManifestShape(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ContentError(ERROR_CODES.MANIFEST_INVALID, 'Manifest root must be an object');
  }
  const m = /** @type {Record<string, unknown>} */ (value);
  if (m.schemaVersion !== MANIFEST_VERSION) {
    throw new ContentError(
      ERROR_CODES.MANIFEST_INVALID,
      `Unsupported manifest schemaVersion: ${String(m.schemaVersion)} (expected ${MANIFEST_VERSION})`
    );
  }
  if (m.articlesDir !== ARTICLES_DIR) {
    throw new ContentError(ERROR_CODES.MANIFEST_INVALID, `Unexpected articlesDir: ${String(m.articlesDir)}`);
  }
  if (!Array.isArray(m.articles)) {
    throw new ContentError(ERROR_CODES.MANIFEST_INVALID, 'Manifest articles must be an array');
  }
  if (m.counts && (typeof m.counts !== 'object' || m.counts === null)) {
    throw new ContentError(ERROR_CODES.MANIFEST_INVALID, 'Manifest counts must be an object');
  }
  const seenIds = new Set();
  const seenSources = new Set();
  const seenTargets = new Set();
  for (let index = 0; index < m.articles.length; index += 1) {
    const entry = m.articles[index];
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      throw new ContentError(ERROR_CODES.MANIFEST_INVALID, `Article #${index} must be an object`);
    }
    const e = /** @type {Record<string, unknown>} */ (entry);
    if (!isValidId(e.id)) {
      throw new ContentError(ERROR_CODES.INVALID_ID, `Article #${index} has an invalid id: ${String(e.id)}`);
    }
    if (seenIds.has(e.id)) {
      throw new ContentError(ERROR_CODES.DUPLICATE_ID, `Duplicate manifest id: ${e.id}`);
    }
    seenIds.add(e.id);
    for (const field of ['sourcePath', 'targetPath']) {
      try {
        resolveWithin('', String(e[field]), field);
      } catch (cause) {
        throw new ContentError(ERROR_CODES.MANIFEST_INVALID, `Article ${e.id} has an invalid ${field}`, {
          cause,
        });
      }
    }
    const sourcePath = /** @type {string} */ (e.sourcePath);
    const targetPath = /** @type {string} */ (e.targetPath);
    if (seenSources.has(sourcePath)) {
      throw new ContentError(ERROR_CODES.MANIFEST_INVALID, `Duplicate sourcePath: ${sourcePath}`);
    }
    if (seenTargets.has(targetPath)) {
      throw new ContentError(ERROR_CODES.MANIFEST_INVALID, `Duplicate targetPath: ${targetPath}`);
    }
    seenSources.add(sourcePath);
    seenTargets.add(targetPath);
    if (!isRootArticle(path.posix.basename(sourcePath)) || sourcePath.includes('/')) {
      throw new ContentError(ERROR_CODES.MANIFEST_INVALID, `Article ${e.id} has an invalid sourcePath: ${sourcePath}`);
    }
    if (targetPath !== `${ARTICLES_DIR}/${e.id}.md`) {
      throw new ContentError(
        ERROR_CODES.MANIFEST_INVALID,
        `Article ${e.id} targetPath must be ${ARTICLES_DIR}/${e.id}.md, got ${targetPath}`
      );
    }
    if (typeof e.title !== 'string' || e.title.length === 0) {
      throw new ContentError(ERROR_CODES.MANIFEST_INVALID, `Article ${e.id} has no title`);
    }
    for (const nullable of ['publisher', 'year', 'section']) {
      if (e[nullable] !== null && typeof e[nullable] !== 'string') {
        throw new ContentError(ERROR_CODES.MANIFEST_INVALID, `Article ${e.id} has invalid ${nullable}`);
      }
    }
    if (typeof e.bytes !== 'number' || !Number.isSafeInteger(e.bytes) || e.bytes <= 0) {
      throw new ContentError(ERROR_CODES.MANIFEST_INVALID, `Article ${e.id} has invalid bytes`);
    }
    if (typeof e.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(e.sha256)) {
      throw new ContentError(ERROR_CODES.MANIFEST_INVALID, `Article ${e.id} has invalid sha256`);
    }
  }
  if (m.counts && typeof m.counts === 'object' && m.counts !== null) {
    const counts = /** @type {Record<string, unknown>} */ (m.counts);
    if (counts.articles !== m.articles.length) {
      throw new ContentError(ERROR_CODES.MANIFEST_INVALID, 'Manifest counts.articles does not match articles.length');
    }
  }
}

/**
 * Validate the manifest against the actual filesystem.
 *
 * @param {string} rootDir
 * @returns {Promise<{ ok: true, manifest: ReturnType<typeof createManifest>, migrated: number, pending: number }>}
 */
export async function validateCorpus(rootDir) {
  const manifest = await readManifest(rootDir);
  let migrated = 0;
  let pending = 0;
  for (const entry of manifest.articles) {
    const sourceAbsolute = resolveWithin(rootDir, entry.sourcePath, 'sourcePath');
    const targetAbsolute = resolveWithin(rootDir, entry.targetPath, 'targetPath');
    let sourceExists = false;
    let targetExists = false;
    try {
      await fs.lstat(sourceAbsolute);
      sourceExists = true;
    } catch {
      sourceExists = false;
    }
    try {
      await fs.lstat(targetAbsolute);
      targetExists = true;
    } catch {
      targetExists = false;
    }
    if (!sourceExists && !targetExists) {
      throw new ContentError(
        ERROR_CODES.SOURCE_MISSING,
        `Article ${entry.id} is absent from both ${entry.sourcePath} and ${entry.targetPath}`
      );
    }
    if (sourceExists && targetExists) {
      throw new ContentError(
        ERROR_CODES.TARGET_EXISTS,
        `Article ${entry.id} exists at both ${entry.sourcePath} and ${entry.targetPath}`
      );
    }
    const actualPath = targetExists ? targetAbsolute : sourceAbsolute;
    const stat = await fs.lstat(actualPath);
    if (!stat.isFile() || stat.isSymbolicLink()) {
      throw new ContentError(ERROR_CODES.UNSAFE_FILE, `Article ${entry.id} is not a regular file`);
    }
    if (stat.size !== entry.bytes) {
      throw new ContentError(
        ERROR_CODES.MANIFEST_INVALID,
        `Article ${entry.id} byte size mismatch: expected ${entry.bytes}, got ${stat.size}`
      );
    }
    const digest = await sha256File(actualPath);
    if (digest !== entry.sha256) {
      throw new ContentError(ERROR_CODES.MANIFEST_INVALID, `Article ${entry.id} SHA-256 checksum mismatch`);
    }
    if (targetExists) {
      migrated += 1;
    } else {
      pending += 1;
    }
  }

  const listedTargets = new Set(manifest.articles.map((a) => a.targetPath));
  let actualArticles = [];
  try {
    actualArticles = await fs.readdir(resolveWithin(rootDir, ARTICLES_DIR, 'articlesDir'), { withFileTypes: true });
  } catch (cause) {
    if (!pending || manifest.articles.length > 0) {
      throw toContentError(ERROR_CODES.SOURCE_MISSING, `Articles directory missing: ${ARTICLES_DIR}`, cause);
    }
  }
  const unlisted = actualArticles
    .filter((entry) => entry.name.endsWith('.md') && !listedTargets.has(`${ARTICLES_DIR}/${entry.name}`))
    .map((entry) => entry.name)
    .sort();
  if (unlisted.length > 0) {
    throw new ContentError(
      ERROR_CODES.MANIFEST_INVALID,
      `Unlisted articles in ${ARTICLES_DIR}: ${unlisted.join(', ')}`,
      { details: unlisted }
    );
  }
  const unsafeRoot = await findUnsafeRootMarkdown(rootDir);
  if (unsafeRoot.length > 0) {
    throw new ContentError(
      ERROR_CODES.UNSAFE_FILE,
      `Unsafe or malformed Markdown files at corpus root: ${unsafeRoot.join(', ')}`,
      { details: unsafeRoot }
    );
  }
  return { ok: true, manifest, migrated, pending };
}

/**
 * Atomically write the manifest to `content/manifest.json`.
 * @param {string} rootDir
 * @param {ReturnType<typeof createManifest>} manifest
 */
export async function writeManifest(rootDir, manifest) {
  assertManifestShape(manifest);
  const target = resolveWithin(rootDir, MANIFEST_PATH, 'manifestPath');
  await fs.mkdir(path.dirname(target), { recursive: true });
  const temp = `${target}.${process.pid}.tmp`;
  try {
    await fs.writeFile(temp, serializeManifest(manifest), 'utf8');
    await fs.rename(temp, target);
  } catch (cause) {
    await fs.rm(temp, { force: true }).catch(() => {});
    throw toContentError(ERROR_CODES.IO_ERROR, `Could not write manifest: ${MANIFEST_PATH}`, cause);
  }
}
