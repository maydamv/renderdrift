/**
 * runner.js
 * Runs visual regression against baselines (single-env mode).
 *
 * Captures screenshots of the target site and diffs them against
 * the baseline directory. New pages (no baseline) are saved as
 * the initial baseline with status 'new'.
 */

import path from 'path';
import fs from 'fs';
import { chromium } from 'playwright';
import { captureScreenshot, pathToFilename, Semaphore } from './screenshotter.js';
import { diffScreenshots } from './differ.js';
import { getBaseline, saveBaseline } from './baseline-store.js';
import {
  VIEWPORTS,
  DEFAULT_CONCURRENCY,
  REGRESSION_THRESHOLD_PCT,
  RUNNER_BATCH_SIZE,
  BROWSER_RESET_EVERY,
  VIEWPORT_TIMEOUT_MS,
} from './config.js';

/**
 * Race a promise against a timeout. If the timeout fires first, the outer
 * await rejects — the original promise keeps running in the background but
 * nobody is waiting on it, so batch progress is unblocked. This is the
 * safety net over Playwright's internal timeouts: if a Chromium tab ends
 * up zombie (e.g. page.close() never resolves after a screenshot timeout),
 * we don't wedge the entire batch on it.
 */
function withTimeout(promise, ms, label) {
  let timeoutHandle;
  const timeoutPromise = new Promise((_, reject) => {
    timeoutHandle = setTimeout(
      () => reject(new Error(`Timeout ${ms}ms: ${label}`)),
      ms,
    );
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    clearTimeout(timeoutHandle);
  });
}

/**
 * Run screenshots against baselines.
 *
 * Pages are processed in batches (default 50) with a configurable number of
 * concurrent browser tabs per batch. Progress is logged after every batch,
 * and an optional `onPageDone` callback is invoked as each page finishes so
 * the caller can persist results incrementally — that way a crash mid-run
 * doesn't lose the pages that were already captured.
 *
 * @param {Object} opts
 * @param {string}   opts.baselineDir       - absolute path to baselines on disk
 * @param {string}   opts.projectSlug       - project slug used to partition baseline storage
 * @param {string}   opts.outputDir         - where to write current run artifacts
 * @param {Array}    opts.pages             - array of { path } to check
 * @param {Object}   opts.viewports         - same shape as config.js VIEWPORTS
 * @param {string}   opts.targetBase        - base URL to screenshot (required)
 * @param {number}   opts.concurrency       - max concurrent pages (defaults to DEFAULT_CONCURRENCY)
 * @param {Function} opts.checkCancelled    - async () => boolean, polled every 3s
 * @param {Function} opts.onPageDone        - async (pageResults) => void, called per page
 * @param {number}   opts.batchSize         - pages per batch (defaults to RUNNER_BATCH_SIZE)
 * @param {number}   opts.browserResetEvery - restart browser every N pages (0 disables)
 * @returns {Promise<RunResult>}
 */
export async function runAgainstBaselines({
  baselineDir,
  projectSlug,
  outputDir,
  pages,
  viewports = VIEWPORTS,
  targetBase,
  concurrency = DEFAULT_CONCURRENCY,
  checkCancelled = null,
  onPageDone = null,
  batchSize = RUNNER_BATCH_SIZE,
  browserResetEvery = BROWSER_RESET_EVERY,
}) {
  if (!projectSlug) throw new Error('runAgainstBaselines: projectSlug is required');
  if (!targetBase) throw new Error('runAgainstBaselines: targetBase is required');
  fs.mkdirSync(outputDir, { recursive: true });

  console.log(
    `[runner] Starting: ${pages.length} pages, concurrency=${concurrency}, `
    + `batchSize=${batchSize}, browserResetEvery=${browserResetEvery}`,
  );

  let browser = await chromium.launch({ headless: true });
  let browserRecoveryPromise = null;
  const semaphore = new Semaphore(concurrency);
  const results = [];
  let cancelled = false;

  // Re-launch browser if it crashed. Only one recovery runs at a time.
  // Never recover if the run was cancelled — we closed the browser on purpose.
  async function recoverBrowser() {
    if (cancelled) return;
    if (!browserRecoveryPromise) {
      browserRecoveryPromise = (async () => {
        console.log('[runner] Browser crashed, relaunching...');
        try { await browser.close(); } catch {}
        browser = await chromium.launch({ headless: true });
        browserRecoveryPromise = null;
      })();
    }
    return browserRecoveryPromise;
  }

  // Background cancellation watcher — polls the DB every 3s so we can
  // react to user cancellation within seconds, even mid-screenshot.
  // Closing the browser makes every in-flight page.screenshot()/newPage()
  // throw immediately so tasks unwind instead of burning through the rest
  // of the page list one 45-second timeout at a time.
  let watcherStop = false;
  const watcher = (async () => {
    if (!checkCancelled) return;
    while (!watcherStop && !cancelled) {
      try {
        if (await checkCancelled()) {
          cancelled = true;
          console.log('[runner] Cancellation detected, tearing down browser to abort in-flight captures');
          try { await browser.close(); } catch { /* already closed */ }
          return;
        }
      } catch (err) {
        console.error('[runner] checkCancelled error (ignored):', err.message);
      }
      await new Promise((r) => setTimeout(r, 3000));
    }
  })();

  // Run one (page, viewport) pair end-to-end: screenshot + diff. Returns the
  // result row, or null if cancelled. Normal screenshot/diff errors are
  // converted to an 'error' row; only cancellation throws. Wrapped by
  // `withTimeout` at the call site so a zombie tab can't wedge the batch.
  async function runViewportWork(pagePath, vpName, vpSize) {
    const filename = pathToFilename(pagePath);
    const currentPath = path.join(outputDir, vpName, `${filename}.png`);

    async function takeScreenshot() {
      const page = await browser.newPage();
      // tsx/esbuild wraps function declarations in __name(fn, name) helpers for
      // stack traces. When those wrapped functions are serialized into
      // page.evaluate(), the browser context has no __name → ReferenceError.
      // Shim it as the identity function on every page before any evaluate runs.
      await page.addInitScript({ content: 'globalThis.__name = function(fn) { return fn; };' });
      try {
        const captureResult = await captureScreenshot({
          page,
          url: targetBase + pagePath,
          outPath: currentPath,
          viewport: vpSize,
        });
        if (captureResult?.error) throw new Error(captureResult.error);
      } finally {
        await page.close();
      }
    }

    try {
      try {
        await takeScreenshot();
      } catch (err) {
        if (err.message.includes('has been closed') || err.message.includes('Target page')) {
          await recoverBrowser();
          if (cancelled) throw err;
          await takeScreenshot();
        } else {
          throw err;
        }
      }
    } catch (err) {
      if (cancelled) return null;
      console.error(`[runner] Failed to screenshot ${pagePath} [${vpName}]:`, err.message);
      return {
        path: pagePath,
        viewport: vpName,
        diffPct: 0,
        diffPixels: 0,
        status: 'error',
        errorMessage: err.message || String(err),
        paths: { current: null, baseline: null, diff: null },
      };
    }

    const existingBaseline = getBaseline(baselineDir, projectSlug, pagePath, vpName);

    if (!existingBaseline) {
      const savedPath = saveBaseline(baselineDir, projectSlug, pagePath, vpName, currentPath);
      return {
        path: pagePath,
        viewport: vpName,
        diffPct: 0,
        diffPixels: 0,
        status: 'new',
        paths: { current: currentPath, baseline: savedPath, diff: null },
      };
    }

    const diffPath = path.join(outputDir, vpName, `${filename}.diff.png`);
    const diffResult = await diffScreenshots({
      prodPath: existingBaseline,
      preprodPath: currentPath,
      diffPath,
    });

    if (diffResult.error) {
      try { fs.unlinkSync(currentPath); } catch {}
      return {
        path: pagePath,
        viewport: vpName,
        diffPct: 0,
        diffPixels: 0,
        status: 'error',
        errorMessage: diffResult.error,
        paths: { current: null, baseline: existingBaseline, diff: null },
      };
    }

    if (diffResult.diffPct > REGRESSION_THRESHOLD_PCT) {
      // Freeze the baseline this run was compared against. The live file in
      // the baseline store gets overwritten on approval, so pointing the
      // result at it would make old runs (and Linear attachments) show the
      // new image on both sides.
      const baselineSnapshot = path.join(outputDir, vpName, `${filename}.baseline.png`);
      let baselineForResult = existingBaseline;
      try {
        fs.copyFileSync(existingBaseline, baselineSnapshot);
        baselineForResult = baselineSnapshot;
      } catch (err) {
        console.warn(`[runner] Could not snapshot baseline for ${pagePath} (${vpName}): ${err.message}`);
      }
      return {
        path: pagePath,
        viewport: vpName,
        diffPct: diffResult.diffPct,
        diffPixels: diffResult.diffPixels,
        status: 'pending',
        paths: { current: currentPath, baseline: baselineForResult, diff: diffPath },
      };
    }

    try { fs.unlinkSync(currentPath); } catch {}
    try { fs.unlinkSync(diffPath); } catch {}
    return {
      path: pagePath,
      viewport: vpName,
      diffPct: diffResult.diffPct,
      diffPixels: diffResult.diffPixels,
      status: 'auto_ok',
      paths: { current: null, baseline: existingBaseline, diff: null },
    };
  }

  // Process all viewports of a single page. Appends to `results` and invokes
  // the per-page callback so the worker can persist incrementally.
  async function processSinglePage(pagePath) {
    if (cancelled) return;
    const pageResults = [];

    for (const [vpName, vpSize] of Object.entries(viewports)) {
      if (cancelled) break;

      await semaphore.acquire();
      if (cancelled) { semaphore.release(); break; }

      try {
        const result = await withTimeout(
          runViewportWork(pagePath, vpName, vpSize),
          VIEWPORT_TIMEOUT_MS,
          `${pagePath}[${vpName}]`,
        );
        if (result) pageResults.push(result);
      } catch (err) {
        // Only viewport-timeout errors reach here; everything else was already
        // turned into an 'error' row inside runViewportWork.
        if (cancelled) break;
        console.error(`[runner] ${pagePath} [${vpName}]: ${err.message} (abandoned)`);
        pageResults.push({
          path: pagePath,
          viewport: vpName,
          diffPct: 0,
          diffPixels: 0,
          status: 'error',
          errorMessage: err.message,
          paths: { current: null, baseline: null, diff: null },
        });
      } finally {
        semaphore.release();
      }
    }

    if (pageResults.length > 0) {
      results.push(...pageResults);
      if (onPageDone) {
        try {
          await onPageDone(pageResults);
        } catch (err) {
          console.error('[runner] onPageDone callback error (ignored):', err.message);
        }
      }
    }
  }

  function countByStatus(arr) {
    const counts = {};
    for (const r of arr) counts[r.status] = (counts[r.status] || 0) + 1;
    return counts;
  }

  try {
    let processedPages = 0;
    const totalPages = pages.length;

    for (let i = 0; i < totalPages && !cancelled; i += batchSize) {
      const batch = pages.slice(i, i + batchSize);
      const batchStart = Date.now();

      await Promise.all(batch.map(({ path: p }) => processSinglePage(p)));

      processedPages += batch.length;
      const pct = ((processedPages / totalPages) * 100).toFixed(1);
      const batchSecs = ((Date.now() - batchStart) / 1000).toFixed(1);
      const counts: Record<string, number> = countByStatus(results);
      console.log(
        `[runner] ${processedPages}/${totalPages} (${pct}%) in ${batchSecs}s — `
        + `auto_ok:${counts.auto_ok || 0} pending:${counts.pending || 0} `
        + `new:${counts.new || 0} error:${counts.error || 0}`,
      );

      if (
        browserResetEvery > 0 &&
        !cancelled &&
        processedPages % browserResetEvery === 0 &&
        processedPages < totalPages
      ) {
        console.log(`[runner] Restarting browser after ${processedPages} pages to free memory`);
        try { await browser.close(); } catch {}
        browser = await chromium.launch({ headless: true });
      }
    }
  } finally {
    watcherStop = true;
    try { await watcher; } catch { /* ignore */ }
    try { await browser.close(); } catch { /* already closed by watcher */ }
  }

  const finalCounts = countByStatus(results);
  console.log(`[runner] Done: ${results.length} results from ${pages.length} pages — ${JSON.stringify(finalCounts)}`);

  return { pages: results };
}
