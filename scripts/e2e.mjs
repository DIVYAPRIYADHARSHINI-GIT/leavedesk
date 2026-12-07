// End-to-end checks against the REAL production build, driven by headless Chrome with real clicks
// and key presses. The browser clock is pinned to Tue 1 Dec 2026, 15:58 IST, so the seeded data is
// identical on every run. Any console error or uncaught exception fails the run.
//
//   npm run build && npm run test:e2e
//   BASE_URL=https://… npm run test:e2e   (the same checks against a deployed browser-only build)
//
// Every check runs in a fresh browser profile, and the demo data lives in that profile's localStorage,
// so a run against a browser-only deployment changes nothing for real visitors. The live demo is not
// browser-only: its data is shared on a server, so this script refuses to run against it (see
// `npm run test:live` and `npm run test:shared` instead).

import puppeteer from 'puppeteer-core';
import { createReporter, findChrome, pinClock, sleep, startServer } from './lib/harness.mjs';

const r = createReporter();
const consoleErrors = [];

function watch(page, label) {
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(`[${label}] ${msg.text()}`);
  });
  page.on('pageerror', (error) => consoleErrors.push(`[${label}] ${error.message}`));
}

async function text(page, selector) {
  return page.$eval(selector, (el) => el.textContent?.replace(/\s+/g, ' ').trim() ?? '');
}

async function count(page, selector) {
  return page.$$eval(selector, (els) => els.length);
}

async function waitIdle(page) {
  await page.waitForFunction(() => !document.querySelector('[data-testid="loading"]'), { timeout: 10000 });
  await sleep(150);
}

/** Wait for a native dialog to open and finish its open transition (it slides/fades in). */
async function waitDialog(page, testId) {
  await page.waitForSelector(`[data-testid="${testId}"][open]`);
  await page.waitForFunction(
    (id) => {
      const el = document.querySelector(`[data-testid="${id}"]`);
      return el && el.getAnimations({ subtree: false }).every((a) => a.playState !== 'running') && getComputedStyle(el).opacity === '1';
    },
    { timeout: 3000 },
    testId,
  );
}

/**
 * Poll until `fn` (run in the page) returns true. The mock API answers after a random 180–420 ms, so
 * checks wait for the condition itself rather than a fixed delay. Returns false on timeout.
 */
async function until(page, fn, arg, timeout = 5000) {
  try {
    await page.waitForFunction(fn, { timeout, polling: 50 }, arg);
    return true;
  } catch {
    return false;
  }
}

/** Set a controlled <input type="date"> the way React expects. */
async function setDate(page, selector, value) {
  await page.$eval(
    selector,
    (el, v) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(el, v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    },
    value,
  );
}

async function clickText(page, selector, needle) {
  const handles = await page.$$(selector);
  for (const handle of handles) {
    // Skip matches that are not rendered (e.g. the sidebar copy of a control on a phone, which is display:none).
    const { value, rendered } = await handle.evaluate((el) => ({ value: el.textContent ?? '', rendered: el.getClientRects().length > 0 }));
    if (rendered && value.includes(needle)) {
      await handle.click();
      return true;
    }
  }
  return false;
}

/** The approval card whose heading (the employee's name) matches exactly. */
async function approvalCardFor(page, name) {
  for (const card of await page.$$('[data-testid="approval-card"]')) {
    const heading = await card.$eval('h3', (el) => el.textContent?.trim());
    if (heading === name) return card;
  }
  return null;
}

async function waitForToast(page, needle) {
  try {
    await page.waitForFunction(
      (n) => [...document.querySelectorAll('[data-testid="toast"]')].some((t) => t.textContent?.includes(n)),
      { timeout: 6000 },
      needle,
    );
    return true;
  } catch {
    return false;
  }
}

async function signIn(page, base, role) {
  await page.goto(`${base}/login`, { waitUntil: 'networkidle0' });
  await page.waitForSelector(`[data-testid="login-${role}"]`);
  await page.click(`[data-testid="login-${role}"]`);
  await page.waitForFunction(() => location.pathname === '/dashboard', { timeout: 8000 });
  await waitIdle(page);
}

async function newPage(browser, label, viewport = { width: 1440, height: 900 }) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  watch(page, label);
  await pinClock(page);
  await page.setViewport(viewport);
  return { context, page };
}

async function main() {
  const chrome = findChrome();
  if (!chrome) {
    console.error('Chrome not found. Set CHROME_PATH to a Chrome/Chromium binary.');
    process.exit(1);
  }
  // With BASE_URL set, test that site instead of serving the local dist/ folder.
  const remote = process.env.BASE_URL?.replace(/\/+$/, '');
  if (remote) {
    // A shared-demo deployment answers /api/health with JSON; a browser-only one serves the app page.
    const health = await fetch(`${remote}/api/health`).then((res) => res.text()).catch(() => '');
    if (health.trimStart().startsWith('{')) {
      console.error(`${remote} is the shared demo (it has an API). These checks would change the data every visitor sees and they`);
      console.error('expect a pinned date, so they only run against the browser-only build. Use `npm run test:live` there instead.');
      process.exit(1);
    }
  }
  const { server, base } = remote ? { server: null, base: remote } : await startServer(4329);
  if (remote) console.log(`Testing the deployed site at ${base}`);
  const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox'] });

  try {
    // ------------------------------------------------------------------------------------------
    r.section('Login and routing');
    const { context, page } = await newPage(browser, 'main');
    await page.goto(`${base}/approvals`, { waitUntil: 'networkidle0' });
    r.check('signed-out deep link redirects to /login', page.url().endsWith('/login'));
    await page.waitForSelector('[data-testid="login-employee"]');
    r.check('three demo roles offered', (await count(page, '[data-testid^="login-"]')) === 3);
    r.check('login page has an h1', (await text(page, 'h1')).includes('Welcome to LeaveDesk'));
    await page.click('[data-testid="login-manager"]');
    await page.waitForFunction(() => location.pathname === '/approvals', { timeout: 8000 });
    r.check('after sign-in the deep link is restored', page.url().endsWith('/approvals'));
    await waitIdle(page);

    // ------------------------------------------------------------------------------------------
    r.section('Manager: approvals');
    r.check('5 pending requests in the queue', (await count(page, '[data-testid="approval-card"]')) === 5);
    r.check('sidebar badge shows 5', (await text(page, '[data-testid="nav-approvals-count"]')) === '5');
    r.check('clash warnings shown', (await count(page, '[data-testid="clash-warning"]')) >= 3);
    const rohanCard = await page.$('[data-testid="approval-card"][data-request-id] ::-p-text(Rohan Iyer)');
    r.check('Rohan Iyer request listed', rohanCard !== null);
    const firstClash = await text(page, '[data-testid="clash-warning"]');
    r.check('clash names the teammate already off', /Aditya Kulkarni|Fatima Sheikh|Priya Sharma/.test(firstClash), firstClash);

    // Reject with an empty comment is blocked, then works with a comment.
    const rohan = await approvalCardFor(page, 'Rohan Iyer');
    await (await rohan.$('[data-testid="reject-button"]')).click();
    await waitDialog(page, 'decision-modal');
    r.check('decision modal opens as a native dialog', (await count(page, 'dialog[open][data-testid="decision-modal"]')) === 1);
    const focusedInModal = await page.evaluate(() => document.activeElement?.getAttribute('data-testid'));
    r.check('focus moves to the comment box', focusedInModal === 'decision-comment', String(focusedInModal));
    await page.click('[data-testid="confirm-decision"]');
    await sleep(200);
    r.check('reject without a reason shows an inline error', (await count(page, '[data-testid="decision-modal"] [data-testid="field-error"]')) === 1);
    await page.type('[data-testid="decision-comment"]', 'Release week. Could you move this by a few days?');
    await page.click('[data-testid="confirm-decision"]');
    r.check('reject shows a toast', await waitForToast(page, 'Leave rejected'));
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="approval-card"]').length === 4, { timeout: 6000 });
    r.check('queue shrinks to 4', (await count(page, '[data-testid="approval-card"]')) === 4);
    // The badge is its own request (with its own simulated latency), so give it a moment.
    await page.waitForFunction(() => document.querySelector('[data-testid="nav-approvals-count"]')?.textContent === '4', { timeout: 4000 }).catch(() => {});
    r.check('badge updates to 4', (await text(page, '[data-testid="nav-approvals-count"]')) === '4');

    // Approve one with Escape-cancel first (keyboard).
    await (await page.$('[data-testid="approval-card"] [data-testid="approve-button"]')).click();
    await waitDialog(page, 'decision-modal');
    await page.keyboard.press('Escape');
    await sleep(350);
    r.check('Escape closes the dialog', (await count(page, 'dialog[open][data-testid="decision-modal"]')) === 0);
    const focusBack = await page.evaluate(() => document.activeElement?.getAttribute('data-testid'));
    r.check('focus returns to the Approve button', focusBack === 'approve-button', String(focusBack));

    // Bulk approve two.
    const boxes = await page.$$('[data-testid="approval-select"]');
    await boxes[0].click();
    await boxes[1].click();
    r.check('bulk button counts selection', (await text(page, '[data-testid="bulk-approve"]')).includes('(2)'));
    await page.click('[data-testid="bulk-approve"]');
    await waitDialog(page, 'decision-modal');
    await page.type('[data-testid="decision-comment"]', 'Approved, enjoy!');
    await page.click('[data-testid="confirm-decision"]');
    r.check('bulk approve toast', await waitForToast(page, '2 requests approved'));
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="approval-card"]').length === 2, { timeout: 6000 });
    r.check('queue shrinks to 2 after bulk approve', (await count(page, '[data-testid="approval-card"]')) === 2);

    // History tab shows the decisions.
    // Scroll up first: puppeteer would otherwise click the sticky header that covers the tabs.
    await page.evaluate(() => window.scrollTo(0, 0));
    await sleep(100);
    r.check('History tab found', await clickText(page, '[role="tab"]', 'History'));
    await page.waitForSelector('#panel-history', { timeout: 5000 });
    await page.waitForFunction(() => document.querySelector('#panel-history')?.textContent?.includes('Rohan Iyer'), { timeout: 5000 });
    const history = await page.$eval('#panel-history', (el) => el.textContent ?? '');
    r.check('history lists the rejection', history.includes('Rohan Iyer') && history.includes('Rejected'));

    // ------------------------------------------------------------------------------------------
    r.section('Manager dashboard and calendar');
    await page.goto(`${base}/dashboard`, { waitUntil: 'networkidle0' });
    await waitIdle(page);
    r.check('pending stat shows 2', (await text(page, '[data-testid="stat-pending-value"]')) === '2');
    r.check('on leave today stat', (await text(page, '[data-testid="stat-off-today-value"]')) === '2');
    r.check('week strip renders', (await count(page, '[data-testid="week-strip"] tbody tr')) >= 2);

    await page.goto(`${base}/calendar`, { waitUntil: 'networkidle0' });
    await waitIdle(page);
    r.check('month title is December 2026', (await text(page, '[data-testid="cal-title"]')) === 'December 2026');
    r.check('calendar chips render', (await count(page, '[data-testid="calendar-chip"]')) > 10);
    const christmas = await page.$eval('[data-date="2026-12-25"]', (el) => el.textContent ?? '');
    r.check('public holiday highlighted on 25 Dec', christmas.includes('Christmas Day'));
    // Hover card
    const chip = await page.$('[data-date="2026-12-01"] [data-testid="calendar-chip"]');
    await chip.hover();
    await page.waitForSelector('[data-testid="hover-card"]', { timeout: 3000 });
    r.check('hover card shows details', (await text(page, '[data-testid="hover-card"]')).includes('Aditya Kulkarni'));
    await page.mouse.move(5, 5);
    // Keyboard navigation in the grid
    await page.focus('[data-date="2026-12-01"]');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowDown');
    const activeDate = await page.evaluate(() => document.activeElement?.getAttribute('data-date'));
    r.check('arrow keys move between days', activeDate === '2026-12-09', String(activeDate));
    await page.keyboard.press('Enter');
    await waitDialog(page, 'day-details');
    r.check('Enter opens the day details drawer', (await text(page, '[data-testid="day-details"] h2')).includes('Wednesday, 9 December 2026'));
    await page.keyboard.press('Escape');
    await sleep(300);
    await page.keyboard.press('PageDown');
    await sleep(500);
    r.check('PageDown moves to January 2027', (await text(page, '[data-testid="cal-title"]')) === 'January 2027');
    const republic = await page.$eval('[data-date="2027-01-26"]', (el) => el.textContent ?? '');
    r.check('Republic Day 2027 highlighted', republic.includes('Republic Day'));
    // Team filter + week view
    await page.select('[data-testid="team-filter"]', 'all');
    await clickText(page, '[role="radiogroup"][aria-label="Calendar view"] label', 'Week');
    await page.click('[data-testid="cal-prev"]');
    await sleep(100);
    await page.goto(`${base}/calendar?view=week&team=all`, { waitUntil: 'networkidle0' });
    await waitIdle(page);
    r.check('week view title', (await text(page, '[data-testid="cal-title"]')) === '30 Nov – 6 Dec 2026');
    r.check('week view shows people from all teams', (await count(page, '[data-testid="week-chip"]')) >= 4);
    // Day headers are buttons. Their accessible name must start with the visible text (WCAG 2.5.3 Label in Name).
    const wedButton = await page.evaluateHandle(() =>
      [...document.querySelectorAll('[data-testid="week-view"] th[scope="col"] button')].find((b) => b.textContent?.startsWith('Wed')),
    );
    const wedName = (await page.accessibility.snapshot({ root: wedButton.asElement() }))?.name ?? '';
    r.check('week day button name starts with its visible text', /^wed\s*2\b/i.test(wedName), wedName);
    r.check('week day button name keeps the details', wedName.includes('December 2026') && wedName.endsWith('Show who is away.'), wedName);
    r.check('week day button name does not repeat the date', !wedName.includes('Wednesday, 2 December 2026'), wedName);
    await wedButton.asElement().click();
    await waitDialog(page, 'day-details');
    const dayHeading = await text(page, '[data-testid="day-details"] h2');
    r.check('week day button opens that day', dayHeading === 'Wednesday, 2 December 2026', dayHeading);
    await page.keyboard.press('Escape');
    await until(page, () => !document.querySelector('dialog[open][data-testid="day-details"]'));
    r.check('closing the day returns focus to its button', await page.evaluate(() => document.activeElement?.textContent?.startsWith('Wed') === true));

    // ------------------------------------------------------------------------------------------
    r.section('Role switcher and access control');
    await page.click('[data-testid="role-switcher"]');
    await page.waitForSelector('[data-testid="role-option-employee"]');
    const menuFocus = await page.evaluate(() => document.activeElement?.getAttribute('role'));
    r.check('role menu takes focus', menuFocus === 'menuitem', String(menuFocus));
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowUp');
    await page.click('[data-testid="role-option-employee"]');
    await page.waitForFunction(() => location.pathname === '/dashboard');
    r.check('switch role toast', await waitForToast(page, 'Switched to Employee'));
    await waitIdle(page);
    r.check('employee sees no Approvals in the nav', (await count(page, 'nav[aria-label="Main"] a[href="/approvals"]')) === 0);
    await page.goto(`${base}/reports`, { waitUntil: 'networkidle0' });
    await waitIdle(page);
    r.check('employee blocked from /reports', (await page.content()).includes("isn't available for your role"));

    // ------------------------------------------------------------------------------------------
    r.section('Employee: dashboard, notifications');
    await page.goto(`${base}/dashboard`, { waitUntil: 'networkidle0' });
    await waitIdle(page);
    r.check('three balance cards with progress rings', (await count(page, '[data-testid^="balance-"][data-testid$="available"]')) === 3);
    r.check('casual balance is 9.5', (await text(page, '[data-testid="balance-casual-available"]')) === '9.5');
    r.check('earned balance is 15', (await text(page, '[data-testid="balance-earned-available"]')) === '15');
    r.check('upcoming + recent lists', (await count(page, '[data-testid="leave-list-item"]')) >= 4);
    const bell = await text(page, '[data-testid="notification-count"]').catch(() => '');
    r.check('bell shows an unread count', Number(bell) >= 1, bell);
    await page.click('[data-testid="notification-bell"]');
    await page.waitForSelector('[data-testid="notification-item"]');
    const items = await page.$$eval('[data-testid="notification-item"]', (els) => els.map((e) => e.textContent ?? ''));
    r.check('approved notification listed', items.some((t) => t.includes('Leave approved')));
    await page.keyboard.press('Escape');
    await sleep(200);

    // ------------------------------------------------------------------------------------------
    r.section('Employee: apply leave with validation and live summary');
    await page.goto(`${base}/apply`, { waitUntil: 'networkidle0' });
    await waitIdle(page);
    await page.click('[data-testid="submit-leave"]');
    await sleep(250);
    r.check('empty submit shows field errors', (await count(page, '[data-testid="field-error"]')) >= 3);
    r.check('empty submit shows an error toast', await waitForToast(page, 'Please fix the highlighted fields'));

    await page.click('[data-testid="type-earned"]');
    await setDate(page, '[data-testid="from-date"]', '2026-11-30');
    await sleep(150);
    let blocking = await text(page, '[data-testid="blocking-errors"]').catch(() => '');
    r.check('past date is rejected', blocking.includes('in the past'), blocking);

    await setDate(page, '[data-testid="from-date"]', '2026-12-22');
    await setDate(page, '[data-testid="to-date"]', '2026-12-23');
    await sleep(150);
    blocking = await text(page, '[data-testid="blocking-errors"]').catch(() => '');
    r.check('overlap with approved leave is rejected', blocking.includes('overlap'), blocking);

    await setDate(page, '[data-testid="from-date"]', '2027-02-01');
    await setDate(page, '[data-testid="to-date"]', '2027-03-31');
    await page.click('[data-testid="type-sick"]');
    await sleep(150);
    blocking = await text(page, '[data-testid="blocking-errors"]').catch(() => '');
    r.check('not enough balance is rejected', blocking.includes('Not enough sick leave'), blocking);

    // A valid request over Republic Day 2027: Mon 25 - Fri 29 Jan, 26th is a holiday -> 4 days.
    await page.click('[data-testid="type-casual"]');
    await setDate(page, '[data-testid="from-date"]', '2027-01-25');
    await setDate(page, '[data-testid="to-date"]', '2027-01-29');
    await page.type('[data-testid="reason"]', 'Family function in Chennai');
    await sleep(200);
    r.check('summary counts 4 working days', (await text(page, '[data-testid="summary-days"]')) === '4');
    r.check('summary skips 1 public holiday', (await text(page, '[data-testid="summary-holidays"]')) === '1');
    r.check('balance before (2027) is 12', (await text(page, '[data-testid="balance-before"]')) === '12');
    r.check('balance after is 8', (await text(page, '[data-testid="balance-after"]')) === '8');
    r.check('no blocking errors for a valid request', (await count(page, '[data-testid="blocking-errors"]')) === 0);

    // Half day toggles to 0.5.
    await setDate(page, '[data-testid="to-date"]', '2027-01-25');
    await page.click('[data-testid="duration-second"]');
    await sleep(150);
    r.check('half day counts 0.5', (await text(page, '[data-testid="summary-days"]')) === '0.5');
    await page.click('[data-testid="duration-full"]');
    await setDate(page, '[data-testid="to-date"]', '2027-01-29');

    // Attachment (UI only): wrong type rejected, PDF accepted.
    const input = await page.$('[data-testid="attachment-input"]');
    await input.evaluate((el) => {
      const dt = new DataTransfer();
      dt.items.add(new File(['MZ'], 'setup.exe', { type: 'application/x-msdownload' }));
      el.files = dt.files;
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await sleep(150);
    r.check('non-PDF/image attachment rejected', (await page.content()).includes('Attach a PDF, PNG or JPG file.'));
    await input.evaluate((el) => {
      const dt = new DataTransfer();
      dt.items.add(new File(['%PDF-1.4 test'], 'invite.pdf', { type: 'application/pdf' }));
      el.files = dt.files;
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.waitForSelector('[data-testid="attachment-chip"]');
    r.check('PDF attachment accepted', (await text(page, '[data-testid="attachment-chip"]')).includes('invite.pdf'));

    await page.click('[data-testid="submit-leave"]');
    await page.waitForFunction(() => location.pathname === '/my-leaves', { timeout: 8000 });
    r.check('submit shows a success toast', await waitForToast(page, 'Leave request sent'));
    await page.waitForSelector('[data-testid="leave-details"][open]', { timeout: 6000 });
    const drawer = await text(page, '[data-testid="leave-details"]');
    r.check('new request opens in the details drawer', drawer.includes('25–29 Jan 2027') && drawer.includes('Pending'), drawer.slice(0, 120));
    r.check('timeline shows requested + waiting', drawer.includes('Requested') && drawer.includes('Waiting for approval'));
    const newId = (drawer.match(/LV-\d+/) ?? [''])[0];

    // ------------------------------------------------------------------------------------------
    r.section('My leaves: filters, search, cancel');
    await page.keyboard.press('Escape');
    await sleep(300);
    r.check('Escape closes the drawer', (await count(page, 'dialog[open][data-testid="leave-details"]')) === 0);
    const total = await text(page, '[data-testid="result-count"]');
    r.check('9 requests in total', total.includes('9 requests'), total);
    await page.click('[data-testid="status-filter-pending"]');
    await sleep(150);
    r.check('pending filter', (await text(page, '[data-testid="result-count"]')).startsWith('2 requests'));
    await page.click('[data-testid="status-filter-all"]');
    await page.select('[data-testid="type-filter"]', 'earned');
    await sleep(150);
    r.check('type filter', (await text(page, '[data-testid="result-count"]')).startsWith('2 requests'));
    await page.select('[data-testid="type-filter"]', 'all');
    await page.type('input[type="search"]', 'coorg');
    await sleep(200);
    r.check('search by reason', (await text(page, '[data-testid="result-count"]')).startsWith('1 request'));
    await page.$eval('input[type="search"]', (el) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(el, '');
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await setDate(page, '[data-testid="filter-from"]', '2026-12-01');
    await setDate(page, '[data-testid="filter-to"]', '2026-12-31');
    await sleep(200);
    r.check('date range filter', (await text(page, '[data-testid="result-count"]')).startsWith('2 requests'));
    await setDate(page, '[data-testid="filter-from"]', '');
    await setDate(page, '[data-testid="filter-to"]', '');

    await page.click(`[data-testid="cancel-${newId}"]`);
    await waitDialog(page, 'confirm-dialog');
    const confirmFocus = await page.evaluate(() => document.activeElement?.textContent);
    r.check('destructive confirm focuses the safe option', confirmFocus === 'Keep it', String(confirmFocus));
    await clickText(page, '[data-testid="confirm-dialog"] button', 'Cancel request');
    r.check('cancel shows a toast', await waitForToast(page, 'Request cancelled'));
    r.check(
      'row now shows Cancelled',
      await until(page, (id) => document.querySelector(`tr[data-row-key="${id}"]`)?.textContent?.includes('Cancelled'), newId),
    );

    // ------------------------------------------------------------------------------------------
    r.section('Two tabs: a request travels from employee to manager');
    // Same browser context = same localStorage, separate sessionStorage per tab.
    const managerPage = await context.newPage();
    watch(managerPage, 'manager-page');
    await pinClock(managerPage);
    await managerPage.setViewport({ width: 1280, height: 860 });
    await managerPage.goto(`${base}/dashboard`, { waitUntil: 'networkidle0' });
    await waitIdle(managerPage);
    const signedInAs = await text(managerPage, '[data-testid="role-switcher"]');
    r.check('a new tab starts signed in (last role)', signedInAs.includes('Employee'), signedInAs);
    await managerPage.click('[data-testid="role-switcher"]');
    await managerPage.click('[data-testid="role-option-manager"]');
    await managerPage.waitForFunction(() => document.querySelector('[data-testid="role-switcher"]')?.textContent?.includes('Manager'));
    await waitIdle(managerPage);
    // Employee applies in the first tab. Background tabs throttle timers, so bring it to the front.
    await page.bringToFront();
    await page.goto(`${base}/apply`, { waitUntil: 'networkidle0' });
    await waitIdle(page);
    const stillEmployee = await text(page, '[data-testid="role-switcher"]');
    r.check('first tab is still the employee', stillEmployee.includes('Employee'), stillEmployee);
    await page.click('[data-testid="type-sick"]');
    await setDate(page, '[data-testid="from-date"]', '2026-12-14');
    await page.click('[data-testid="duration-first"]');
    await page.type('[data-testid="reason"]', 'Dentist appointment in the morning');
    await page.click('[data-testid="submit-leave"]');
    await page.waitForFunction(() => location.pathname === '/my-leaves', { timeout: 8000 });
    // Manager tab picks it up via the storage event
    await managerPage.bringToFront();
    r.check(
      'manager tab sees the new request live',
      await until(managerPage, () => document.querySelector('[data-testid="stat-pending-value"]')?.textContent === '3', undefined, 8000),
    );
    await managerPage.click('[data-testid="notification-bell"]');
    // The list refreshes from the same storage event; wait until the new request is at the top.
    await until(managerPage, () => document.querySelector('[data-testid="notification-item"]')?.textContent?.includes('sick leave'), undefined, 6000);
    const managerItems = await managerPage.$$('[data-testid="notification-item"]');
    const top = await managerItems[0].evaluate((el) => el.textContent ?? '');
    r.check('newest notification is the new request', top.includes('New leave request') && top.includes('Priya Sharma') && top.includes('half day of sick leave'), top);
    const second = await managerItems[1].evaluate((el) => el.textContent ?? '');
    r.check('the earlier withdrawal was notified too', second.includes('Leave request withdrawn'), second);
    await managerItems[0].click();
    await managerPage.waitForFunction(() => location.pathname === '/approvals', { timeout: 6000 });
    await waitIdle(managerPage);
    r.check('notification opens the approvals queue', (await count(managerPage, '[data-testid="approval-card"]')) === 3);
    r.check('the request is focused in the queue', managerPage.url().includes('focus=LV-'));
    await managerPage.close();

    // ------------------------------------------------------------------------------------------
    r.section('HR: holidays, balances, policy, reports');
    // The employee tab is showing the new request's details drawer (a modal); leave the page first.
    await page.bringToFront();
    await page.goto(`${base}/dashboard`, { waitUntil: 'networkidle0' });
    await waitIdle(page);
    await page.click('[data-testid="role-switcher"]');
    await page.waitForSelector('[data-testid="role-option-hr"]');
    await page.click('[data-testid="role-option-hr"]');
    await page.waitForFunction(() => document.querySelector('[data-testid="role-switcher"]')?.textContent?.includes('HR'));
    await waitIdle(page);
    // The role switch reloads the dashboard; wait for the HR one (its headcount card) before checking charts.
    r.check('headcount 18', await until(page, () => document.querySelector('[data-testid="stat-headcount-value"]')?.textContent === '18'));
    r.check('HR dashboard charts render', await until(page, () => document.querySelectorAll('[data-testid="chart-monthly"] .recharts-bar-rectangle').length > 0));
    r.check(
      'HR donut renders 3 sectors',
      await until(page, () => document.querySelectorAll('[data-testid="chart-by-type"] .recharts-pie-sector').length === 3),
      String(await count(page, '[data-testid="chart-by-type"] .recharts-pie-sector')),
    );

    await page.goto(`${base}/holidays`, { waitUntil: 'networkidle0' });
    await waitIdle(page);
    const holidayRows = await count(page, '[data-testid="holiday-row"]');
    r.check('2026 holiday list loads', holidayRows === 26, String(holidayRows));
    await page.click('[data-testid="add-holiday"]');
    await waitDialog(page, 'holiday-editor');
    await page.click('[data-testid="save-holiday"]');
    await sleep(150);
    r.check('holiday form validates', (await count(page, '[data-testid="holiday-editor"] [data-testid="field-error"]')) >= 2);
    await page.type('[data-testid="holiday-name"]', 'Company Foundation Day');
    await setDate(page, '[data-testid="holiday-date"]', '2026-12-22');
    await page.waitForSelector('[data-testid="holiday-impact"]', { timeout: 4000 }).catch(() => {});
    r.check('impact preview warns about affected requests', (await count(page, '[data-testid="holiday-impact"]')) === 1);
    await page.click('[data-testid="save-holiday"]');
    r.check('holiday saved with recalculation toast', await waitForToast(page, 'recalculated'));
    r.check('holiday list grows', await until(page, (n) => document.querySelectorAll('[data-testid="holiday-row"]').length === n, holidayRows + 1));
    // Wait for the editor to finish closing before opening it again.
    await until(page, () => !document.querySelector('dialog[open][data-testid="holiday-editor"]'));
    // Edit then delete it
    const rowsNow = await page.$$('[data-testid="holiday-row"]');
    for (const rowHandle of rowsNow) {
      const t = await rowHandle.evaluate((el) => el.textContent ?? '');
      if (t.includes('Company Foundation Day')) {
        await (await rowHandle.$('[data-testid="edit-holiday"]')).click();
        break;
      }
    }
    await waitDialog(page, 'holiday-editor');
    const editName = await page.$eval('[data-testid="holiday-name"]', (el) => el.value);
    r.check('edit opens with the saved values', editName === 'Company Foundation Day');
    await page.$eval('[data-testid="holiday-name"]', (el) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(el, 'Brightline Foundation Day');
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.click('[data-testid="save-holiday"]');
    r.check('holiday updated', await waitForToast(page, 'Holiday updated'));
    await until(page, () => [...document.querySelectorAll('[data-testid="holiday-row"]')].some((row) => row.textContent?.includes('Brightline Foundation Day')));
    await until(page, () => !document.querySelector('dialog[open][data-testid="holiday-editor"]'));
    for (const rowHandle of await page.$$('[data-testid="holiday-row"]')) {
      const t = await rowHandle.evaluate((el) => el.textContent ?? '');
      if (t.includes('Brightline Foundation Day')) {
        await (await rowHandle.$('[data-testid="delete-holiday"]')).click();
        break;
      }
    }
    await waitDialog(page, 'confirm-dialog');
    r.check('delete asks for confirmation', (await text(page, '[data-testid="confirm-dialog"]')).includes('Delete Brightline Foundation Day?'));
    await clickText(page, '[data-testid="confirm-dialog"] button', 'Delete holiday');
    r.check('holiday deleted', await waitForToast(page, 'Holiday deleted'));
    await page
      .waitForFunction((n) => document.querySelectorAll('[data-testid="holiday-row"]').length === n, { timeout: 4000 }, holidayRows)
      .catch(() => {});
    r.check('holiday list back to original', (await count(page, '[data-testid="holiday-row"]')) === holidayRows);

    await page.goto(`${base}/employees`, { waitUntil: 'networkidle0' });
    await waitIdle(page);
    r.check('18 employees listed', (await count(page, '[data-testid="employees-table"] tbody tr')) === 18);
    await page.type('input[type="search"]', 'rohan');
    await sleep(200);
    r.check('employee search', (await count(page, '[data-testid="employees-table"] tbody tr')) === 1);
    // Click the row itself: at 1440 px the Edit button is icon-only, and both open the editor.
    await page.click('[data-testid="employees-table"] tbody tr td');
    await waitDialog(page, 'balance-editor');
    await page.$eval('[data-testid="entitlement-casual"]', (el) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(el, '14');
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.click('[data-testid="save-balances"]');
    await sleep(150);
    r.check('balance edit requires a note', (await count(page, '[data-testid="balance-editor"] [data-testid="field-error"]')) === 1);
    await page.type('[data-testid="balance-note"]', 'Comp-off for weekend release');
    await page.click('[data-testid="save-balances"]');
    r.check('balances updated toast', await waitForToast(page, 'Balances updated'));
    r.check(
      'table shows the new entitlement',
      await until(page, () => document.querySelector('[data-testid="employees-table"] tbody tr')?.textContent?.includes('/ 14')),
    );
    await until(page, () => !document.querySelector('dialog[open][data-testid="balance-editor"]'));

    await page.click('[data-testid="quota-sick"]', { clickCount: 3 });
    await page.keyboard.type('12');
    await page.click('[data-testid="save-policy"]');
    r.check('policy saved toast', await waitForToast(page, 'Leave policy saved'));

    await page.goto(`${base}/reports`, { waitUntil: 'networkidle0' });
    await waitIdle(page);
    r.check('monthly summary has 12 rows', (await count(page, '[data-testid="monthly-table"] tbody tr')) === 12);
    const totalDays = await text(page, '[data-testid="monthly-total"]');
    r.check('report total matches the KPI', totalDays === (await text(page, '[data-testid="kpi-days-value"]')), totalDays);
    await page.select('[data-testid="report-team"]', 'team-eng');
    r.check('team filter changes the report', await until(page, (total) => document.querySelector('[data-testid="monthly-total"]')?.textContent !== total, totalDays));
    // CSV export: intercept the Blob download. Read raw bytes: Blob.text() would strip the BOM.
    await page.evaluate(() => {
      window.__csv = [];
      window.__csvBytes = [];
      const original = URL.createObjectURL;
      URL.createObjectURL = (blob) => {
        blob.arrayBuffer().then((buffer) => {
          const bytes = new Uint8Array(buffer);
          window.__csvBytes.push([...bytes.slice(0, 3)]);
          window.__csv.push(new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes));
        });
        return original(blob);
      };
    });
    await page.click('[data-testid="export-monthly"]');
    await page.waitForFunction(() => window.__csv.length === 1, { timeout: 4000 });
    const csv = await page.evaluate(() => window.__csv[0]);
    const lines = csv.replace(/^\uFEFF/, '').split('\r\n');
    r.check('CSV has a header + 12 months + total', lines.length === 14, String(lines.length));
    r.check('CSV header names the columns', lines[0].startsWith('Month,Casual leave (days),Sick leave (days),Earned leave (days),Total days'));
    const bom = await page.evaluate(() => window.__csvBytes[0]);
    r.check('CSV starts with a UTF-8 BOM for Excel', JSON.stringify(bom) === '[239,187,191]', JSON.stringify(bom));
    await page.click('[data-testid="export-records"]');
    await page.waitForFunction(() => window.__csv.length === 2, { timeout: 4000 });
    const records = await page.evaluate(() => window.__csv[1]);
    r.check('records CSV exports every Engineering leave', records.split('\r\n').length > 20);

    // ------------------------------------------------------------------------------------------
    r.section('Theme, persistence, sign out');
    // The first visit follows the operating system theme; the toggle flips whichever is active.
    const wasDark = await page.evaluate(() => document.documentElement.classList.contains('dark'));
    await page.click('[data-testid="theme-toggle"]');
    r.check('theme toggle flips the html class', await until(page, (d) => document.documentElement.classList.contains('dark') !== d, wasDark));
    // Persist dark either way, so the reload check below always tests a saved, explicit choice.
    if (wasDark) {
      await page.click('[data-testid="theme-toggle"]');
      await until(page, () => document.documentElement.classList.contains('dark'));
    }
    r.check('the choice is saved', await page.evaluate(() => localStorage.getItem('leavedesk:theme') === 'dark'));
    await page.reload({ waitUntil: 'networkidle0' });
    await waitIdle(page);
    r.check('dark mode persists across reload', await page.evaluate(() => document.documentElement.classList.contains('dark')));
    r.check('data persists across reload (policy)', await page.evaluate(() => JSON.parse(localStorage.getItem('leavedesk:db')).policies.find((p) => p.type === 'sick').yearlyQuota === 12));
    await page.click('[data-testid="profile-menu"]');
    await page.click('[data-testid="sign-out"]');
    await page.waitForFunction(() => location.pathname === '/login');
    r.check('sign out returns to login', page.url().endsWith('/login'));
    await context.close();

    // ------------------------------------------------------------------------------------------
    r.section('Mobile layout (390 px)');
    const mobile = await newPage(browser, 'mobile', { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    await signIn(mobile.page, base, 'manager');
    const bottomNav = await mobile.page.$$eval('nav[aria-label="Main"]', (navs) => navs.filter((n) => n.offsetParent !== null || getComputedStyle(n).position === 'fixed').map((n) => n.querySelectorAll('li').length));
    r.check('bottom nav is shown with 5 tabs', bottomNav.includes(5), JSON.stringify(bottomNav));
    r.check('sidebar hidden on mobile', await mobile.page.$eval('aside[aria-label="Sidebar"]', (el) => getComputedStyle(el).display === 'none'));
    // Measure against the layout width (clientWidth = 390). With mobile emulation Chrome widens
    // window.innerWidth to fit overflowing content (432 px on the employee dashboard), so the old
    // `scrollWidth - innerWidth` check was always 0 and hid real sideways scrolling.
    const overflowOf = (p) => p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    const phoneRoutes = {
      manager: ['/dashboard', '/approvals', '/approvals?tab=history', '/calendar', '/calendar?view=week', '/my-leaves', '/apply', '/holidays'],
      employee: ['/dashboard', '/calendar?view=week'],
      hr: ['/dashboard', '/employees', '/reports', '/holidays'],
    };
    // Switch role in place with the role switcher (a signed-in visit to /login just redirects).
    const switchRole = async (p, role) => {
      await p.goto(`${base}/dashboard`, { waitUntil: 'networkidle0' });
      await waitIdle(p);
      await p.click('[data-testid="role-switcher"]');
      await p.waitForSelector(`[data-testid="role-option-${role}"]`);
      await p.click(`[data-testid="role-option-${role}"]`);
      // The menu closes before the sign-in resolves, so wait for this tab's stored session to change.
      await p.waitForFunction((r) => JSON.parse(sessionStorage.getItem('leavedesk:session') ?? 'null')?.role === r, { timeout: 8000 }, role);
      await waitIdle(p);
    };
    for (const [role, paths] of Object.entries(phoneRoutes)) {
      if (role !== 'manager') await switchRole(mobile.page, role);
      for (const path of paths) {
        await mobile.page.goto(`${base}${path}`, { waitUntil: 'networkidle0' });
        await waitIdle(mobile.page);
        const overflow = await overflowOf(mobile.page);
        r.check(`no horizontal overflow on ${path} (${role})`, overflow <= 0, `${overflow}px`);
      }
    }
    await switchRole(mobile.page, 'manager');
    await clickText(mobile.page, 'nav[aria-label="Main"] button', 'More');
    await sleep(400);
    r.check('More opens a drawer with the rest of the nav', (await mobile.page.$$eval('dialog[open] a', (els) => els.map((e) => e.textContent))).includes('Holidays'));
    await mobile.context.close();

    // ------------------------------------------------------------------------------------------
    r.section('Resilience');
    const broken = await newPage(browser, 'broken-storage');
    await broken.page.goto(`${base}/login`, { waitUntil: 'networkidle0' });
    await broken.page.evaluate(() => localStorage.setItem('leavedesk:db', '{not json'));
    await broken.page.reload({ waitUntil: 'networkidle0' });
    await broken.page.waitForSelector('[data-testid="login-employee"]');
    await broken.page.click('[data-testid="login-employee"]');
    await broken.page.waitForFunction(() => location.pathname === '/dashboard');
    await waitIdle(broken.page);
    r.check('corrupt stored data falls back to fresh sample data', (await text(broken.page, '[data-testid="balance-casual-available"]')) === '9.5');
    await broken.page.goto(`${base}/no-such-page`, { waitUntil: 'networkidle0' });
    r.check('unknown route shows a 404 page', (await broken.page.content()).includes('Page not found'));
    await broken.context.close();
  } finally {
    await browser.close();
    server?.close();
  }

  r.check('no console errors or uncaught exceptions', consoleErrors.length === 0, consoleErrors.slice(0, 5).join(' | '));

  console.log(`\n${r.passed} passed, ${r.failures.length} failed`);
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
