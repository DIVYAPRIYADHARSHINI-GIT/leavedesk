// Capture screenshots of every page for each role, in light and dark mode, at desktop and mobile
// widths, against the production build. Output: docs/screenshots/*.png
//
//   npm run build && npm run screenshots
//   node scripts/screenshots.mjs --quick     (desktop light only)

import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import puppeteer from 'puppeteer-core';
import { ROOT, findChrome, pinClock, sleep, startServer } from './lib/harness.mjs';

const OUT = join(ROOT, 'docs', 'screenshots');
const quick = process.argv.includes('--quick');
const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7);

const SHOTS = [
  { role: null, path: '/login', name: 'login' },
  { role: 'employee', path: '/dashboard', name: 'employee-dashboard' },
  { role: 'employee', path: '/apply', name: 'apply-leave', setup: 'apply' },
  { role: 'employee', path: '/my-leaves', name: 'my-leaves' },
  { role: 'employee', path: '/my-leaves?open=LV-1101', name: 'leave-details' },
  { role: 'manager', path: '/dashboard', name: 'manager-dashboard' },
  { role: 'manager', path: '/approvals', name: 'approvals' },
  { role: 'manager', path: '/calendar', name: 'team-calendar' },
  { role: 'manager', path: '/calendar?view=week', name: 'team-calendar-week' },
  { role: 'hr', path: '/dashboard', name: 'hr-dashboard' },
  { role: 'hr', path: '/holidays', name: 'holidays' },
  { role: 'hr', path: '/employees', name: 'employees' },
  { role: 'hr', path: '/reports', name: 'reports' },
  { role: 'hr', path: '/dashboard', name: 'notifications', setup: 'bell' },
];

const VIEWPORTS = quick ? [{ id: 'desktop', width: 1440, height: 900 }] : [
  { id: 'desktop', width: 1440, height: 900 },
  { id: 'mobile', width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
];
const THEMES = quick ? ['light'] : ['light', 'dark'];

async function main() {
  const chrome = findChrome();
  if (!chrome) throw new Error('Chrome not found. Set CHROME_PATH.');
  await mkdir(OUT, { recursive: true });
  const { server, base } = await startServer(4331);
  const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox', '--font-render-hinting=none'] });
  const errors = [];
  try {
    for (const viewport of VIEWPORTS) {
      for (const theme of THEMES) {
        for (const shot of SHOTS) {
          if (only && !shot.name.includes(only)) continue;
          const context = await browser.createBrowserContext();
          const page = await context.newPage();
          page.on('console', (msg) => {
            if (msg.type() === 'error') errors.push(`${shot.name}: ${msg.text()}`);
          });
          page.on('pageerror', (err) => errors.push(`${shot.name}: ${err.message}`));
          await pinClock(page);
          // Capture finished states: with motion allowed the donut was caught part-way through its
          // 550 ms sweep. Reduced motion turns chart and dialog animations off (the app supports it).
          await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
          await page.setViewport({ width: viewport.width, height: viewport.height, deviceScaleFactor: viewport.deviceScaleFactor ?? 1, isMobile: viewport.isMobile ?? false, hasTouch: viewport.hasTouch ?? false });
          await page.goto(`${base}/login`, { waitUntil: 'networkidle0' });
          await page.evaluate((t) => localStorage.setItem('leavedesk:theme', t), theme);
          if (shot.role) {
            await page.reload({ waitUntil: 'networkidle0' });
            await page.waitForSelector(`[data-testid="login-${shot.role}"]`);
            await page.click(`[data-testid="login-${shot.role}"]`);
            await page.waitForFunction(() => location.pathname === '/dashboard');
            await sleep(400);
            if (shot.path !== '/dashboard') {
              await page.goto(`${base}${shot.path}`, { waitUntil: 'networkidle0' });
            }
          } else {
            await page.reload({ waitUntil: 'networkidle0' });
            await page.waitForSelector('[data-testid="login-employee"]');
          }
          await page.waitForFunction(() => !document.querySelector('[data-testid="loading"]'), { timeout: 10000 }).catch(() => {});
          await sleep(700);
          if (shot.setup === 'apply') {
            await page.click('[data-testid="type-casual"]');
            await page.$eval('[data-testid="from-date"]', (el) => {
              const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
              setter.call(el, '2027-01-25');
              el.dispatchEvent(new Event('input', { bubbles: true }));
            });
            await page.$eval('[data-testid="to-date"]', (el) => {
              const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
              setter.call(el, '2027-01-29');
              el.dispatchEvent(new Event('input', { bubbles: true }));
            });
            await page.type('[data-testid="reason"]', 'Family function in Chennai');
            await sleep(400);
          }
          if (shot.setup === 'bell') {
            await page.click('[data-testid="notification-bell"]');
            await sleep(600);
          }
          const file = join(OUT, `${shot.name}-${viewport.id}-${theme}.png`);
          await page.screenshot({ path: file, fullPage: viewport.id === 'desktop' && !shot.setup });
          console.log(`  saved ${file.replace(ROOT, '')}`);
          await context.close();
        }
      }
    }
  } finally {
    await browser.close();
    server.close();
  }
  if (errors.length) {
    console.log('\nConsole errors:');
    for (const e of errors) console.log(`  ${e}`);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
