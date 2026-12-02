// Shared browser-test harness: serves `dist/` exactly as a static host does (with the SPA fallback
// that vercel.json configures), finds a local Chrome, and pins the browser clock so the seeded data
// and "today" are the same on every run.

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('../..', import.meta.url));
export const DIST = join(ROOT, 'dist');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
};

const CHROME_CANDIDATES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium-browser',
  '/usr/bin/chromium',
];

export function findChrome() {
  if (process.env.CHROME_PATH && existsSync(process.env.CHROME_PATH)) return process.env.CHROME_PATH;
  return CHROME_CANDIDATES.find((p) => existsSync(p)) ?? null;
}

export function startServer(port) {
  const base = `http://127.0.0.1:${port}`;
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, base);
    let filePath = join(DIST, normalize(decodeURIComponent(url.pathname)));
    try {
      const info = await stat(filePath);
      if (info.isDirectory()) filePath = join(filePath, 'index.html');
    } catch {
      filePath = join(DIST, 'index.html');
    }
    try {
      const body = await readFile(filePath);
      res.writeHead(200, { 'Content-Type': MIME[extname(filePath)] ?? 'application/octet-stream' });
      res.end(body);
    } catch {
      res.writeHead(404).end('not found');
    }
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({ server, base })));
}

/** Tue 1 Dec 2026, 15:58 IST: the date the demo data is described against. */
export const FIXED_NOW = '2026-12-01T15:58:00+05:30';

/**
 * Shift Date.now/new Date() in the page to the demo date while letting time run normally. The offset
 * is fixed once, here, so the clock keeps moving forward across navigations and reloads.
 */
export async function pinClock(page, iso = FIXED_NOW) {
  const offsetMs = Date.parse(iso) - Date.now();
  await page.evaluateOnNewDocument((offset) => {
    const RealDate = Date;
    class FakeDate extends RealDate {
      constructor(...args) {
        if (args.length === 0) super(RealDate.now() + offset);
        else super(...args);
      }
      static now() {
        return RealDate.now() + offset;
      }
    }
    FakeDate.parse = RealDate.parse;
    FakeDate.UTC = RealDate.UTC;
    globalThis.Date = FakeDate;
  }, offsetMs);
}

export function createReporter() {
  let passed = 0;
  const failures = [];
  return {
    check(name, condition, detail = '') {
      if (condition) {
        passed += 1;
        console.log(`  ok   ${name}`);
      } else {
        failures.push(`${name}${detail ? ` - ${detail}` : ''}`);
        console.log(`  FAIL ${name}${detail ? ` - ${detail}` : ''}`);
      }
    },
    section(title) {
      console.log(`\n${title}`);
    },
    get passed() {
      return passed;
    },
    failures,
  };
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
