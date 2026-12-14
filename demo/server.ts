/**
 * demo/server.ts
 * Tiny static site used to try Renderdrift locally without touching a real
 * website. Every page is rendered from the same HTML; the active "release"
 * (v1 = the approved look, v2 = a deploy with visual regressions) is read
 * from demo/.release on every request, so switching releases needs no
 * restart:
 *
 *   npm run demo:site       # serve on http://localhost:4600
 *   npm run demo:release v2 # ship the broken release
 *   npm run demo:release v1 # roll back
 */

import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITE_DIR = path.join(__dirname, 'site');
const RELEASE_FILE = path.join(__dirname, '.release');
const PORT = parseInt(process.env.DEMO_PORT || '4600', 10);

const PAGES: Record<string, string> = {
  '/': 'index.html',
  '/pricing': 'pricing.html',
  '/about': 'about.html',
};

function readRelease(): 'v1' | 'v2' {
  try {
    return fs.readFileSync(RELEASE_FILE, 'utf8').trim() === 'v2' ? 'v2' : 'v1';
  } catch {
    return 'v1';
  }
}

function sitemap(origin: string) {
  const urls = Object.keys(PAGES)
    .map((p) => `  <url><loc>${origin}${p === '/' ? '/' : p}</loc></url>`)
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || `localhost:${PORT}`}`);
  const pathname = url.pathname.replace(/\/$/, '') || '/';

  if (pathname === '/sitemap.xml') {
    res.writeHead(200, { 'content-type': 'application/xml' });
    res.end(sitemap(url.origin));
    return;
  }

  if (pathname === '/styles.css') {
    res.writeHead(200, { 'content-type': 'text/css', 'cache-control': 'no-store' });
    res.end(fs.readFileSync(path.join(SITE_DIR, 'styles.css')));
    return;
  }

  const file = PAGES[pathname];
  if (!file) {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('Not found');
    return;
  }

  const release = readRelease();
  const html = fs
    .readFileSync(path.join(SITE_DIR, file), 'utf8')
    .replace('data-release="v1"', `data-release="${release}"`);
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(html);
});

server.listen(PORT, () => {
  console.log(`[demo] Fernwood demo site on http://localhost:${PORT} (release ${readRelease()})`);
});
