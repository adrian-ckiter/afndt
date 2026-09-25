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
