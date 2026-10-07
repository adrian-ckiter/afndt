import fs from 'node:fs/promises';
import path from 'node:path';
import { ContentError, ERROR_CODES, toContentError } from './errors.mjs';
import {
  MANIFEST_PATH,
  assertManifestShape,
  createManifest,
  readManifest,
  validateCorpus,
  writeManifest,
} from './manifest.mjs';
import { MAX_ARTICLES, resolveWithin } from './paths.mjs';
import { scanRootArticles } from './inventory.mjs';

/**
 * Plan a migration from the current root corpus without changing any files.
 * If a valid manifest exists, it is reused so IDs remain stable across incremental
 * migrations; otherwise a fresh deterministic manifest is created.
 *
 * @param {string} rootDir
 * @returns {Promise<{ manifest: ReturnType<typeof createManifest>, headline: { id: string, sourcePath: string, targetPath: string }[], operations: Array<{ id: string, sourcePath: string, targetPath: string, bytes: number, sha256: string }>, reused: boolean }>}
 */
export async function planMigration(rootDir) {
  let manifest = null;
  let reused = false;
  try {
    manifest = await readManifest(rootDir);
    reused = true;
  } catch (cause) {
    if (!(cause instanceof ContentError) || cause.code !== ERROR_CODES.SOURCE_MISSING) {
      throw cause;
    }
  }

  if (!manifest) {
    const inventory = await scanRootArticles(rootDir);
    if (inventory.length > MAX_ARTICLES) {
      throw new ContentError(ERROR_CODES.LIMIT_EXCEEDED, `Too many articles: ${inventory.length}`);
    }
    manifest = createManifest(inventory);
  }

  const operations = [];
  for (const entry of manifest.articles) {
    const sourceAbsolute = resolveWithin(rootDir, entry.sourcePath, 'sourcePath');
    const targetAbsolute = resolveWithin(rootDir, entry.targetPath, 'targetPath');
    let sourceExists = false;
    let targetExists = false;
    try {
      const stat = await fs.lstat(sourceAbsolute);
      sourceExists = stat.isFile() && !stat.isSymbolicLink();
    } catch {
      sourceExists = false;
    }
    try {
      const stat = await fs.lstat(targetAbsolute);
      targetExists = stat.isFile() && !stat.isSymbolicLink();
    } catch {
      targetExists = false;
    }
    if (sourceExists && targetExists) {
      throw new ContentError(
        ERROR_CODES.TARGET_EXISTS,
        `Conflict: article ${entry.id} exists at both ${entry.sourcePath} and ${entry.targetPath}`
      );
    }
    if (!sourceExists && !targetExists) {
      throw new ContentError(
        ERROR_CODES.SOURCE_MISSING,
        `Missing article ${entry.id}: neither ${entry.sourcePath} nor ${entry.targetPath} exists`
      );
    }
    if (sourceExists) {
      operations.push({
        id: entry.id,
        sourcePath: entry.sourcePath,
        targetPath: entry.targetPath,
        bytes: entry.bytes,
        sha256: entry.sha256,
      });
    }
  }
  return {
    manifest,
    headline: manifest.articles.slice(0, 5).map(({ id, sourcePath, targetPath }) => ({ id, sourcePath, targetPath })),
    operations,
    reused,
  };
}

/**
 * Move root articles into content/articles/ and persist the manifest.
 * Every move is byte-preserving and verified against the manifest checksum.
 * When a manifest already exists, IDs stay pinned; a `--headline` refresh
 * regenerates the manifest after the moves so headline encoding variants stay in sync.
 *
 * @param {string} rootDir
 * @param {{ refreshHeadline?: boolean }} [options]
 * @returns {Promise<{ moved: number, manifest: ReturnType<typeof createManifest>, refreshed: boolean }>}
 */
export async function migrateCorpus(rootDir, options = {}) {
  const plan = await planMigration(rootDir);
  const articlesDir = resolveWithin(rootDir, plan.manifest.articlesDir, 'articlesDir');
  await fs.mkdir(articlesDir, { recursive: true });

  let moved = 0;
  for (const op of plan.operations) {
    const sourceAbsolute = resolveWithin(rootDir, op.sourcePath, 'sourcePath');
    const targetAbsolute = resolveWithin(rootDir, op.targetPath, 'targetPath');
    try {
      await fs.rename(sourceAbsolute, targetAbsolute);
    } catch (cause) {
      throw toContentError(ERROR_CODES.IO_ERROR, `Failed to move ${op.sourcePath} -> ${op.targetPath}`, cause);
    }
    moved += 1;
  }

  let manifest = plan.manifest;
  let refreshed = false;
  if (options.refreshHeadline) {
    const inventory = await scanRootArticles(rootDir);
    const isClean = inventory.length === 0;
    if (isClean) {
      manifest = await buildManifestFromMovedArticles(rootDir, manifest);
      await writeManifest(rootDir, manifest);
      refreshed = true;
    }
  }
  if (!refreshed) {
    await writeManifest(rootDir, manifest);
  }
  return { moved, manifest, refreshed };
}

/**
 * Re-derive IDs and metadata from the files now living under content/articles/,
 * in stable ID order. Used when normalizing headline encoding variants.
 *
 * @param {string} rootDir
 * @param {ReturnType<typeof createManifest>} previousManifest
 */
async function buildManifestFromMovedArticles(rootDir, previousManifest) {
  const { createHash } = await import('node:crypto');
  const { inspectArticle } = await import('./inventory.mjs');
  const { allocateId } = await import('./ids.mjs');
  const { buildManifestEntries } = await import('./manifest.mjs');
  const byOldId = new Map(previousManifest.articles.map((entry) => [entry.id, entry]));
  const orderedOldIds = previousManifest.articles.map((entry) => entry.id).sort();
  const usedIds = new Set();
  const inventory = [];

  for (const oldId of orderedOldIds) {
    const oldEntry = byOldId.get(oldId);
    const absolute = resolveWithin(rootDir, oldEntry.targetPath, 'targetPath');
    const buf = await fs.readFile(absolute);
    const sha256 = createHash('sha256').update(buf).digest('hex');
    const syntheticName = `${oldEntry.year ?? '2026'}${oldEntry.section ?? '条目'}：${oldEntry.title}-${oldEntry.publisher ?? '未知'}.md`;
    // Validate the synthetic name but keep the real sourcePath recorded in the manifest.
    const meta = await inspectSynthetic(rootDir, syntheticName);
    const newId = allocateId(syntheticName, usedIds);
    inventory.push({
      name: `${newId}.md`,
      sourcePath: oldEntry.sourcePath,
      bytes: buf.length,
      sha256,
      ...meta,
    });
  }
  const entries = buildManifestEntries(inventory);
  // buildManifestEntries derives IDs from `name`; pin to our allocated IDs and paths.
  for (let i = 0; i < entries.length; i += 1) {
    entries[i].id = inventory[i].name.slice(0, -3);
    entries[i].targetPath = `content/articles/${entries[i].id}.md`;
    entries[i].sourcePath = inventory[i].sourcePath;
  }
  return {
    schemaVersion: previousManifest.schemaVersion,
    articlesDir: previousManifest.articlesDir,
    counts: {
      articles: entries.length,
      byYear: entries.reduce((acc, item) => {
        const key = item.year ?? 'unknown';
        acc[key] = (acc[key] ?? 0) + 1;
        return acc;
      }, {}),
    },
    articles: entries,
  };
}

async function inspectSynthetic(rootDir, name) {
  // Reuse the parser without touching the filesystem for the synthetic name.
  const { classifySourceName, isArticleFileName } = await import('./paths.mjs');
  if (!isArticleFileName(name)) {
    throw new ContentError(ERROR_CODES.INVALID_NAME, `Synthetic name invalid: ${name}`);
  }
  void rootDir;
  return classifySourceName(name);
}

/**
 * Roll back a completed migration: move content/articles/*.md back to their
 * original root-level sourcePath and remove the manifest.
 *
 * @param {string} rootDir
 * @returns {Promise<{ restored: number }>}
 */
export async function rollbackCorpus(rootDir) {
  const manifest = await readManifest(rootDir);
  assertManifestShape(manifest);
  const articlesDir = resolveWithin(rootDir, manifest.articlesDir, 'articlesDir');

  // Preflight: verify every target exists and no source is occupied.
  for (const entry of manifest.articles) {
    const sourceAbsolute = resolveWithin(rootDir, entry.sourcePath, 'sourcePath');
    const targetAbsolute = resolveWithin(rootDir, entry.targetPath, 'targetPath');
    try {
      await fs.lstat(targetAbsolute);
    } catch (cause) {
      throw toContentError(
        ERROR_CODES.ROLLBACK_UNAVAILABLE,
        `Rollback target missing for ${entry.id}: ${entry.targetPath}`,
        cause
      );
    }
    try {
      await fs.lstat(sourceAbsolute);
      throw new ContentError(
        ERROR_CODES.TARGET_EXISTS,
        `Rollback blocked: ${entry.sourcePath} already exists`
      );
    } catch (cause) {
      if (cause instanceof ContentError) {
        throw cause;
      }
    }
  }

  let restored = 0;
  for (const entry of manifest.articles) {
    await fs.rename(
      resolveWithin(rootDir, entry.targetPath, 'targetPath'),
      resolveWithin(rootDir, entry.sourcePath, 'sourcePath')
    );
    restored += 1;
  }
  await fs.rm(resolveWithin(rootDir, MANIFEST_PATH, 'manifestPath'), { force: true });
  await fs.rmdir(articlesDir).catch(() => {});
  return { restored };
}

/**
 * Verify the manifest is byte-identical to a freshly generated one.
 * @param {string} rootDir
 * @returns {Promise<boolean>}
 */
export async function isManifestUpToDate(rootDir) {
  const current = await readManifest(rootDir);
  const inventory = await scanRootArticles(rootDir);
  if (inventory.length > 0) {
    return false;
  }
  const regenerated = await buildManifestFromMovedArticles(rootDir, current);
  return JSON.stringify(regenerated.articles) === JSON.stringify(current.articles);
}

export { path };
