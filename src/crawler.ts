/**
 * crawler.js
 * Discovers pages on a target site via its sitemap.
 * Each call is parameterised by `{ baseUrl, sitemapUrl }` — there are no
 * site-specific constants in this file.
 */

import { assertPublicUrl } from './lib/ssrf-guard.js';

const USER_AGENT = 'VisualQA/1.0';

async function fetchText(url, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': USER_AGENT },
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function extractLocsFromSitemap(xml) {
  const locs = [];
  const locRe = /<loc>(.*?)<\/loc>/gs;
  let m;
  while ((m = locRe.exec(xml)) !== null) {
    locs.push(m[1].trim());
  }
  return locs;
}

async function resolveSitemap(url, visited = new Set()) {
  if (visited.has(url)) return [];
  visited.add(url);

  const xml = await fetchText(url);
  if (!xml) return [];

  const locs = extractLocsFromSitemap(xml);
  const results = [];

  for (const loc of locs) {
    if (loc.endsWith('.xml')) {
      const child = await resolveSitemap(loc, visited);
      results.push(...child);
    } else {
      results.push(loc);
    }
  }
  return results;
}

/**
 * Try common sitemap locations + robots.txt `Sitemap:` directives.
 * Returns the first URL that yielded any locs, plus the absolute URLs.
 */
async function autoDiscoverSitemap(baseUrl) {
  const base = baseUrl.replace(/\/$/, '');
  const candidates = [`${base}/sitemap.xml`, `${base}/sitemap_index.xml`];

  // robots.txt may declare additional sitemap URLs (Google tolerates any path).
  const robots = await fetchText(`${base}/robots.txt`, 8000);
  if (robots) {
    for (const line of robots.split(/\r?\n/)) {
      const m = line.match(/^\s*Sitemap\s*:\s*(\S+)/i);
      if (m && !candidates.includes(m[1])) candidates.push(m[1]);
    }
  }

  for (const url of candidates) {
    const urls = await resolveSitemap(url);
    if (urls.length > 0) {
      return { sitemapUrl: url, urls };
    }
  }
  return { sitemapUrl: null, urls: [] };
}

function toRelativePaths(urls, baseHost) {
  const paths = new Set();
  const target = baseHost.toLowerCase();
  for (const url of urls) {
    try {
      const u = new URL(url);
      // eTLD+1 match: same hostname or a subdomain of it. Sitemaps from
      // some CMSs list both `example.com` and `www.example.com` URLs;
      // both should count as "this site".
      const host = u.hostname.toLowerCase();
      if (host === target || host.endsWith(`.${target}`) || target.endsWith(`.${host}`)) {
        paths.add(u.pathname.replace(/\/$/, '') || '/');
      }
    } catch {
      // skip malformed
    }
  }
  return [...paths];
}

/**
 * Build a list of filter-worthy URL segments from the discovered paths.
 * Returns [{ segment, count }] sorted by count desc.
 *
 * A segment qualifies when it (a) appears in at least `minHits` distinct
 * URLs, AND (b) is a branching node (≥2 distinct children). The
 * branching check filters out leaf slugs like person names or one-off
 * pages: a person only has a single URL under their name, so they never
 * branch. Purely numeric segments (years, IDs) are always dropped.
 */
export function extractCategories(paths, { minHits = 2 } = {}) {
  const counts = new Map();
  const children = new Map();
  const NUMERIC_ONLY = /^\d+$/;

  for (const p of paths) {
    const segments = p.split('/').filter(Boolean);
    const seen = new Set();
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      if (NUMERIC_ONLY.test(seg)) continue;

      if (!seen.has(seg)) {
        seen.add(seg);
        counts.set(seg, (counts.get(seg) || 0) + 1);
      }

      const next = segments[i + 1];
      if (next && !NUMERIC_ONLY.test(next)) {
        if (!children.has(seg)) children.set(seg, new Set());
        children.get(seg).add(next);
      }
    }
  }

  return [...counts.entries()]
    .filter(([seg, c]) => c >= minHits && (children.get(seg)?.size ?? 0) >= 2)
    .map(([segment, count]) => ({ segment, count }))
    .sort((a, b) => b.count - a.count || a.segment.localeCompare(b.segment));
}

/**
 * Substring filter — reviewers naturally type things like "master"
 * expecting both `/masters` and every `/path/master/<slug>` to be
 * included. Exact-segment matching surprised users by being too narrow.
 */
export function filterPathsBySegment(paths, term) {
  const needle = String(term).toLowerCase();
  return paths.filter((p) => p.toLowerCase().includes(needle));
}

/**
 * Discover pages for a project.
 *
 * @param {Object} opts
 * @param {string}        opts.baseUrl     - e.g. "https://example.com"
 * @param {string|null}   opts.sitemapUrl  - explicit sitemap URL; if null, auto-discover
 * @param {string[]}      opts.staticPaths - always-included relative paths
 * @returns {Promise<{ staticPaths: string[], allPaths: string[], sitemapUrl: string|null }>}
 */
export async function discoverPages({ baseUrl, sitemapUrl = null, staticPaths = [] }) {
  if (!baseUrl) throw new Error('discoverPages: baseUrl is required');

  await assertPublicUrl(baseUrl);
  if (sitemapUrl) await assertPublicUrl(sitemapUrl);

  const baseHost = new URL(baseUrl).hostname;
  console.log(`[crawler] Discovering pages for ${baseHost}...`);

  let urls = [];
  let resolvedSitemap = sitemapUrl;

  if (sitemapUrl) {
    urls = await resolveSitemap(sitemapUrl);
    if (urls.length === 0) {
      console.warn(`[crawler] sitemap ${sitemapUrl} returned 0 URLs — falling back to auto-discovery`);
      const auto = await autoDiscoverSitemap(baseUrl);
      urls = auto.urls;
      resolvedSitemap = auto.sitemapUrl;
    }
  } else {
    const auto = await autoDiscoverSitemap(baseUrl);
    urls = auto.urls;
    resolvedSitemap = auto.sitemapUrl;
  }

  const sitemapPaths = toRelativePaths(urls, baseHost);
  const staticSet = [...new Set(staticPaths)];
  const allPaths = [...new Set([...staticSet, ...sitemapPaths])].sort();

  console.log(`   📄 ${staticSet.length} static / 📋 ${sitemapPaths.length} sitemap → 🌐 ${allPaths.length} unique`);

  return { staticPaths: staticSet, allPaths, sitemapUrl: resolvedSitemap };
}
