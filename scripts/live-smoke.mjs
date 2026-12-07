// Live smoke check of the deployed site at the REAL current time (no pinned clock), the way a visitor
// sees it today: fresh browser, sign in with each role card, open the main pages, reload a deep link,
// apply for leave and see it in the manager's queue. Fails on any console error.
//
//   BASE_URL=https://leavedesk-mu.vercel.app node scripts/live-smoke.mjs
//
// On the shared demo (with a database) the request it creates and approves is written to the data
// every visitor sees, until the next daily reset. The reason text says it came from this check.
//
// The shared demo asks for a work email and an emailed code before the role cards. That step can't be
// automated, so it needs LEAVEDESK_EMAIL: the check asks for one code, you type it in this terminal,
// and the confirmation (a cookie) is then reused for the rest of the run.
//
//   LEAVEDESK_EMAIL=you@company.com BASE_URL=https://leavedesk-mu.vercel.app node scripts/live-smoke.mjs

import { createInterface } from 'node:readline/promises';
import puppeteer from 'puppeteer-core';
import { createReporter, findChrome, sleep } from './lib/harness.mjs';

const BASE = (process.env.BASE_URL ?? '').replace(/\/+$/, '');
if (!BASE) {
  console.error('Set BASE_URL to the deployed site, e.g. BASE_URL=https://leavedesk-mu.vercel.app');
  process.exit(1);
}

const r = createReporter();
const problems = [];
const watch = (page, label) => {
  // Before the email step, the shared demo's API answers 401 to the sign-in checks; Chrome logs those as
  // resource errors. Anything else counts.
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    if (/Failed to load resource: the server responded with a status of 401/.test(msg.text())) return;
    problems.push(`${label}: ${msg.text()}`);
  });
  page.on('pageerror', (err) => problems.push(`${label}: ${err.message}`));
};
const idle = (page) => page.waitForFunction(() => !document.querySelector('[data-testid="loading"]'), { timeout: 15000 }).catch(() => {});
const text = (page, sel) => page.$eval(sel, (el) => el.textContent?.trim() ?? '').catch(() => '');

const browser = await puppeteer.launch({ executablePath: findChrome(), headless: true, args: ['--no-sandbox'] });

// The shared demo answers /api/health with JSON; the browser-only build serves the app page there.
const isShared = (await fetch(`${BASE}/api/health`).then((res) => res.text()).catch(() => '')).trimStart().startsWith('{');
let emailCookie = null;

/** On the sign-in page of the shared demo: the work-email step, once per run (then the cookie is reused). */
async function passEmailStep(page, context) {
  if (!isShared) return;
  if (emailCookie) {
    await context.setCookie(emailCookie);
    return;
  }
  const address = process.env.LEAVEDESK_EMAIL?.trim();
  if (!address) {
    console.error('\nThis is the shared demo: set LEAVEDESK_EMAIL to a work address you can read, and type the emailed code when asked.');
    process.exit(1);
  }
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('[data-testid="work-email"]', { timeout: 15000 });
  await page.type('[data-testid="work-email"]', address);
  await page.click('[data-testid="send-code"]');
  await page.waitForSelector('[data-testid="email-code"], [data-testid="email-verification-error"], [data-testid="field-error"]', { timeout: 20000 });
  if (!(await page.$('[data-testid="email-code"]'))) {
    r.check('the work-email step sends a code', false, await text(page, '[data-testid="email-verification"]'));
    throw new Error('No code was sent.');
  }
  r.check('the work-email step sends a code', true);
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  const code = (await prompt.question('Type the 6-digit code from the email: ')).replace(/\D/g, '');
  prompt.close();
  await page.type('[data-testid="email-code"]', code);
  await page.click('[data-testid="verify-code"]');
  await page.waitForSelector('[data-testid="login-employee"]', { timeout: 20000 });
  r.check('the emailed code confirms the work email', Boolean(await page.$('[data-testid="email-confirmed"]')));
  emailCookie = (await context.cookies()).find((cookie) => cookie.name === '__Host-leavedesk-email') ?? null;
  r.check('the confirmation is an HttpOnly cookie', Boolean(emailCookie?.httpOnly));
}

try {
  r.section(`Sign-in on ${BASE}`);
  for (const role of ['employee', 'manager', 'hr']) {
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    watch(page, role);
    await page.setViewport({ width: 1366, height: 860 });
    const started = Date.now();
    await passEmailStep(page, context);
    await page.goto(`${BASE}/dashboard`, { waitUntil: 'networkidle0' });
    r.check(`${role}: a signed-out visit to /dashboard goes to the sign-in page`, new URL(page.url()).pathname === '/login', page.url());
    await page.waitForSelector(`[data-testid="login-${role}"]`, { timeout: 15000 });
    await page.click(`[data-testid="login-${role}"]`);
    await page.waitForFunction(() => location.pathname === '/dashboard', { timeout: 15000 });
    await idle(page);
    const switcher = await text(page, '[data-testid="role-switcher"]');
    r.check(`${role}: role card signs in without a password (${Date.now() - started} ms)`, switcher.length > 0, switcher);
    const routes = { employee: ['/apply', '/my-leaves', '/calendar', '/holidays'], manager: ['/approvals', '/calendar?view=week'], hr: ['/employees', '/reports', '/holidays'] }[role];
    for (const route of routes) {
      await page.goto(`${BASE}${route}`, { waitUntil: 'networkidle0' });
      await idle(page);
      const h1 = await text(page, 'main h1');
      r.check(`${role}: ${route} opens after a full reload ("${h1}")`, h1.length > 0 && !/not found|isn't available/i.test(h1), h1);
    }
    await context.close();
  }

  r.section('Main flow at today\'s real date');
  const context = await browser.createBrowserContext();
  const employee = await context.newPage();
  watch(employee, 'employee-flow');
  await employee.setViewport({ width: 1366, height: 860 });
  await passEmailStep(employee, context);
  await employee.goto(`${BASE}/login`, { waitUntil: 'networkidle0' });
  await employee.waitForSelector('[data-testid="login-employee"]', { timeout: 15000 });
  await employee.click('[data-testid="login-employee"]');
  await employee.waitForFunction(() => location.pathname === '/dashboard');
  await idle(employee);
  const casual = await text(employee, '[data-testid="balance-casual-available"]');
  r.check('balance cards show a casual leave balance', /^\d+(\.5)?$/.test(casual), casual);

  // A Monday at least 10 days ahead. On shared data that day may already be taken (by the sample data
  // or an earlier run), so later Mondays are tried until the form has no blocking error.
  await employee.goto(`${BASE}/apply`, { waitUntil: 'networkidle0' });
  await idle(employee);
  const mondays = await employee.evaluate(() => {
    const d = new Date();
    d.setDate(d.getDate() + 10);
    while (d.getDay() !== 1) d.setDate(d.getDate() + 1);
    const p = (n) => String(n).padStart(2, '0');
    const days = [];
    for (let i = 0; i < 8; i += 1, d.setDate(d.getDate() + 7)) days.push(`${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`);
    return days;
  });
  await employee.click('[data-testid="type-casual"]');
  await employee.type('[data-testid="reason"]', 'Automated smoke check (test data)');
  let day = mondays[0];
  let summary = '';
  for (const candidate of mondays) {
    day = candidate;
    for (const sel of ['[data-testid="from-date"]', '[data-testid="to-date"]']) {
      await employee.$eval(
        sel,
        (el, value) => {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value);
          el.dispatchEvent(new Event('input', { bubbles: true }));
        },
        day,
      );
    }
    await employee.click('[data-testid="duration-first"]').catch(() => {});
    await sleep(400);
    summary = await text(employee, '[data-testid="summary-days"]');
    if (!(await employee.$('[data-testid="blocking-errors"]'))) break;
  }
  r.check(`live summary counts a first-half day on ${day} as 0.5`, summary === '0.5', summary);
  const blocking = await employee.$('[data-testid="blocking-errors"]');
  if (blocking) r.check('no blocking validation errors', false, await text(employee, '[data-testid="blocking-errors"]'));
  await employee.click('[data-testid="submit-leave"]');
  await employee.waitForFunction(() => location.pathname === '/my-leaves', { timeout: 15000 }).catch(() => {});
  const openId = new URL(employee.url()).searchParams.get('open');
  r.check('request submitted and opened in My leaves', Boolean(openId), employee.url());

  // Same browser profile, new tab: the manager sees it (the data is shared, the tab's role is not).
  const manager = await context.newPage();
  watch(manager, 'manager-flow');
  await manager.setViewport({ width: 1366, height: 860 });
  await manager.goto(`${BASE}/dashboard`, { waitUntil: 'networkidle0' });
  await idle(manager);
  await manager.click('[data-testid="role-switcher"]');
  await manager.waitForSelector('[data-testid="role-option-manager"]');
  await manager.click('[data-testid="role-option-manager"]');
  // The browser-only build keeps the tab's role in leavedesk:session; the shared demo in leavedesk:http-session.
  await manager.waitForFunction(
    () =>
      ['leavedesk:session', 'leavedesk:http-session'].some(
        (key) => JSON.parse(sessionStorage.getItem(key) ?? 'null')?.role === 'manager',
      ),
    { timeout: 15000 },
  );
  await manager.goto(`${BASE}/approvals`, { waitUntil: 'networkidle0' });
  await idle(manager);
  const card = openId ? await manager.$(`[data-testid="approval-card"][data-request-id="${openId}"]`) : null;
  r.check('the manager sees the new request in Approvals', Boolean(card), openId ?? 'no id');
  if (card) {
    await (await card.$('[data-testid="approve-button"]')).click();
    await manager.waitForSelector('[data-testid="decision-modal"][open]', { timeout: 8000 });
    await sleep(300);
    await manager.click('[data-testid="confirm-decision"]');
    await manager.waitForFunction((id) => !document.querySelector(`[data-testid="approval-card"][data-request-id="${id}"]`), { timeout: 10000 }, openId).catch(() => {});
    r.check('approving removes it from the queue', (await manager.$(`[data-testid="approval-card"][data-request-id="${openId}"]`)) === null);
  }
  await employee.bringToFront();
  await employee.goto(`${BASE}/my-leaves?open=${openId}`, { waitUntil: 'networkidle0' });
  await idle(employee);
  await employee.waitForSelector('[data-testid="leave-details"][open]', { timeout: 8000 }).catch(() => {});
  const details = await text(employee, '[data-testid="leave-details"]');
  r.check('the employee sees it as Approved', details.includes('Approved'), details.slice(0, 120));
  await context.close();

  r.check('no console errors or page errors', problems.length === 0, problems.slice(0, 3).join(' | '));
} finally {
  await browser.close();
}
console.log(`\n${r.passed} passed, ${r.failures.length} failed`);
if (r.failures.length) {
  for (const f of r.failures) console.log(`  - ${f}`);
  process.exit(1);
}
