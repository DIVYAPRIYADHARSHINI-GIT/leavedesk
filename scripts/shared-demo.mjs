// Browser check of the SHARED-DEMO build (`npm run build:vercel`), without any database or email
// service. The site in .vercel/output is served with the routes Vercel uses, and /api is the real API
// handler with the work-email gate, over in-memory stores instead of Postgres, with a mailer that keeps
// the codes instead of sending them. A second server plays a database that is down.
//
//   npm run build:vercel && npm run test:shared
//
// Checks: the work-email step on the sign-in page (personal addresses refused, a wrong code, the
// right code, the confirmation surviving a reload and reaching a second tab, signing out ending it,
// the API refusing data without it), the shared-data notice on the sign-in page and on every
// signed-in page at phone, tablet and desktop widths (it can be hidden per tab and is back in a new
// tab), the "can't reach the data" screens instead of a blank page, two tabs with different roles on
// the same shared data, an axe scan of the new screens (same rule set as scripts/a11y.mjs), and no
// console errors except the expected 401/422/503 answers.

import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import puppeteer from 'puppeteer-core';
import { createRunner } from './lib/api-runner.mjs';
import { createReporter, findChrome, FIXED_NOW, pinClock, sleep } from './lib/harness.mjs';
import { startVercelOutputServer } from './lib/vercel-output-server.mjs';

const AXE_SOURCE = await readFile(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const r = createReporter();
const problems = [];
// Expected answers that Chrome also prints as console errors: signed-out status checks (401), the
// wrong code and the personal address on purpose (422), and the down server (503).
const IGNORED = /Failed to load resource: the server responded with a status of (401|422|503)/;
const WORK_EMAIL = 'priya.sharma@brightline.example';
// The server allows one code per address per minute and 5 an hour (as on the live demo), so each
// section signs in with its own made-up address.
let addressCount = 0;
const nextAddress = () => `tester${(addressCount += 1)}@brightline.example`;

function watch(page, label) {
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !IGNORED.test(msg.text())) problems.push(`[${label}] ${msg.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`[${label}] ${error.message}`));
}

const idle = (page) => page.waitForFunction(() => !document.querySelector('[data-testid="loading"]'), { timeout: 15000 });
const visible = (page, selector) =>
  page.$eval(selector, (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden').catch(() => false);
const text = (page, selector) => page.$eval(selector, (el) => el.textContent?.replace(/\s+/g, ' ').trim() ?? '').catch(() => '');

/** Serious or critical axe violations on the current page (WCAG 2.1 A/AA and best practice, no rules switched off). */
async function axeBlocking(page) {
  await page.addScriptTag({ content: AXE_SOURCE });
  const violations = await page.evaluate(async () => {
    // eslint-disable-next-line no-undef
    const res = await axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'] },
    });
    return res.violations.map((v) => ({ id: v.id, impact: v.impact, target: v.nodes[0]?.target.join(' ') }));
  });
  return violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
}

/** Types into a React-controlled input, replacing what is there. */
async function fill(page, selector, value) {
  await page.$eval(selector, (el) => {
    el.focus();
    el.select?.();
  });
  await page.keyboard.press('Backspace');
  await page.type(selector, value);
}

// The same handler source as the Vercel function, over memory instead of Postgres (the function's own
// entry would connect to DATABASE_URL and the email service). Its clock is the same pinned date as the
// browsers'.
const runner = await createRunner();
const store = runner.createMemoryStore();
const authStore = runner.createMemoryAuthStore();
const mailer = runner.createCapturingMailer();
const serverNow = (() => {
  const offset = Date.parse(FIXED_NOW) - Date.now();
  return () => new Date(Date.now() + offset);
})();
const emailAuth = runner.createEmailAuth({ store: authStore, mailer, now: serverNow, log: () => {} });
const working = runner.createHandler({ store, now: serverNow, log: () => {}, emailAuth });
const downStore = {
  load: async () => {
    throw new runner.DatabaseUnavailableError('unreachable', 'ETIMEDOUT');
  },
  save: async () => {
    throw new runner.DatabaseUnavailableError('unreachable', 'ETIMEDOUT');
  },
  ping: async () => {
    throw new runner.DatabaseUnavailableError('unreachable', 'ETIMEDOUT');
  },
};
// The down server's gate works (its sessions are in memory), only the demo data is unreachable.
const downAuthStore = runner.createMemoryAuthStore();
const downMailer = runner.createCapturingMailer();
const down = runner.createHandler({
  store: downStore,
  now: serverNow,
  log: () => {},
  emailAuth: runner.createEmailAuth({ store: downAuthStore, mailer: downMailer, now: serverNow, log: () => {} }),
});

const live = await startVercelOutputServer(4357, working);
const broken = await startVercelOutputServer(4359, down);
const browser = await puppeteer.launch({ executablePath: findChrome(), headless: true, args: ['--no-sandbox'] });

async function newPage(label, viewport) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  watch(page, label);
  await pinClock(page);
  await page.setViewport(viewport);
  return { context, page };
}

/** On the sign-in page: confirm the work email with the code from the capturing mailer. */
async function confirmEmail(page, codes = mailer, address = nextAddress()) {
  await page.waitForSelector('[data-testid="work-email"]', { timeout: 15000 });
  await fill(page, '[data-testid="work-email"]', address);
  const before = codes.sent.length;
  await page.click('[data-testid="send-code"]');
  await page.waitForSelector('[data-testid="email-code"]', { timeout: 15000 });
  if (codes.sent.length !== before + 1) throw new Error('no code was "sent"');
  await fill(page, '[data-testid="email-code"]', codes.last(address).code);
  await page.click('[data-testid="verify-code"]');
  await page.waitForSelector('[data-testid="login-employee"]', { timeout: 15000 });
}

try {
  r.section('Routing of the Vercel build');
  const health = await fetch(`${live.base}/api/health`).then((res) => res.json());
  r.check('/api/health answers through the Vercel routes', health.ok === true, JSON.stringify(health));
  const spa = await fetch(`${live.base}/approvals`);
  r.check('app routes fall back to index.html', spa.status === 200 && (await spa.text()).includes('<div id="root">'));
  const unknown = await fetch(`${live.base}/api/nope`);
  r.check('unknown /api paths need the email check first (401 email_required), not the app page', unknown.status === 401 && (await unknown.json()).code === 'email_required');
  const gated = await fetch(`${live.base}/api/holidays?year=2027`, { headers: { 'X-LeaveDesk-User': 'emp-001', 'X-LeaveDesk-Role': 'employee' } });
  r.check('the API refuses data without a confirmed work email, even with role headers', gated.status === 401 && (await gated.json()).code === 'email_required');

  r.section('Work-email step on the sign-in page (desktop, light)');
  {
    const { context, page } = await newPage('email-step', { width: 1440, height: 900 });
    await page.goto(`${live.base}/approvals`, { waitUntil: 'networkidle0' });
    r.check('a signed-out deep link goes to the sign-in page', new URL(page.url()).pathname === '/login', page.url());
    await page.waitForSelector('[data-testid="email-verification"]');
    r.check('the email step is shown and the role cards are not', (await page.$('[data-testid="login-employee"]')) === null);
    r.check('the step says it is step 1 of 2', /Step 1 of 2/.test(await text(page, '[data-testid="email-verification"] h2')));
    const emailIssues = await axeBlocking(page);
    r.check('axe: no serious or critical issues on the email step', emailIssues.length === 0, JSON.stringify(emailIssues));
    const autocomplete = await page.$eval('[data-testid="work-email"]', (el) => [el.type, el.autocomplete, el.getAttribute('aria-describedby') ? 'described' : ''].join(' '));
    r.check('the email field is type=email, autocomplete=email, with a hint', autocomplete === 'email email described', autocomplete);

    await page.click('[data-testid="send-code"]');
    await sleep(200);
    r.check('an empty address shows "Enter your work email"', /Enter your work email/.test(await text(page, '[data-testid="field-error"]')));
    await fill(page, '[data-testid="work-email"]', 'someone@gmail.com');
    await page.click('[data-testid="send-code"]');
    await sleep(300);
    r.check('a Gmail address is refused in the browser', /Use your work email/.test(await text(page, '[data-testid="field-error"]')));
    const invalid = await page.$eval('[data-testid="work-email"]', (el) => el.getAttribute('aria-invalid'));
    r.check('the field is marked aria-invalid and keeps focus', invalid === 'true' && (await page.evaluate(() => document.activeElement?.getAttribute('data-testid'))) === 'work-email');
    // The server refuses it too (a hand-made request).
    const direct = await fetch(`${live.base}/api/auth/email/code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'someone@outlook.com' }),
    });
    r.check('the API refuses a personal address with 422 and sends nothing', direct.status === 422 && mailer.sent.length === 0);

    await fill(page, '[data-testid="work-email"]', 'Priya.Sharma@Brightline.Example');
    await page.click('[data-testid="send-code"]');
    await page.waitForSelector('[data-testid="email-code"]', { timeout: 15000 });
    r.check('a code is "sent" to the work address, in lower case', mailer.sent.length === 1 && mailer.sent[0].to === WORK_EMAIL);
    r.check('step 2 names the shortened address and the spam folder', /p•••a@brightline\.example/.test(await text(page, '[data-testid="code-sent-to"]')) && /spam or junk/.test(await text(page, '[data-testid="email-verification"]')));
    r.check('focus moves to the code field', (await page.evaluate(() => document.activeElement?.getAttribute('data-testid'))) === 'email-code');
    const codeAttrs = await page.$eval('[data-testid="email-code"]', (el) => `${el.inputMode} ${el.autocomplete}`);
    r.check('the code field is numeric with autocomplete=one-time-code', codeAttrs === 'numeric one-time-code', codeAttrs);
    r.check('"Send a new code" waits for the cooldown', await page.$eval('[data-testid="resend-code"]', (el) => el.disabled && /in \d+ s/.test(el.textContent ?? '')));
    const codeIssues = await axeBlocking(page);
    r.check('axe: no serious or critical issues on the code step', codeIssues.length === 0, JSON.stringify(codeIssues));

    const right = mailer.sent[0].code;
    const wrong = right === '000000' ? '111111' : '000000';
    await fill(page, '[data-testid="email-code"]', wrong);
    await page.click('[data-testid="verify-code"]');
    await page.waitForFunction(() => document.querySelector('[data-testid="field-error"]')?.textContent?.includes('tries left'), { timeout: 8000 }).catch(() => {});
    r.check('a wrong code says how many tries are left', /That code isn.t right\. 4 tries left/.test(await text(page, '[data-testid="field-error"]')), await text(page, '[data-testid="field-error"]'));
    r.check('the role cards are still not offered', (await page.$('[data-testid="login-employee"]')) === null);

    await fill(page, '[data-testid="email-code"]', right);
    await page.click('[data-testid="verify-code"]');
    await page.waitForSelector('[data-testid="login-employee"]', { timeout: 15000 });
    r.check('the right code shows "Work email confirmed" and the three roles', (await text(page, '[data-testid="email-confirmed"]')).includes('Work email confirmed') && (await page.$$('[data-testid^="login-"]')).length === 3);
    const cookies = await context.cookies();
    const cookie = cookies.find((c) => c.name === '__Host-leavedesk-email');
    r.check('the browser holds an HttpOnly, Secure, SameSite=Strict cookie', Boolean(cookie?.httpOnly && cookie.secure && cookie.sameSite === 'Strict'), JSON.stringify(cookie && { httpOnly: cookie.httpOnly, secure: cookie.secure, sameSite: cookie.sameSite }));
    r.check('page scripts can\'t read it', !(await page.evaluate(() => document.cookie)).includes('leavedesk-email'));
    r.check('no address or code is stored on the server, only fingerprints', !authStore.dump().includes('brightline') && !authStore.dump().includes(right));
    const verifiedIssues = await axeBlocking(page);
    r.check('axe: no serious or critical issues with the roles after the check', verifiedIssues.length === 0, JSON.stringify(verifiedIssues));

    await page.reload({ waitUntil: 'networkidle0' });
    await page.waitForSelector('[data-testid="login-employee"]', { timeout: 15000 });
    r.check('the confirmation survives a reload', Boolean(await page.$('[data-testid="email-confirmed"]')));
    await page.click('[data-testid="login-manager"]');
    await page.waitForFunction(() => location.pathname === '/approvals', { timeout: 15000 });
    await idle(page);
    r.check('picking a role then returns to the deep link (/approvals)', new URL(page.url()).pathname === '/approvals');

    const second = await context.newPage();
    watch(second, 'email-tab2');
    await pinClock(second);
    await second.setViewport({ width: 1440, height: 900 });
    await second.goto(`${live.base}/dashboard`, { waitUntil: 'networkidle0' });
    await idle(second);
    r.check('a second tab in the same browser is already confirmed and signed in', new URL(second.url()).pathname === '/dashboard' && Boolean(await second.$('[data-testid="role-switcher"]')));
    await second.close();

    await page.bringToFront();
    await page.click('[data-testid="profile-menu"]');
    await page.waitForSelector('[data-testid="sign-out"]');
    await sleep(200);
    await page.click('[data-testid="sign-out"]');
    await page.waitForFunction(() => location.pathname === '/login', { timeout: 15000 });
    await page.waitForSelector('[data-testid="work-email"]', { timeout: 15000 });
    r.check('signing out ends the email confirmation too (back to step 1)', Boolean(await page.$('[data-testid="work-email"]')));
    r.check('the cookie is gone', !(await context.cookies()).some((c) => c.name === '__Host-leavedesk-email'));
    r.check('the server forgot it', authStore.sizes().sessions === 0);
    await context.close();
  }

  r.section('A confirmation that runs out while the demo is open');
  {
    const { context, page } = await newPage('lapse', { width: 1366, height: 860 });
    await page.goto(`${live.base}/login`, { waitUntil: 'networkidle0' });
    await confirmEmail(page);
    await page.click('[data-testid="login-employee"]');
    await page.waitForFunction(() => location.pathname === '/dashboard', { timeout: 15000 });
    await idle(page);
    // Remove the cookie behind the app's back (as if it had expired), then use the app.
    const cookie = (await context.cookies()).find((c) => c.name === '__Host-leavedesk-email');
    await context.deleteCookie(cookie);
    // Move inside the app (no reload), so the next data request is the one that finds out.
    await page.evaluate(() => {
      const link = [...document.querySelectorAll('a[href="/my-leaves"]')].find((a) => a.getClientRects().length > 0);
      link?.click();
    });
    await page.waitForSelector('[data-testid="work-email"]', { timeout: 15000 });
    r.check('the app goes back to the email step instead of showing errors', new URL(page.url()).pathname === '/login');
    r.check('it says the confirmation ran out', /ran out/.test(await text(page, '[data-testid="email-lapsed"]')));
    await context.close();
  }

  for (const [name, viewport, theme] of [
    ['phone', { width: 390, height: 844, isMobile: true, hasTouch: true }, 'dark'],
    ['tablet', { width: 820, height: 1180 }, 'light'],
    ['desktop', { width: 1440, height: 900 }, 'light'],
  ]) {
    r.section(`Shared-data notice, ${name} (${viewport.width}px, ${theme} mode)`);
    const { context, page } = await newPage(name, viewport);
    await page.evaluateOnNewDocument((value) => localStorage.setItem('leavedesk:theme', value), theme);
    await page.goto(`${live.base}/login`, { waitUntil: 'networkidle0' });
    await page.waitForSelector('[data-testid="work-email"]');
    r.check('sign-in page shows the notice', await visible(page, '[data-testid="shared-demo-notice"]'));
    const loginIssues = await axeBlocking(page);
    r.check('axe: no serious or critical issues on the sign-in page with the notice and the email step', loginIssues.length === 0, JSON.stringify(loginIssues));
    const notice = await text(page, '[data-testid="shared-demo-notice"]');
    r.check(
      'it says the data is shared, resets daily, the email is only for the code, and not to enter real personal information',
      /shared/i.test(notice) && /resets every day/i.test(notice) && /work email is only used to send your sign-in code/i.test(notice) && /real personal information/i.test(notice),
      notice,
    );
    const loginOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    r.check('no sideways scrolling on the email step', loginOverflow <= 0, `${loginOverflow}px`);
    if (name === 'phone') {
      const address = nextAddress();
      await page.screenshot({ path: '/tmp/ld-email-step-phone-dark.png' });
      await fill(page, '[data-testid="work-email"]', address);
      await page.click('[data-testid="send-code"]');
      await page.waitForSelector('[data-testid="email-code"]');
      await page.screenshot({ path: '/tmp/ld-code-step-phone-dark.png' });
      const codeIssues = await axeBlocking(page);
      r.check('axe: the code step on a phone in dark mode', codeIssues.length === 0, JSON.stringify(codeIssues));
      await fill(page, '[data-testid="email-code"]', mailer.last(address).code);
      await page.click('[data-testid="verify-code"]');
      await page.waitForSelector('[data-testid="login-employee"]', { timeout: 15000 });
    } else {
      if (name === 'desktop') await page.screenshot({ path: '/tmp/ld-email-step-desktop-light.png' });
      await confirmEmail(page);
      if (name === 'desktop') await page.screenshot({ path: '/tmp/ld-roles-after-email-desktop-light.png' });
    }
    await page.click('[data-testid="login-employee"]');
    await page.waitForFunction(() => location.pathname === '/dashboard', { timeout: 15000 });
    await idle(page);
    for (const route of ['/dashboard', '/apply', '/my-leaves', '/calendar', '/holidays']) {
      if (route !== '/dashboard') {
        await page.goto(`${live.base}${route}`, { waitUntil: 'networkidle0' });
        await idle(page);
      }
      r.check(`${route}: banner visible`, await visible(page, '[data-testid="shared-demo-banner"]'));
    }
    const bannerIssues = await axeBlocking(page);
    r.check('axe: no serious or critical issues with the banner', bannerIssues.length === 0, JSON.stringify(bannerIssues));
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    r.check('no sideways scrolling with the banner', overflow <= 0, `${overflow}px`);
    await page.goto(`${live.base}/apply`, { waitUntil: 'networkidle0' });
    await idle(page);
    const hint = await page.$eval('[data-testid="reason"]', (el) => {
      const ids = (el.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean);
      return ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
    });
    r.check('the leave reason hint warns that everyone can see it', /everyone can see this/i.test(hint), hint);
    const attachmentHint = await text(page, '[data-testid="attachment-hint"]');
    r.check('the attachment hint says to use a sample file (no medical example)', /Use a sample file/.test(attachmentHint) && !/medical/i.test(attachmentHint), attachmentHint);
    if (name === 'desktop') {
      await page.click('[data-testid="shared-demo-banner"] button');
      await page.goto(`${live.base}/holidays`, { waitUntil: 'networkidle0' });
      await idle(page);
      r.check('hiding the banner lasts for this tab', !(await visible(page, '[data-testid="shared-demo-banner"]')));
      const other = await context.newPage();
      watch(other, `${name}-tab2`);
      await pinClock(other);
      await other.setViewport(viewport);
      await other.goto(`${live.base}/dashboard`, { waitUntil: 'networkidle0' });
      await idle(other);
      r.check('a new tab shows the banner again', await visible(other, '[data-testid="shared-demo-banner"]'));
      // Background tabs don't run the layout work that clicks wait for: bring the first tab back.
      await page.bringToFront();
      await page.click('[data-testid="profile-menu"]');
      await sleep(200);
      r.check('no "Reset demo data" menu item on the shared demo', !(await page.$('::-p-text(Reset demo data)')));
      await page.keyboard.press('Escape');
    }
    await context.close();
  }

  r.section('Two tabs, two roles, one shared copy of the data');
  const { context, page: employee } = await newPage('employee', { width: 1366, height: 860 });
  await employee.goto(`${live.base}/login`, { waitUntil: 'networkidle0' });
  await confirmEmail(employee);
  await employee.click('[data-testid="login-employee"]');
  await employee.waitForFunction(() => location.pathname === '/dashboard', { timeout: 15000 });
  await idle(employee);
  await employee.goto(`${live.base}/apply`, { waitUntil: 'networkidle0' });
  await idle(employee);
  await employee.click('[data-testid="type-casual"]');
  for (const sel of ['[data-testid="from-date"]', '[data-testid="to-date"]']) {
    await employee.$eval(
      sel,
      (el, value) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      },
      '2026-12-08',
    );
  }
  await employee.type('[data-testid="reason"]', 'Shared demo check, no real data');
  await sleep(300);
  await employee.click('[data-testid="submit-leave"]');
  await employee.waitForFunction(() => location.pathname === '/my-leaves', { timeout: 15000 }).catch(() => {});
  const openId = new URL(employee.url()).searchParams.get('open');
  r.check('the employee applies for leave', Boolean(openId), employee.url());
  const stored = store.peek();
  r.check('the request is in the shared (server) copy', Boolean(stored?.db?.leaves.some((leave) => leave.id === openId)));
  r.check('nothing is kept in the browser\'s localStorage', (await employee.evaluate(() => localStorage.getItem('leavedesk:db'))) === null);

  const manager = await context.newPage();
  watch(manager, 'manager');
  await pinClock(manager);
  await manager.setViewport({ width: 1366, height: 860 });
  await manager.goto(`${live.base}/dashboard`, { waitUntil: 'networkidle0' });
  await idle(manager);
  r.check('a new tab starts signed in as the last role', (await text(manager, '[data-testid="role-switcher"]')).includes('Employee'));
  await manager.click('[data-testid="role-switcher"]');
  await manager.waitForSelector('[data-testid="role-option-manager"]');
  await manager.click('[data-testid="role-option-manager"]');
  await manager.waitForFunction(() => JSON.parse(sessionStorage.getItem('leavedesk:http-session') ?? 'null')?.role === 'manager', { timeout: 15000 });
  await manager.goto(`${live.base}/approvals`, { waitUntil: 'networkidle0' });
  await idle(manager);
  const card = await manager.$(`[data-testid="approval-card"][data-request-id="${openId}"]`);
  r.check('the manager tab sees the request', Boolean(card));
  if (card) {
    await (await card.$('[data-testid="approve-button"]')).click();
    await manager.waitForSelector('[data-testid="decision-modal"][open]', { timeout: 8000 });
    await sleep(350);
    await manager.click('[data-testid="confirm-decision"]');
    await manager
      .waitForFunction((id) => !document.querySelector(`[data-testid="approval-card"][data-request-id="${id}"]`), { timeout: 10000 }, openId)
      .catch(() => {});
  }
  r.check('the approval is saved in the shared copy', store.peek()?.db?.leaves.find((leave) => leave.id === openId)?.status === 'approved');
  await employee.bringToFront();
  await employee.reload({ waitUntil: 'networkidle0' });
  await idle(employee);
  r.check('the employee tab is still the employee', (await text(employee, '[data-testid="role-switcher"]')).includes('Employee'));
  await context.close();

  r.section('Database down: a clear message, not a blank page');
  {
    const { context: c, page } = await newPage('down-fresh', { width: 390, height: 844, isMobile: true, hasTouch: true });
    await page.goto(`${broken.base}/login`, { waitUntil: 'networkidle0' });
    await sleep(300);
    r.check('sign-in page still renders with the notice and the email step', (await visible(page, '[data-testid="shared-demo-notice"]')) && Boolean(await page.$('[data-testid="work-email"]')));
    await confirmEmail(page, downMailer).catch(() => {});
    await page.waitForFunction(() => /can.t be reached right now/i.test(document.body.textContent ?? ''), { timeout: 15000 }).catch(() => {});
    const body = await text(page, 'body');
    r.check('after the email check, the role list says the data can\'t be reached, with a retry', /can.t be reached right now/i.test(body) && Boolean(await page.$('::-p-text(Try again)')), body.slice(0, 200));
    const blocking = await axeBlocking(page);
    r.check('axe: no serious or critical issues on the offline sign-in page', blocking.length === 0, JSON.stringify(blocking));
    await c.close();
  }
  {
    const { context: c, page } = await newPage('down-deep', { width: 390, height: 844, isMobile: true, hasTouch: true });
    await page.goto(`${broken.base}/approvals`, { waitUntil: 'networkidle0' });
    await sleep(300);
    r.check('a signed-out deep link still reaches the sign-in page', new URL(page.url()).pathname === '/login', page.url());
    await c.close();
  }
  {
    const { context: c2, page: signedIn } = await newPage('down-signed-in', { width: 1440, height: 900 });
    // Confirm the email and pick a role on the down server's origin (another port has its own storage),
    // then open the app: the role is remembered, but the data can't be loaded.
    await signedIn.goto(`${broken.base}/login`, { waitUntil: 'networkidle0' });
    await confirmEmail(signedIn, downMailer).catch(() => {});
    await signedIn.evaluate(() => {
      sessionStorage.setItem('leavedesk:http-session', JSON.stringify({ userId: 'emp-016', role: 'hr' }));
    });
    await signedIn.goto(`${broken.base}/dashboard`, { waitUntil: 'networkidle0' });
    await sleep(300);
    r.check('a signed-in tab gets the "can\'t reach its data" screen with Try again', Boolean(await signedIn.$('[data-testid="app-unavailable"]')) && Boolean(await signedIn.$('::-p-text(Try again)')));
    r.check('the screen explains it may be starting up or paused', /starting up, paused/i.test(await text(signedIn, '[data-testid="app-unavailable"]')));
    const offlineBlocking = await axeBlocking(signedIn);
    r.check('axe: no serious or critical issues on the "can\'t reach its data" screen', offlineBlocking.length === 0, JSON.stringify(offlineBlocking));
    await signedIn.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
    await signedIn.evaluate(() => {
      localStorage.setItem('leavedesk:theme', 'light');
    });
    await signedIn.reload({ waitUntil: 'networkidle0' });
    await sleep(300);
    const lightBlocking = await axeBlocking(signedIn);
    r.check('axe: the same screen in light mode', lightBlocking.length === 0, JSON.stringify(lightBlocking));
    await c2.close();
  }

  r.check('no console errors or page errors (expected 401/422/503 answers aside)', problems.length === 0, problems.slice(0, 3).join(' | '));
} finally {
  await browser.close();
  live.server.close();
  broken.server.close();
}

console.log(`\n${r.passed} passed, ${r.failures.length} failed`);
if (r.failures.length) {
  for (const failure of r.failures) console.log(`  - ${failure}`);
  process.exit(1);
}
