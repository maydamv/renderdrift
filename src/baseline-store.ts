/**
 * baseline-store.js
 * Filesystem-backed helpers for managing baseline screenshots.
 *
 * Layout: {baselineDir}/{projectSlug}/{viewport}/{slug}.png
 * The project slug partitions baselines so multiple sites can coexist
 * without `/about` from one site overwriting `/about` from another.
 */

import fs from 'fs';
import path from 'path';
import { pathToFilename } from './screenshotter.js';

function projectRoot(baselineDir, projectSlug) {
  if (!projectSlug) throw new Error('baseline-store: projectSlug is required');
  return path.join(baselineDir, projectSlug);
}

function baselinePath(baselineDir, projectSlug, pagePath, viewport) {
  return path.join(projectRoot(baselineDir, projectSlug), viewport, `${pathToFilename(pagePath)}.png`);
}

export function getBaseline(baselineDir, projectSlug, pagePath, viewport) {
  const p = baselinePath(baselineDir, projectSlug, pagePath, viewport);
  return fs.existsSync(p) ? p : null;
}

export function saveBaseline(baselineDir, projectSlug, pagePath, viewport, imagePath) {
  const dest = baselinePath(baselineDir, projectSlug, pagePath, viewport);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(imagePath, dest);
  return dest;
}

/**
 * List all baselines for one project. Returns array of
 * { path, viewport, imagePath, mtime }.
 */
export function listBaselines(baselineDir, projectSlug) {
  const root = projectRoot(baselineDir, projectSlug);
  const results = [];
  if (!fs.existsSync(root)) return results;

  const viewports = fs.readdirSync(root, { withFileTypes: true })
    .filter(d => d.isDirectory())
    .map(d => d.name);

  for (const viewport of viewports) {
    const vpDir = path.join(root, viewport);
    const files = fs.readdirSync(vpDir).filter(f => f.endsWith('.png'));

    for (const file of files) {
      const imagePath = path.join(vpDir, file);
      const stat = fs.statSync(imagePath);
      const slug = file.replace(/\.png$/, '');
      const pagePath = slug === 'home' ? '/' : '/' + slug.replace(/__/g, '/');

      results.push({ path: pagePath, viewport, imagePath, mtime: stat.mtime });
    }
  }

  return results;
}

/**
 * Recursively delete a project's baseline directory. Idempotent.
 */
export function deleteProjectBaselines(baselineDir, projectSlug) {
  const root = projectRoot(baselineDir, projectSlug);
  if (fs.existsSync(root)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
}
