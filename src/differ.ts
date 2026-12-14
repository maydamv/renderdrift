/**
 * differ.js
 * Pixel-diff two PNG files and write a diff image.
 * Uses pixelmatch for per-pixel comparison.
 */

import fs from 'fs';
import path from 'path';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';
import { DIFF_THRESHOLD, REGRESSION_THRESHOLD_PCT } from './config.js';

/**
 * Read a PNG file and return { data, width, height }
 */
function readPng(filePath) {
  const buf = fs.readFileSync(filePath);
  const png = PNG.sync.read(buf);
  return png; // { data, width, height }
}

/**
 * Resize the smaller image to match the larger one (pad with white).
 * This handles cases where prod/preprod pages have different heights.
 */
function normalizeSize(img1, img2) {
  const w = Math.max(img1.width, img2.width);
  const h = Math.max(img1.height, img2.height);

  function pad(img) {
    if (img.width === w && img.height === h) return img;
    const out = new PNG({ width: w, height: h });
    // Fill with white
    out.data.fill(255);
    // Copy original pixels
    PNG.bitblt(img, out, 0, 0, img.width, img.height, 0, 0);
    return out;
  }

  return [pad(img1), pad(img2)];
}

/**
 * Diff two PNG files.
 * Returns { diffPixels, totalPixels, diffPct, diffPath, heightDiff }
 */
export async function diffScreenshots({ prodPath, preprodPath, diffPath, threshold = DIFF_THRESHOLD }) {
  if (!fs.existsSync(prodPath)) {
    return { error: `prod screenshot missing: ${prodPath}` };
  }
  if (!fs.existsSync(preprodPath)) {
    return { error: `preprod screenshot missing: ${preprodPath}` };
  }

  let img1 = readPng(prodPath);
  let img2 = readPng(preprodPath);

  const heightDiff = Math.abs(img1.height - img2.height);

  // Normalize to same dimensions before diffing
  [img1, img2] = normalizeSize(img1, img2);

  const { width, height } = img1;
  const totalPixels = width * height;

  const diffPng = new PNG({ width, height });

  const diffPixels = pixelmatch(
    img1.data,
    img2.data,
    diffPng.data,
    width,
    height,
    {
      threshold,
      includeAA: false, // ignore anti-aliasing differences
      alpha: 0.3,       // dim unchanged pixels so changes pop
      diffColor: [255, 0, 0],      // red for changed pixels
      diffColorAlt: [0, 0, 255],   // blue for anti-aliased pixels
    }
  );

  const diffPct = (diffPixels / totalPixels) * 100;

  fs.mkdirSync(path.dirname(diffPath), { recursive: true });
  fs.writeFileSync(diffPath, PNG.sync.write(diffPng));

  return {
    diffPixels,
    totalPixels,
    diffPct,
    diffPath,
    heightDiff,
    width,
    height,
    isRegression: diffPct > REGRESSION_THRESHOLD_PCT,
  };
}

/**
 * Generate diff for all viewports of a page.
 */
export async function diffAllViewports({ pagePath, viewports, screenshotDir, diffDir, pathToFilename }) {
  const filename = pathToFilename(pagePath);
  const results = [];

  for (const vpName of Object.keys(viewports)) {
    const prodPath    = path.join(screenshotDir, 'prod',    vpName, `${filename}.png`);
    const preprodPath = path.join(screenshotDir, 'preprod', vpName, `${filename}.png`);
    const diffPath    = path.join(diffDir, vpName, `${filename}.png`);

    const result = await diffScreenshots({ prodPath, preprodPath, diffPath });
    results.push({ viewport: vpName, ...result });
  }

  return results;
}
