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
