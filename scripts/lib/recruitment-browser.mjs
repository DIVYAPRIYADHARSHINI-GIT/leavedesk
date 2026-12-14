// Real Chrome and axe checks, pointed only at the owned loopback sandbox.
import { mkdir, mkdtemp, readdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import puppeteer from 'puppeteer-core';
import { findChrome, pinClock, ROOT } from './harness.mjs';
import { startLocalRecruitment } from './recruitment-local.mjs';

const START = '2026-12-14T03:30:00.000Z';
const OUTPUT = join(ROOT, 'docs', 'screenshots', 'recruitment');
const sel = (id) => `[data-testid="${id}"]`;
const click = async (page, id) => {
  await page.waitForSelector(`${sel(id)}:not(:disabled)`, { visible: true });
  await page.click(sel(id));
};

async function fill(page, id, text) {
  const input = await page.waitForSelector(sel(id), { visible: true });
  await input.evaluate((el, value) => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, text);
  await input.dispose();
}

async function heading(page, pattern) {
  await page.waitForFunction((source) => [...document.querySelectorAll('h1,h2,h3')].some((el) => el.getClientRects().length && new RegExp(source, 'i').test(el.textContent)), {}, pattern);
}

async function login(page, id) {
  await page.waitForSelector(`${sel('demo-account')} option[value="${id}"]`);
  await page.select(sel('demo-account'), id);
  // The API response is the fake inbox; never write its code to the test log or a screenshot.
  const issued = page.waitForResponse((response) => response.url().endsWith('/auth/code') && response.request().method() === 'POST' && response.ok());
  await click(page, 'request-code');
  const { demoCode } = await (await issued).json();
  await fill(page, 'demo-display-name', 'Browser Tester');
  await fill(page, 'demo-code-input', demoCode);
  await click(page, 'demo-acknowledge');
  await click(page, 'verify-code');
  await heading(page, 'interviews|recruitment access');
}

async function verifyAxe(page, r, label) {
  const filename = createRequire(import.meta.url).resolve('axe-core/axe.min.js');
  if (!(await page.evaluate(() => Boolean(globalThis.axe)))) await page.addScriptTag({ content: await readFile(filename, 'utf8') });
  const violations = await page.evaluate(async () => {
    const report = await globalThis.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'best-practice'] } });
    return report.violations.map((issue) => `${issue.id}: ${issue.nodes.map((node) => node.target.join(' ')).join(', ')}`);
  });
  r.check(`axe: ${label}`, !violations.length, violations.join('; '));
}

async function screenshot(page, name, fullPage = true) {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(OUTPUT, `${name}.png`), fullPage });
}

async function checkManualSharing(browser, page, r) {
  const calls = [];
  const watch = (request) => { if (new URL(request.url()).pathname.startsWith('/local-api/')) calls.push(request.method()); };
  page.on('request', watch);
  try {
    await click(page, 'manual-copy-invitation');
    await page.waitForSelector(`dialog[open] ${sel('manual-invitation-text')}`, { visible: true });
    const draft = await page.$eval(sel('manual-invitation-text'), (el) => el.value);
    r.check('copy dialog previews the invitation without an address or internal note',
      draft.includes('[Demo] Interview invitation - QA Engineer') && draft.includes('Asia/Singapore') &&
      !draft.includes('riley@candidates.example') && !draft.includes('Fictional internal note'));
    await screenshot(page, 'manual-invitation-desktop-light', false);
    await verifyAxe(page, r, 'manual invitation dialog, desktop light');

    // Capture the intended browser clipboard write without altering the workstation clipboard.
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async (value) => { window.recruitmentCopiedText = value; },
    } }));
    await click(page, 'manual-copy-text');
    await page.waitForFunction(() => document.querySelector('[data-testid="manual-copy-status"]')?.textContent.includes('Invitation copied'));
    r.check('Copy text writes exactly the preview to the clipboard API', await page.evaluate((value) => window.recruitmentCopiedText === value, draft));

    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async () => { throw new Error('Clipboard blocked for the test'); },
    } }));
    await click(page, 'manual-copy-text');
    await page.waitForFunction(() => document.querySelector('[data-testid="manual-copy-status"]')?.textContent.includes('text is selected'));
    r.check('blocked clipboard gives a selected-text fallback', await page.$eval(sel('manual-invitation-text'),
      (el) => el === document.activeElement && el.selectionStart === 0 && el.selectionEnd === el.value.length));

    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.activeElement?.getAttribute('data-testid') === 'manual-copy-invitation');
    r.check('Escape returns focus to Copy invitation', (await page.$('dialog[open]')) === null);

    const downloadPath = await mkdtemp(join(ROOT, '.ld-hr', 'interview-file-test-'));
    const cdp = await browser.target().createCDPSession();
    let downloaded = '';
    try {
      await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath });
      await click(page, 'manual-calendar-download');
      for (let i = 0; i < 80 && !downloaded; i += 1) {
        const file = (await readdir(downloadPath)).find((name) => /^leavedesk-interview-[a-f0-9]+\.ics$/.test(name));
        if (file) downloaded = await readFile(join(downloadPath, file), 'utf8');
        else await wait(50);
      }
    } finally { await cdp.detach(); }
    r.check('Chrome downloaded an iCalendar file with the booked times in UTC',
      downloaded.startsWith('BEGIN:VCALENDAR\r\n') && downloaded.includes('DTSTART:20261214T063000Z\r\nDTEND:20261214T070000Z') && downloaded.endsWith('END:VCALENDAR\r\n'));
    r.check('the calendar file has no attendee, organizer, alarm, email or private note',
      !!downloaded && !/^(?:ATTENDEE|ORGANIZER|METHOD)[:;]|VALARM|riley@candidates\.example|Fictional internal note/m.test(downloaded));
    r.check('copy and calendar download make no recruitment API call', calls.length === 0);
  } finally { page.off('request', watch); }
}

export async function checkRecruitmentBrowser(r) {
  let clock = START;
  const app = await startLocalRecruitment({ port: 0, test: true, now: () => new Date(clock), tickMs: 50 });
  let browser;
  const errors = [];
  try {
    const chrome = findChrome();
    if (!chrome) throw new Error('Chrome is required for the recruitment browser tests.');
    browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox'] });
    await mkdir(OUTPUT, { recursive: true });
    const page = await browser.newPage();
    page.on('pageerror', () => errors.push('uncaught page error'));
    page.on('console', (msg) => { if (msg.type() === 'error') errors.push('console error'); });
    await page.setRequestInterception(true);
    page.on('request', (request) => {
      if (request.url().startsWith(`${app.base}/`) || /^(data|blob):/.test(request.url())) void request.continue();
      else { errors.push('unexpected request outside the local preview'); void request.abort(); }
    });
    await page.setViewport({ width: 1440, height: 920 });
    await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: 'light' }]);
    await pinClock(page, START);
    r.section('Recruitment in Chrome');
    await page.goto(`${app.base}/recruitment.html`, { waitUntil: 'networkidle0' });
    await verifyAxe(page, r, 'signed-out screen, desktop light');
    await login(page, 'hr-mira');
    await page.waitForFunction(() => document.body.textContent.includes('Anika Desai'));
    r.check('HR sign-in opens the Interviews page with fictional records', (await page.title()).includes('LeaveDesk'));
    await screenshot(page, 'interviews-desktop-light');
    await verifyAxe(page, r, 'interview list, desktop light');
    await fill(page, 'interview-search', 'Anika');
    await page.waitForFunction(() => document.body.textContent.includes('Anika Desai') && !document.body.textContent.includes('Rehan Bose'));
    r.check('search narrows the authorized list', true);
    await fill(page, 'interview-search', '');
    await click(page, 'period-past');
    await page.waitForFunction(() => document.querySelector('[data-testid="interview-rows"]')?.textContent.includes('Leena Roy'));
    r.check('Past shows completed interviews separately', true);
    await click(page, 'period-upcoming');
    await click(page, 'schedule-interview');
    await heading(page, 'schedule interview');
    await screenshot(page, 'schedule-desktop-light');
    await verifyAxe(page, r, 'schedule form, desktop light');
    await page.waitForSelector(`${sel('save-interview')}:not(:disabled)`);
    await page.focus(sel('save-interview'));
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.activeElement?.id === 'field-candidateName');
    r.check('keyboard submission moves focus to the first invalid field', true);
    r.check('the form defaults to Asia/Kolkata', (await page.$eval(sel('field-timeZone'), (input) => input.value)) === 'Asia/Kolkata');
    await fill(page, 'field-candidateName', 'Riley Fiction');
    await fill(page, 'field-candidateEmail', 'riley@candidates.example');
    await fill(page, 'field-position', 'QA Engineer');
    await fill(page, 'field-round', 'Systems panel');
    await fill(page, 'field-date', '2026-12-14');
    await fill(page, 'field-time', '14:30');
    await fill(page, 'field-timeZone', 'Asia/Singapore');
    await fill(page, 'field-durationMinutes', '30');
    await page.click(`${sel('interviewer-option')}[value="panel-ishan"]`);
    await fill(page, 'field-location', 'https://meet.brightline.example/sandbox');
    await fill(page, 'field-notes', 'Fictional internal note');
    const saved = page.waitForResponse((response) => response.url().endsWith('/interviews') && response.request().method() === 'POST');
    await click(page, 'save-interview');
    const savedResponse = await saved;
    r.check('the form submits an interview to the local backend', savedResponse.status() === 201, String(savedResponse.status()));
    if (!savedResponse.ok()) throw new Error('Browser booking was refused.');
    const booked = await savedResponse.json();
    r.check('the selected interview time zone is interpreted correctly', booked.timeZone === 'Asia/Singapore' && booked.startsAt === '2026-12-14T06:30:00.000Z');
    await page.waitForSelector(sel('management-detail'));
    r.check('details show the original time zone as well as IST', (await page.$eval(sel('interview-detail'), (el) => el.textContent)).includes('in Asia/Singapore'));
    await screenshot(page, 'details-desktop-light');
    await verifyAxe(page, r, 'interview details, desktop light');
    await checkManualSharing(browser, page, r);
    await click(page, 'nav-calendar');
    await heading(page, 'interview calendar');
    await page.waitForFunction(() => document.body.textContent.includes('December 2026'));
    await page.focus(`${sel('calendar-day')}[data-day="2026-12-14"]`);
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => document.activeElement?.dataset.day === '2026-12-15');
    r.check('calendar arrow keys move focus and select the date', await page.$eval(`${sel('calendar-day')}[data-day="2026-12-15"]`, (el) => el.getAttribute('aria-pressed') === 'true'));
    await screenshot(page, 'calendar-desktop-light');
    await verifyAxe(page, r, 'interview calendar, desktop light');
    await click(page, 'theme-toggle');
    await page.waitForFunction(() => document.documentElement.classList.contains('dark'));
    await verifyAxe(page, r, 'interview calendar, desktop dark');
    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await page.waitForSelector(sel('interview-calendar'));
    await screenshot(page, 'calendar-mobile-dark');
    await verifyAxe(page, r, 'interview calendar, mobile dark');
    r.check('mobile calendar has no sideways overflow', await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
    await click(page, 'nav-interviews');
    await heading(page, '^interviews$');
    await page.waitForFunction(() => document.body.textContent.includes('Riley Fiction'));
    await screenshot(page, 'interviews-mobile-dark');
    await verifyAxe(page, r, 'interview list, mobile dark');
    r.check('mobile interviews have no sideways overflow', await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
    await click(page, 'theme-toggle');
    await verifyAxe(page, r, 'interview list, mobile light');
    await click(page, 'theme-toggle');
    await click(page, 'schedule-interview');
    await page.waitForSelector(sel('interview-form'));
    await screenshot(page, 'schedule-mobile-dark');
    await verifyAxe(page, r, 'schedule form, mobile dark');
    r.check('mobile form has no sideways overflow', await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
    await click(page, 'back-from-form');
    await page.waitForFunction(() => document.querySelector('[data-testid="interview-rows"]')?.textContent.includes('Riley Fiction'));
    await page.click(`${sel('interview-open')}[aria-label*="Riley Fiction"]`);
    await click(page, 'manual-copy-invitation');
    await page.waitForSelector('dialog[open]', { visible: true });
    r.check('manual invitation dialog fits the mobile viewport', await page.$eval('dialog[open]', (el) => {
      const { left, right, top, bottom } = el.getBoundingClientRect();
      return left >= 0 && right <= window.innerWidth && top >= 0 && bottom <= window.innerHeight;
    }));
    await screenshot(page, 'manual-invitation-mobile-dark', false);
    await verifyAxe(page, r, 'manual invitation dialog, mobile dark');
    await page.keyboard.press('Escape');
    await page.waitForSelector('dialog[open]', { hidden: true });
    await click(page, 'cancel-interview');
    await page.waitForSelector('dialog[open]');
    await verifyAxe(page, r, 'cancellation confirmation, mobile dark');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.activeElement?.getAttribute('data-testid') === 'cancel-interview');
    r.check('Escape closes confirmation and returns focus without cancelling', (await page.$('dialog[open]')) === null);
    await click(page, 'sign-out');
    await login(page, 'panel-ishan');
    await page.waitForFunction(() => document.querySelector('[data-testid="interview-rows"]')?.textContent.includes('Riley Fiction'));
    await page.click(`${sel('interview-open')}[aria-label*="Riley Fiction"]`);
    await page.waitForSelector(sel('interview-detail'));
    r.check('interviewer UI hides the HR calendar, manual sharing and management-only fields',
      (await page.$(`${sel('management-detail')}, ${sel('nav-calendar')}, ${sel('edit-interview')}, ${sel('manual-interview-sharing')}`)) === null);
    await verifyAxe(page, r, 'assigned interview details, mobile dark');
    r.check('the sandbox browser had no unexpected errors or network requests', errors.length === 0, errors.join(', '));
    await browser.close();
    browser = null;

    // Only the standalone backend and its timer remain. No browser or request triggers this send.
    const query = () => app.pool.query("SELECT status FROM recruitment_local.jobs WHERE interview_id=$1 AND kind='reminder'", [booked.id]);
    r.check('the reminder is pending before the browser closes', (await query()).rows.some((row) => row.status === 'pending'));
    clock = '2026-12-14T05:30:00.000Z';
    let backgroundSent = false;
    for (let i = 0; i < 80; i += 1) {
      const jobs = (await query()).rows;
      if (jobs.length === 2 && jobs.every((job) => job.status === 'accepted')) { backgroundSent = true; break; }
      await wait(50);
    }
    r.check('the backend timer processes both reminder jobs with Chrome closed', backgroundSent);
  } finally {
    await browser?.close();
    await app.close();
  }
}
