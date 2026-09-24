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
