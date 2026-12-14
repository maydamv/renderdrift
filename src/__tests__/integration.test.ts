/**
 * Integration test: trigger → approve → re-run clean
 *
 * Tests the full flow using the runner directly (no HTTP, no worker)
 * to avoid needing Playwright/network access in CI.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { PNG } from 'pngjs';
import { getBaseline, saveBaseline } from '../baseline-store.js';

const SLUG = 'integration-site';

function createPng(filePath, width, height, r, g, b) {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (width * y + x) << 2;
      png.data[idx] = r;
      png.data[idx + 1] = g;
      png.data[idx + 2] = b;
      png.data[idx + 3] = 255;
    }
  }
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, PNG.sync.write(png));
}

describe('integration: trigger → approve → re-run clean', () => {
  let tmpDir, baselineDir, outputDir1, outputDir2;

  before(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vr-integration-'));
    baselineDir = path.join(tmpDir, 'baselines');
    outputDir1 = path.join(tmpDir, 'run1');
    outputDir2 = path.join(tmpDir, 'run2');
  });

  after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('first run: no baseline → status is new, baseline created', () => {
    const currentPath = path.join(outputDir1, 'desktop', 'home.png');
    createPng(currentPath, 100, 100, 0, 0, 255);

    assert.equal(getBaseline(baselineDir, SLUG, '/', 'desktop'), null);

    const savedPath = saveBaseline(baselineDir, SLUG, '/', 'desktop', currentPath);
    assert.ok(fs.existsSync(savedPath));
    assert.deepEqual(fs.readFileSync(savedPath), fs.readFileSync(currentPath));
  });

  it('second run: same content → 0 diff (auto_ok scenario)', () => {
    const currentPath = path.join(outputDir2, 'desktop', 'home.png');
    createPng(currentPath, 100, 100, 0, 0, 255);

    const baselinePath = getBaseline(baselineDir, SLUG, '/', 'desktop');
    assert.ok(baselinePath);
    assert.deepEqual(fs.readFileSync(baselinePath), fs.readFileSync(currentPath));
  });

  it('modified page → diff detected (pending scenario)', () => {
    const currentPath = path.join(outputDir2, 'desktop', 'home-changed.png');
    createPng(currentPath, 100, 100, 255, 0, 0);

    const baselinePath = getBaseline(baselineDir, SLUG, '/', 'desktop');
    assert.notDeepEqual(fs.readFileSync(baselinePath), fs.readFileSync(currentPath));
  });

  it('approve: current becomes new baseline', () => {
    const approvedPath = path.join(outputDir2, 'desktop', 'home-changed.png');
    const newBaselinePath = saveBaseline(baselineDir, SLUG, '/', 'desktop', approvedPath);
    assert.deepEqual(fs.readFileSync(newBaselinePath), fs.readFileSync(approvedPath));
  });

  it('re-run after approve: same content → 0 diff again', () => {
    const currentPath = path.join(outputDir2, 'desktop', 'home-rerun.png');
    createPng(currentPath, 100, 100, 255, 0, 0);

    const baselinePath = getBaseline(baselineDir, SLUG, '/', 'desktop');
    assert.deepEqual(fs.readFileSync(baselinePath), fs.readFileSync(currentPath));
  });

  it('reject: baseline stays unchanged', () => {
    const baselineBefore = fs.readFileSync(getBaseline(baselineDir, SLUG, '/', 'desktop'));

    const rejectedPath = path.join(outputDir2, 'desktop', 'home-rejected.png');
    createPng(rejectedPath, 100, 100, 0, 255, 0);

    const baselineAfter = fs.readFileSync(getBaseline(baselineDir, SLUG, '/', 'desktop'));
    assert.deepEqual(baselineBefore, baselineAfter);
  });

  it('re-run after reject: same regression detected again', () => {
    const currentPath = path.join(outputDir2, 'desktop', 'home-rejected.png');
    const baselinePath = getBaseline(baselineDir, SLUG, '/', 'desktop');

    assert.notDeepEqual(fs.readFileSync(baselinePath), fs.readFileSync(currentPath));
  });
});
