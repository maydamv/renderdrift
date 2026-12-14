import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { getBaseline, saveBaseline, listBaselines, deleteProjectBaselines } from '../baseline-store.js';

const SLUG = 'demo-site';

function createTestPng(filePath) {
  const png = Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108020000009001' +
    '2e00000000c49444154789c6260f8cf0000000200017367a1210000000049454e44ae426082',
    'hex',
  );
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, png);
}

describe('baseline-store', () => {
  let tmpDir;

  before(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vr-test-'));
  });

  after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  describe('getBaseline', () => {
    it('returns null when no baseline exists', () => {
      const result = getBaseline(path.join(tmpDir, 'empty'), SLUG, '/', 'desktop');
      assert.equal(result, null);
    });

    it('returns the path when baseline exists', () => {
      const baselineDir = path.join(tmpDir, 'baselines-get');
      const expected = path.join(baselineDir, SLUG, 'desktop', 'home.png');
      createTestPng(expected);

      const result = getBaseline(baselineDir, SLUG, '/', 'desktop');
      assert.equal(result, expected);
    });

    it('handles nested paths correctly', () => {
      const baselineDir = path.join(tmpDir, 'baselines-nested');
      const expected = path.join(baselineDir, SLUG, 'mobile', 'a__b__c.png');
      createTestPng(expected);

      const result = getBaseline(baselineDir, SLUG, '/a/b/c', 'mobile');
      assert.equal(result, expected);
    });
  });

  describe('saveBaseline', () => {
    it('copies the image into a project-scoped path', () => {
      const baselineDir = path.join(tmpDir, 'baselines-save');
      const sourcePng = path.join(tmpDir, 'source.png');
      createTestPng(sourcePng);

      const result = saveBaseline(baselineDir, SLUG, '/about', 'tablet', sourcePng);

      assert.equal(result, path.join(baselineDir, SLUG, 'tablet', 'about.png'));
      assert.ok(fs.existsSync(result));

      const original = fs.readFileSync(sourcePng);
      const saved = fs.readFileSync(result);
      assert.deepEqual(saved, original);
    });

    it('partitions baselines from different projects', () => {
      const baselineDir = path.join(tmpDir, 'baselines-multi');
      const sourceA = path.join(tmpDir, 'a.png');
      const sourceB = path.join(tmpDir, 'b.png');
      createTestPng(sourceA);
      // intentionally different bytes for project B
      fs.writeFileSync(sourceB, Buffer.concat([fs.readFileSync(sourceA), Buffer.from([0])]));

      const a = saveBaseline(baselineDir, 'site-a', '/', 'desktop', sourceA);
      const b = saveBaseline(baselineDir, 'site-b', '/', 'desktop', sourceB);

      assert.notEqual(a, b);
      assert.deepEqual(fs.readFileSync(a), fs.readFileSync(sourceA));
      assert.deepEqual(fs.readFileSync(b), fs.readFileSync(sourceB));
    });
  });

  describe('listBaselines', () => {
    it('returns empty array for non-existent project dir', () => {
      const result = listBaselines(path.join(tmpDir, 'nope'), SLUG);
      assert.deepEqual(result, []);
    });

    it('lists only baselines for the requested project', () => {
      const baselineDir = path.join(tmpDir, 'baselines-list');
      const src = path.join(tmpDir, 'list-source.png');
      createTestPng(src);

      saveBaseline(baselineDir, 'projA', '/', 'desktop', src);
      saveBaseline(baselineDir, 'projA', '/contact', 'desktop', src);
      saveBaseline(baselineDir, 'projB', '/', 'desktop', src);

      const a = listBaselines(baselineDir, 'projA');
      const b = listBaselines(baselineDir, 'projB');

      assert.equal(a.length, 2);
      assert.equal(b.length, 1);
    });
  });

  describe('deleteProjectBaselines', () => {
    it('removes all baseline files for the project', () => {
      const baselineDir = path.join(tmpDir, 'baselines-delete');
      const src = path.join(tmpDir, 'del-source.png');
      createTestPng(src);

      saveBaseline(baselineDir, 'projC', '/', 'desktop', src);
      saveBaseline(baselineDir, 'projD', '/', 'desktop', src);
      assert.ok(fs.existsSync(path.join(baselineDir, 'projC')));

      deleteProjectBaselines(baselineDir, 'projC');
      assert.ok(!fs.existsSync(path.join(baselineDir, 'projC')));
      // sibling project untouched
      assert.ok(fs.existsSync(path.join(baselineDir, 'projD')));
    });

    it('is idempotent when the project dir is missing', () => {
      const baselineDir = path.join(tmpDir, 'baselines-delete-empty');
      assert.doesNotThrow(() => deleteProjectBaselines(baselineDir, 'nothing-here'));
    });
  });
});
