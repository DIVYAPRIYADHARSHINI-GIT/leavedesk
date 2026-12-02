// Accessibility audit: axe-core (WCAG 2.1 A/AA rules, including colour contrast) on every page for
// each role, in light and dark mode, at desktop and mobile widths, plus the main dialogs open.
// Fails on any serious or critical violation.
//
//   npm run build && npm run test:a11y

import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import puppeteer from 'puppeteer-core';
import { createReporter, findChrome, pinClock, sleep, startServer } from './lib/harness.mjs';

const require = createRequire(import.meta.url);
const AXE_SOURCE = await readFile(require.resolve('axe-core/axe.min.js'), 'utf8');

const PAGES = [
  { role: null, path: '/login', name: 'Login' },
  { role: 'employee', path: '/dashboard', name: 'Employee dashboard' },
  { role: 'employee', path: '/apply', name: 'Apply leave' },
  { role: 'employee', path: '/apply', name: 'Apply leave (errors shown)', action: 'submit-empty' },
  { role: 'employee', path: '/my-leaves', name: 'My leaves' },
  { role: 'employee', path: '/my-leaves', name: 'Cancel confirm dialog', action: 'cancel-confirm' },
  { role: 'employee', path: '/my-leaves?open=LV-1101', name: 'Leave details drawer', waitFor: '[data-testid="leave-details"][open]' },
  { role: 'employee', path: '/holidays', name: 'Holidays (employee)' },
  { role: 'employee', path: '/dashboard', name: 'Profile menu open', action: 'profile-menu' },
  { role: 'manager', path: '/dashboard', name: 'Manager dashboard' },
  { role: 'manager', path: '/dashboard', name: 'Role menu open', action: 'role-menu' },
  { role: 'manager', path: '/approvals', name: 'Approvals' },
  { role: 'manager', path: '/approvals', name: 'Reject dialog', action: 'reject-dialog' },
  { role: 'manager', path: '/calendar', name: 'Team calendar (month)' },
  { role: 'manager', path: '/calendar', name: 'Calendar hover card', action: 'hover-card' },
  { role: 'manager', path: '/calendar?date=2026-12-09', name: 'Day details drawer', action: 'day-details' },
  { role: 'manager', path: '/calendar?view=week', name: 'Team calendar (week)' },
  { role: 'hr', path: '/dashboard', name: 'HR dashboard' },
  { role: 'hr', path: '/dashboard', name: 'Notifications open', action: 'bell' },
  { role: 'hr', path: '/holidays', name: 'Holidays (HR)' },
  { role: 'hr', path: '/holidays', name: 'Holiday editor', action: 'holiday-editor' },
  { role: 'hr', path: '/employees', name: 'Employees & balances' },
  { role: 'hr', path: '/employees', name: 'Balance editor', action: 'balance-editor' },
  { role: 'hr', path: '/reports', name: 'Reports' },
];

const VIEWPORTS = [
  { id: 'desktop', width: 1440, height: 900 },
  { id: 'mobile', width: 390, height: 844, isMobile: true, hasTouch: true },
];
const THEMES = ['light', 'dark'];

// `--only=<text>` audits just the pages whose name contains <text>, e.g. --only=week.
const ONLY = process.argv.find((arg) => arg.startsWith('--only='))?.slice('--only='.length).toLowerCase();
const TARGETS = ONLY ? PAGES.filter((p) => p.name.toLowerCase().includes(ONLY)) : PAGES;

/**
 * Click the first match that is actually rendered. Pages render both a phone card list and a desktop
 * table, and the hidden one comes first in the DOM, so a plain `page.click(selector)` can pick an
 * element with no box ("Node is either not clickable or not an Element").
 */
async function clickVisible(page, selector) {
  const handle = await page.waitForFunction(
    (sel) => [...document.querySelectorAll(sel)].find((el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'),
    { timeout: 8000 },
    selector,
  );
  const element = handle.asElement();
  if (!element) throw new Error(`No visible element for ${selector}`);
  // Centre it first, as a person would scroll: an element at the bottom edge of a phone viewport is
  // "in view" for Puppeteer but sits under the fixed bottom nav, which then receives the click.
  await element.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await element.click();
}

/** Wait for a native dialog to be open and done with its open transition. */
async function waitDialog(page, testId) {
  await page.waitForFunction(
    (id) => {
      const el = document.querySelector(`dialog[open][data-testid="${id}"]`);
      return el && el.getAnimations({ subtree: false }).every((a) => a.playState !== 'running') && getComputedStyle(el).opacity === '1';
    },
    { timeout: 8000 },
    testId,
  );
}

async function runAction(page, action) {
  if (action === 'submit-empty') {
    await clickVisible(page, '[data-testid="submit-leave"]');
  } else if (action === 'cancel-confirm') {
    // Any pending request of Priya's can be cancelled; the dialog is what is audited. Phone cards have no
    // Cancel button (it lives in the details drawer), so open LV-1112 (pending) and cancel from there.
    const inline = await page.$$eval('[data-testid^="cancel-LV-"]', (els) => els.some((el) => el.getClientRects().length > 0));
    if (inline) {
      await clickVisible(page, '[data-testid^="cancel-LV-"]');
    } else {
      await page.goto(page.url().replace(/\/my-leaves.*$/, '/my-leaves?open=LV-1112'), { waitUntil: 'networkidle0' });
      await waitDialog(page, 'leave-details');
      await clickVisible(page, '[data-testid="drawer-cancel"]');
    }
    await waitDialog(page, 'confirm-dialog');
  } else if (action === 'profile-menu') {
    await clickVisible(page, '[data-testid="profile-menu"]');
    await page.waitForSelector('[role="menu"]');
  } else if (action === 'role-menu') {
    await clickVisible(page, '[data-testid="role-switcher"]');
    await page.waitForSelector('[data-testid="role-option-hr"]');
  } else if (action === 'hover-card') {
    // Hover cards need a mouse; on touch the chip opens the details drawer instead.
    const chip = await page.$('[data-testid="calendar-chip"]');
    if (chip && (await chip.boundingBox())) {
      await chip.hover();
      await page.waitForSelector('[data-testid="hover-card"]', { timeout: 3000 }).catch(() => {});
    }
  } else if (action === 'day-details') {
    await page.focus('[data-testid="calendar-grid"] [role="gridcell"][tabindex="0"]');
    await page.keyboard.press('Enter');
    await waitDialog(page, 'day-details');
  } else if (action === 'reject-dialog') {
    await clickVisible(page, '[data-testid="reject-button"]');
    await waitDialog(page, 'decision-modal');
    await clickVisible(page, '[data-testid="confirm-decision"]');
  } else if (action === 'bell') {
    await clickVisible(page, '[data-testid="notification-bell"]');
    await page.waitForSelector('[data-testid="notification-item"]');
  } else if (action === 'holiday-editor') {
    await clickVisible(page, '[data-testid="add-holiday"]');
    await waitDialog(page, 'holiday-editor');
    await clickVisible(page, '[data-testid="save-holiday"]');
  } else if (action === 'balance-editor') {
    // Desktop: the table row. Phone: the card button (the table is display:none below md).
    await clickVisible(page, '[data-testid="employees-table"] tbody tr td, [data-testid="employees-table"] ul li button');
    await waitDialog(page, 'balance-editor');
  }
  await sleep(600);
}

async function main() {
  const chrome = findChrome();
  if (!chrome) {
    console.error('Chrome not found. Set CHROME_PATH.');
    process.exit(1);
  }
  const r = createReporter();
  const { server, base } = await startServer(4333);
  const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox'] });
  const summary = { pages: 0, minor: 0, moderate: 0 };

  try {
    for (const viewport of VIEWPORTS) {
      for (const theme of THEMES) {
        r.section(`${viewport.id} · ${theme}`);
        for (const target of TARGETS) {
          const context = await browser.createBrowserContext();
          const page = await context.newPage();
          await pinClock(page);
          await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
          await page.setViewport({ width: viewport.width, height: viewport.height, isMobile: viewport.isMobile ?? false, hasTouch: viewport.hasTouch ?? false });
          await page.goto(`${base}/login`, { waitUntil: 'networkidle0' });
          await page.evaluate((t) => localStorage.setItem('leavedesk:theme', t), theme);
          await page.reload({ waitUntil: 'networkidle0' });
          await page.waitForSelector('[data-testid="login-employee"]');
          if (target.role) {
            await page.click(`[data-testid="login-${target.role}"]`);
            await page.waitForFunction(() => location.pathname === '/dashboard');
            if (target.path !== '/dashboard') await page.goto(`${base}${target.path}`, { waitUntil: 'networkidle0' });
          }
          await page.waitForFunction(() => !document.querySelector('[data-testid="loading"]'), { timeout: 10000 }).catch(() => {});
          if (target.waitFor) await page.waitForSelector(target.waitFor, { timeout: 5000 });
          await sleep(700);
          if (target.action) await runAction(page, target.action);

          await page.addScriptTag({ content: AXE_SOURCE });
          const result = await page.evaluate(async () => {
            // eslint-disable-next-line no-undef
            const res = await axe.run(document, {
              runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'] },
              rules: { 'region': { enabled: false } },
            });
            return res.violations.map((v) => ({
              id: v.id,
              impact: v.impact,
              help: v.help,
              nodes: v.nodes.slice(0, 3).map((n) => ({ target: n.target.join(' '), summary: n.failureSummary?.split('\n').slice(0, 3).join(' ') })),
              count: v.nodes.length,
            }));
          });
          summary.pages += 1;
          const blocking = result.filter((v) => v.impact === 'serious' || v.impact === 'critical');
          for (const v of result) {
            if (v.impact === 'minor') summary.minor += v.count;
            if (v.impact === 'moderate') summary.moderate += v.count;
          }
          r.check(
            `${target.name}`,
            blocking.length === 0,
            blocking.map((v) => `${v.id} (${v.impact}, ${v.count}): ${v.nodes.map((n) => `${n.target} → ${n.summary}`).join(' | ')}`).join(' || '),
          );
          if (process.env.A11Y_VERBOSE) {
            for (const v of result.filter((x) => x.impact !== 'serious' && x.impact !== 'critical')) {
              console.log(`       note ${v.id} (${v.impact}, ${v.count}): ${v.nodes[0]?.target}`);
            }
          }
          await context.close();
        }
      }
    }

    // Keyboard-only smoke test: the skip link and a visible focus ring.
    r.section('Keyboard');
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    await pinClock(page);
    await page.setViewport({ width: 1280, height: 800 });
    await page.goto(`${base}/login`, { waitUntil: 'networkidle0' });
    await page.waitForSelector('[data-testid="login-employee"]');
    // Tab to the first role card and press Enter: sign-in works with the keyboard alone.
    let reached = false;
    for (let i = 0; i < 8 && !reached; i += 1) {
      await page.keyboard.press('Tab');
      reached = await page.evaluate(() => document.activeElement?.getAttribute('data-testid') === 'login-employee');
    }
    r.check('role cards reachable with Tab', reached);
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => location.pathname === '/dashboard', { timeout: 8000 });
    r.check('Enter on a role card signs in', true);
    await sleep(800);
    await page.keyboard.press('Tab');
    const skip = await page.evaluate(() => document.activeElement?.textContent);
    r.check('first Tab lands on "Skip to content"', skip === 'Skip to content', String(skip));
    const ring = await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle !== 'none' || getComputedStyle(document.activeElement).boxShadow !== 'none');
    r.check('focused element has a visible focus indicator', ring);
    await page.keyboard.press('Enter');
    const onMain = await page.evaluate(() => document.activeElement?.id === 'main' || location.hash === '#main');
    r.check('skip link moves to the main content', onMain);
    await context.close();

    // Focus Not Obscured (WCAG 2.4.11): on a phone, Tab through Approvals and make sure no focused control
    // ends up hidden under the fixed bottom nav or the sticky header.
    const phone = await browser.createBrowserContext();
    const phonePage = await phone.newPage();
    await pinClock(phonePage);
    await phonePage.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    await phonePage.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await phonePage.goto(`${base}/login`, { waitUntil: 'networkidle0' });
    await phonePage.waitForSelector('[data-testid="login-manager"]');
    await phonePage.click('[data-testid="login-manager"]');
    await phonePage.waitForFunction(() => location.pathname === '/dashboard');
    await phonePage.goto(`${base}/approvals`, { waitUntil: 'networkidle0' });
    await phonePage.waitForSelector('[data-testid="reject-button"]');
    await sleep(600);
    const hidden = [];
    for (let i = 0; i < 60; i += 1) {
      await phonePage.keyboard.press('Tab');
      const info = await phonePage.evaluate(() => {
        const el = document.activeElement;
        if (!el || el === document.body || el.closest('nav[aria-label="Main"], header') || el.textContent === 'Skip to content') return null;
        const box = el.getBoundingClientRect();
        // The sidebar nav shares the label but is display:none on phones; use the rendered bottom nav.
        const nav = [...document.querySelectorAll('nav[aria-label="Main"]')].map((n) => n.getBoundingClientRect()).find((b) => b.height > 0);
        const head = document.querySelector('header')?.getBoundingClientRect();
        const covered = (nav && box.bottom > nav.top + 1) || (head && box.top < head.bottom - 1);
        return covered ? el.getAttribute('aria-label') ?? el.textContent?.trim().slice(0, 40) : null;
      });
      if (info) hidden.push(info);
    }
    r.check('focused controls are never hidden under the bottom nav or header (phone)', hidden.length === 0, hidden.slice(0, 4).join(' | '));
    await phone.close();
  } finally {
    await browser.close();
    server.close();
  }

  console.log(`\n${summary.pages} page audits · ${summary.moderate} moderate and ${summary.minor} minor notes (non-blocking)`);
  console.log(`${r.passed} passed, ${r.failures.length} failed`);
  if (r.failures.length) {
    console.log('\nFailures:');
    for (const f of r.failures) console.log(`  - ${f}`);
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
