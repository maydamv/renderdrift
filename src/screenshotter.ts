/**
 * screenshotter.js
 * Takes full-page screenshots of a URL at a given viewport.
 * Also captures console errors and failing network requests.
 */

import fs from 'fs';
import path from 'path';
import { SETTLE_DELAY, PRE_SCREENSHOT_DELAY, DYNAMIC_SELECTORS, BLOCKED_HOSTS } from './config.js';

// Slow sites can take >20s to fire `load` even with trackers blocked
// (large hero images, slow CDN response). These three timeouts cascade:
// networkidle first (tightest but gives a fully-settled page), then load,
// then domcontentloaded as a last-resort so we can still snap a
// screenshot of the parsed DOM instead of marking the page errored.
const GOTO_NETWORKIDLE_TIMEOUT = parseInt(process.env.GOTO_NETWORKIDLE_TIMEOUT_MS || '20000', 10);
const GOTO_LOAD_TIMEOUT = parseInt(process.env.GOTO_LOAD_TIMEOUT_MS || '30000', 10);
const GOTO_DOMCONTENT_TIMEOUT = parseInt(process.env.GOTO_DOMCONTENT_TIMEOUT_MS || '30000', 10);

/**
 * Register a Playwright route handler that aborts requests to tracking/
 * widget domains. These don't affect how the page looks but prevent
 * `networkidle` from firing (cookiechimp, GA, FB pixel, etc.).
 */
async function blockThirdPartyHosts(page) {
  if (!BLOCKED_HOSTS || BLOCKED_HOSTS.length === 0) return;
  await page.route('**/*', (route) => {
    const url = route.request().url();
    if (BLOCKED_HOSTS.some((host) => url.includes(host))) {
      return route.abort();
    }
    return route.continue();
  });
}

/**
 * Sanitize a path string to a safe filename segment.
 * '/' → 'home', '/barcelona/master/data-science' → 'barcelona__master__data-science'
 */
export function pathToFilename(pagePath) {
  if (pagePath === '/') return 'home';
  return pagePath.replace(/^\//, '').replace(/\//g, '__');
}

/**
 * Capture a screenshot of url into outPath.
 * Returns { consoleErrors, networkErrors, durationMs }
 */
export async function captureScreenshot({ page, url, outPath, viewport }) {
  const consoleErrors = [];
  const networkErrors = [];

  // Collect console errors
  page.on('console', msg => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });

  // Collect failed network requests
  page.on('requestfailed', req => {
    networkErrors.push(`${req.failure()?.errorText} — ${req.url()}`);
  });

  await page.setViewportSize(viewport);
  await blockThirdPartyHosts(page);

  const start = Date.now();

  // Cascading waitUntil strategy: start strict, relax on each failure.
  // The final domcontentloaded fallback lets us still grab a screenshot of
  // the parsed DOM when a slow image/font stalls `load`.
  try {
    await page.goto(url, { waitUntil: 'networkidle', timeout: GOTO_NETWORKIDLE_TIMEOUT });
  } catch (err) {
    try {
      await page.goto(url, { waitUntil: 'load', timeout: GOTO_LOAD_TIMEOUT });
    } catch (err2) {
      try {
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: GOTO_DOMCONTENT_TIMEOUT });
      } catch (err3) {
        return {
          error: err3.message,
          consoleErrors,
          networkErrors,
          durationMs: Date.now() - start,
        };
      }
    }
  }

  // Initial settle: fonts, above-the-fold images, JS hydration
  await page.waitForTimeout(SETTLE_DELAY);

  // Dismiss cookie banners / overlays that differ between envs
  await dismissOverlays(page);

  // Scroll the full page to trigger IntersectionObserver / lazy-loaded content,
  // then return to top before screenshotting.
  await scrollPageFully(page, viewport);

  // Hide dynamic elements (videos, canvas, iframes) to avoid false-positive diffs
  await stabilizePage(page);

  // Ensure output dir exists
  fs.mkdirSync(path.dirname(outPath), { recursive: true });

  // Final safety wait just before snapping. By now everything has
  // navigated, settled, scrolled, and stabilized — this extra slack
  // covers any last paints (sticky headers re-rendering, svg icons
  // finishing decode, hero images cached late) so the screenshot is
  // as stable as possible. Tunable via PRE_SCREENSHOT_DELAY_MS env var.
  await page.waitForTimeout(PRE_SCREENSHOT_DELAY);

  await page.screenshot({
    path: outPath,
    fullPage: true,
    animations: 'disabled', // freeze CSS animations for stable diffs
    timeout: 45000, // 45s — long enough for tall pages, short enough that
                    // a few stuck pages don't turn a full run into 60+ hours.
  });

  return {
    consoleErrors,
    networkErrors,
    durationMs: Date.now() - start,
  };
}

/**
 * Scroll the full page in viewport-height increments so that every
 * IntersectionObserver target, lazy-loaded image, and scroll-triggered
 * animation section gets a chance to fire before we take the screenshot.
 *
 * Algorithm:
 *   1. Scroll down one viewport at a time, pausing briefly at each step.
 *   2. Re-check scrollHeight after each step — lazy sections can increase
 *      the total page height as they load in.
 *   3. After reaching the bottom, wait for networkidle (new image requests).
 *   4. Scroll back to the top so the screenshot starts from y=0.
 */
async function scrollPageFully(page, viewport) {
  const viewportHeight = viewport.height;
  // ms to pause at each scroll position — enough for IO callbacks + 1 rAF
  const STEP_PAUSE = 120;

  await page.evaluate(`(async () => {
    const stepPause = ${JSON.stringify(STEP_PAUSE)};
    const vpHeight = ${JSON.stringify(viewportHeight)};
    await new Promise(resolve => {
      let scrollY = 0;

      function step() {
        const totalHeight = Math.max(
          document.body.scrollHeight,
          document.documentElement.scrollHeight
        );

        if (scrollY >= totalHeight) {
          resolve(undefined);
          return;
        }

        scrollY += vpHeight;
        window.scrollTo({ top: scrollY, behavior: 'instant' });

        setTimeout(step, stepPause);
      }

      step();
    });
  })()`);

  // Wait for any image/fetch requests kicked off by lazy loaders to settle.
  // Cap at 15s — some pages have persistent polling that never goes idle.
  try {
    await page.waitForLoadState('networkidle', { timeout: 15000 });
  } catch { /* timeout is fine — content already visible */ }

  // Extra wait for images to fully decode and render after network is idle
  await page.waitForTimeout(4000);

  // Scroll back to top so the fullPage screenshot starts from y = 0.
  await page.evaluate(`window.scrollTo({ top: 0, behavior: 'instant' })`);

  // Brief pause for any scroll-back animations (sticky headers, etc.)
  await page.waitForTimeout(500);
}

/**
 * Best-effort: click away cookie banners, close modals, etc.
 * These appear on prod but may not on pre-prod, causing false diffs.
 */
async function dismissOverlays(page) {
  const dismissSelectors = [
    // Common cookie banner patterns
    '[id*="cookie"] button[class*="accept"]',
    '[class*="cookie"] button[class*="accept"]',
    'button[id*="accept"]',
    '[aria-label*="accept cookies" i]',
    // Generic close buttons for modals
    'button[aria-label="Close"]',
    'button[aria-label="close"]',
    '.modal__close',
    '[data-dismiss="modal"]',
  ];

  for (const sel of dismissSelectors) {
    try {
      const btn = page.locator(sel).first();
      if (await btn.isVisible({ timeout: 500 })) {
        await btn.click({ timeout: 500 });
        await page.waitForTimeout(300);
      }
    } catch { /* not found, continue */ }
  }
}

/**
 * Stabilize dynamic elements for consistent screenshots.
 * Uses CSS visibility:hidden (keeps layout intact) instead of removing
 * elements, which would cause content below to shift.
 * CSS animations are already frozen by Playwright's animations: 'disabled'.
 */
async function stabilizePage(page) {
  await page.evaluate(`(() => {
    const selectors = ${JSON.stringify(DYNAMIC_SELECTORS)};
    // Stop all video elements
    document.querySelectorAll('video').forEach(v => {
      v.pause();
      v.currentTime = 0;
    });

    // Hide dynamic elements with CSS (preserves layout)
    const selectorStr = selectors.join(', ');
    const style = document.createElement('style');
    style.textContent = selectorStr + ' { visibility: hidden !important; }';
    document.head.appendChild(style);
  })()`);
}

/**
 * Capture screenshots for both prod and preprod, for all viewports requested.
 * Returns array of { viewport, prodPath, preprodPath, consoleErrors, networkErrors }
 */
export async function captureBothEnvs({
  browser,
  pagePath,
  prodBase,
  preprodBase,
  outDir,
  viewports,
  semaphore,
}) {
  const filename = pathToFilename(pagePath);
  const results = [];

  for (const [vpName, vpSize] of Object.entries(viewports)) {
    const prodPath    = path.join(outDir, 'prod',    vpName, `${filename}.png`);
    const preprodPath = path.join(outDir, 'preprod', vpName, `${filename}.png`);

    // Use semaphore to limit concurrency
    await semaphore.acquire();

    let prodResult, preprodResult;
    const page1 = await browser.newPage();
    await page1.addInitScript({ content: 'globalThis.__name = function(fn) { return fn; };' });
    try {
      prodResult = await captureScreenshot({
        page: page1,
        url: prodBase + pagePath,
        outPath: prodPath,
        viewport: vpSize,
      });
    } finally {
      await page1.close();
    }

    const page2 = await browser.newPage();
    await page2.addInitScript({ content: 'globalThis.__name = function(fn) { return fn; };' });
    try {
      preprodResult = await captureScreenshot({
        page: page2,
        url: preprodBase + pagePath,
        outPath: preprodPath,
        viewport: vpSize,
      });
    } finally {
      await page2.close();
      semaphore.release();
    }

    results.push({
      viewport: vpName,
      vpSize,
      prodPath,
      preprodPath,
      prodErrors: prodResult,
      preprodErrors: preprodResult,
    });
  }

  return results;
}

/**
 * Simple semaphore for concurrency control.
 */
export class Semaphore {
  max: number;
  count: number;
  queue: Array<() => void>;

  constructor(max: number) {
    this.max = max;
    this.count = 0;
    this.queue = [];
  }

  acquire() {
    if (this.count < this.max) {
      this.count++;
      return Promise.resolve();
    }
    return new Promise<void>(resolve => this.queue.push(resolve));
  }

  release() {
    this.count--;
    if (this.queue.length > 0) {
      this.count++;
      const next = this.queue.shift();
      next();
    }
  }
}
