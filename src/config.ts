export const VIEWPORTS = {
  desktop: { width: 1440, height: 900 },
  tablet:  { width: 768,  height: 1024 },
  mobile:  { width: 375,  height: 812 },
};

// Selectors to wait for before screenshotting (ensures fonts/images loaded)
export const WAIT_FOR_SELECTOR = 'body';

// How long to wait after the initial navigation settles (ms).
// Gives fonts, above-the-fold images, and JS hydration time to finish.
export const SETTLE_DELAY = 5000;

// Final wait right before page.screenshot(). Runs *after* navigation,
// scroll, overlay-dismissal and stabilization — so this is the slack
// for any last paints (sticky headers, lazy SVG icons, hero images
// finishing decode). Kept as an env knob because longer runs can
// trade extra wait per page for fewer flaky diffs.
export const PRE_SCREENSHOT_DELAY = parseInt(process.env.PRE_SCREENSHOT_DELAY_MS || '4000', 10);

// Selectors for dynamic elements to hide before screenshotting.
// These are made invisible (visibility:hidden) to avoid false-positive diffs
// while preserving their space in the layout.
export const DYNAMIC_SELECTORS = [
  'video',
  'canvas',
  'iframe[src*="youtube"]',
  'iframe[src*="vimeo"]',
  'iframe[src*="player"]',
  '[data-visual-qa-ignore]',
];

// Third-party hosts that don't affect visual rendering but keep the network
// busy with long-polling / beacons, preventing `networkidle` from ever firing.
// Blocking them via page.route() lets networkidle fire within 2-3s instead
// of timing out at 15s.
export const BLOCKED_HOSTS = [
  // Cookie/consent widgets
  'cookiechimp.com',
  'cookielaw.org',
  'onetrust.com',
  'cookiebot.com',
  // Analytics
  'google-analytics.com',
  'googletagmanager.com',
  'googleadservices.com',
  'doubleclick.net',
  'hotjar.com',
  'clarity.ms',
  // Social pixels
  'facebook.com/tr',
  'facebook.net',
  'connect.facebook.net',
  'linkedin.com/li',
  'licdn.com/li',
  'snap.licdn.com',
  't.co',
  // Chat / support widgets
  'intercom.io',
  'intercomcdn.com',
  'crisp.chat',
  // Ads
  'ads.linkedin.com',
  'adservice.google.com',
];

// Max concurrent browser pages. Tune via RUNNER_CONCURRENCY env
// (each parallel page is a Chromium tab — budget ~300-400MB per slot).
export const DEFAULT_CONCURRENCY = parseInt(process.env.RUNNER_CONCURRENCY || '4', 10);

// How many pages to process per batch before logging progress and
// persisting partial results. Smaller = more frequent feedback + safer
// resume on crash. Larger = slightly less overhead.
export const RUNNER_BATCH_SIZE = parseInt(process.env.RUNNER_BATCH_SIZE || '25', 10);

// Restart the browser every N processed pages to bound the memory leak
// Chromium accumulates on long runs. Set to 0 to disable.
export const BROWSER_RESET_EVERY = parseInt(process.env.BROWSER_RESET_EVERY || '500', 10);

// Hard wall-clock timeout per (page, viewport) pair. Safety net over
// Playwright's internal goto/screenshot timeouts — catches the zombie
// tab case where page.close() hangs after a screenshot timeout and the
// batch Promise.all can never resolve. Must be comfortably larger than
// the sum of the three goto fallbacks (20+30+30s) plus scroll/screenshot
// time (~30s), otherwise slow pages get aborted before the cascade ends.
export const VIEWPORT_TIMEOUT_MS = parseInt(process.env.VIEWPORT_TIMEOUT_MS || '180000', 10);

// pixelmatch per-pixel colour threshold (0 = strict, 1 = permissive).
// 0.1 ignores subtle colour shifts such as a brand green moving from
// #1f6f5c to #2b8a73; lower it (e.g. PIXEL_THRESHOLD=0.05) to catch those.
const envPixelThreshold = parseFloat(process.env.PIXEL_THRESHOLD ?? '');
export const DIFF_THRESHOLD = Number.isFinite(envPixelThreshold) && envPixelThreshold >= 0 && envPixelThreshold <= 1
  ? envPixelThreshold
  : 0.1;

// Diff % above which a page is flagged as regressed.
// 0.01% = ~2000px on 1440px wide page — catches subtle icon/font/spacing changes.
// Override with REGRESSION_THRESHOLD_PCT; invalid values fall back to the default.
const envThreshold = parseFloat(process.env.REGRESSION_THRESHOLD_PCT ?? '');
export const REGRESSION_THRESHOLD_PCT = Number.isFinite(envThreshold) && envThreshold >= 0 ? envThreshold : 0.01;
