// Exercise the built Render package on loopback only, using isolated local Postgres databases.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, readdir } from 'node:fs/promises';
import { createServer, get } from 'node:http';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import pg from 'pg';
import puppeteer from 'puppeteer-core';
import { createReporter, findChrome, pinClock, ROOT } from './lib/harness.mjs';
import { startLocalRecruitment } from './lib/recruitment-local.mjs';
import {
  hostedPreviewHandler, preparePreviewDatabase, readPreviewConfig, seedHostedPreview,
} from '../.ld-hr/hosted-preview/server.mjs';

const r = createReporter();
const bundle = new URL('../.ld-hr/hosted-preview/', import.meta.url);
const migrations = new URL('./migrations/', bundle);
const project = 'p'.repeat(20); // Fixed, synthetic, never used to connect to a provider.
const reviewerKey = randomUUID().replaceAll('-', '') + randomUUID().replaceAll('-', '');
const authorization = `Basic ${Buffer.from(`reviewer:${reviewerKey}`).toString('base64')}`;
const clock = '2026-12-14T03:30:00.000Z';
const now = () => new Date(clock);
const config = {
  HR_PREVIEW_ORIGIN: 'https://fictional-preview.onrender.com', HR_PREVIEW_REVIEW_KEY: reviewerKey,
  HR_PREVIEW_PG_PROJECT: project, HR_PREVIEW_PG_HOST: 'aws-0-test.pooler.supabase.com', HR_PREVIEW_PG_PASSWORD: 'fake-test-only',
};
const booking = {
  candidateName: 'Jordan Vale', candidateEmail: 'jordan.vale@candidates.example', position: 'Data Analyst', round: 'Case study',
  locationType: 'online', location: 'https://meet.brightline.example/case-study', notes: '',
  date: '2026-12-14', time: '15:30', durationMinutes: 30, timeZone: 'Asia/Kolkata', interviewerIds: ['panel-ishan'], reminder: false,
};

r.section('Hosted configuration');
r.check('valid preview configuration is independent of the live app', readPreviewConfig(config).project === project);
for (const settings of [
  { ...config, HR_PREVIEW_REVIEW_KEY: 'too-short' }, { ...config, HR_PREVIEW_ORIGIN: 'http://fictional-preview.onrender.com' },
  { ...config, HR_PREVIEW_PG_HOST: 'non-supabase.example' }, { ...config, DATABASE_URL: 'different-setting' },
  { ...config, MAIL_RELAY_SECRET: 'not-used-in-tests' },
]) assert.throws(() => readPreviewConfig(settings));
r.check('no insecure origin, weak reviewer key, arbitrary DB host, or live variables can start it', true);
const serverBundle = await readFile(new URL('./server.mjs', bundle), 'utf8');
r.check('the hosted package contains no real Gmail, Brevo, or Apps Script send target',
  !/gmail\.googleapis\.com|api\.brevo\.com|script\.google\.com/.test(serverBundle));

const postgres = await startLocalRecruitment({ port: 0, test: true, web: false, seed: false, tickMs: 0 });
let pool;
let refused;
let server;
let browser;
try {
  const socket = postgres.pool.options.host;
  assert.ok(socket.startsWith(`${join(ROOT, '.ld-hr')}/t-`) && socket.endsWith('/sock'), 'Use the owned temporary cluster only.');
  const testDb = (database) => new pg.Pool({ host: socket, port: postgres.pool.options.port, user: 'leavedesk_sandbox',
    password: '', database, ssl: false, connectionTimeoutMillis: 1500 });
  await postgres.pool.query('CREATE DATABASE hosted_preview_fixture');
  await postgres.pool.query('CREATE DATABASE hosted_preview_refusal');
  pool = testDb('hosted_preview_fixture');
  refused = testDb('hosted_preview_refusal');
  const marker = (await readFile(new URL('../server/recruitment-preview/authorize-preview-database.sql', import.meta.url), 'utf8'))
    .replace("'NEW_PREVIEW_PROJECT_REF'", `'${project}'`);

  r.section('Database isolation');
  await assert.rejects(preparePreviewDatabase(pool, project, migrations), /explicitly approved/);
  r.check('an unmarked database is left unmodified',
    (await pool.query("SELECT to_regnamespace('recruitment_local') IS NULL AS clean")).rows[0].clean);
  await pool.query(marker);
  await assert.rejects(preparePreviewDatabase(pool, 'q'.repeat(20), migrations), /does not approve/);
  r.check('the configured project must match the marker',
    (await pool.query("SELECT to_regnamespace('recruitment_local') IS NULL AS clean")).rows[0].clean);
  await refused.query(marker);
  await refused.query('CREATE TABLE public.leavedesk_state (sentinel text)');
  await refused.query("INSERT INTO public.leavedesk_state VALUES ('fictional sentinel')");
  await assert.rejects(preparePreviewDatabase(refused, project, migrations), /explicitly approved/);
  r.check('a database containing a simulated live app table is rejected, even if marked',
    (await refused.query('SELECT sentinel FROM public.leavedesk_state')).rows[0].sentinel === 'fictional sentinel' &&
    (await refused.query("SELECT to_regnamespace('recruitment_local') IS NULL AS clean")).rows[0].clean);
  await preparePreviewDatabase(pool, project, migrations);
  await preparePreviewDatabase(pool, project, migrations);
  await seedHostedPreview(pool, now);
  await seedHostedPreview(pool, now);
  r.check('only the separate approved database is migrated, and seeding is repeatable',
    (await pool.query('SELECT name FROM recruitment_local.migrations')).rowCount === 2 &&
    (await pool.query('SELECT id FROM recruitment_local.interviews')).rowCount === 2);

  let gateway;
  server = createServer((req, res) => { void gateway(req, res).catch(() => res.writeHead(500).end('Fixture server error')); });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  gateway = await hostedPreviewHandler(pool, origin, reviewerKey, new URL('./static/', bundle), now);
  const api = '/local-api/recruitment';
  const request = (path, { method = 'GET', headers = {}, withKey = false, cookie, body } = {}) => fetch(`${origin}${path}`, {
    method, headers: { Accept: 'application/json', ...(withKey ? { Authorization: authorization } : {}),
      ...(cookie ? { Cookie: cookie } : {}), ...(body ? { 'Content-Type': 'application/json', Origin: origin } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const write = (path, cookie, body, method = 'POST', headers = {}) => request(`${api}${path}`, {
    withKey: true, method, cookie, body, headers: { 'Idempotency-Key': randomUUID(), ...headers },
  });

  r.section('Reviewer gate and fictional-only API');
  const asset = (await readdir(new URL('./static/assets/', bundle))).find((name) => name.endsWith('.js'));
  for (const path of ['/', '/recruitment.html', `/assets/${asset}`, `${api}/accounts`, `${api}/interviews`, '/api/health']) {
    assert.equal((await request(path)).status, 401);
  }
  r.check('all pages, assets and API endpoints refuse access without the reviewer key', true);
  const denied = await request('/', { headers: { Authorization: 'Basic aaa' } });
  r.check('invalid credentials fail without disclosing the page', denied.status === 401 && /Basic/.test(denied.headers.get('www-authenticate')));
  // fetch normalizes Host; use the raw client so the test actually supplies the wrong host.
  const wrongHost = await new Promise((resolve, reject) => {
    get(origin, { headers: { Host: 'wrong-host.example', Authorization: authorization } }, (res) => {
      res.resume();
      resolve(res.statusCode);
    }).once('error', reject);
  });
  r.check('an unexpected host is denied even with the reviewer key', wrongHost === 403);
  const allowed = await request('/', { withKey: true });
  r.check('authorized reviewer gets the sandbox with no cache or framing', allowed.ok && allowed.headers.get('cache-control') === 'no-store' &&
    allowed.headers.get('x-frame-options') === 'DENY');
  r.check('reviewer login does not bypass the demo role check', (await request(`${api}/interviews`, { withKey: true })).status === 401);
  r.check('the live LeaveDesk routes do not exist on the preview', (await request('/api/health', { withKey: true })).status === 404);
  const code = await (await write('/auth/code', null, { accountId: 'hr-mira' })).json();
  const verified = await write('/auth/verify', null, { challengeId: code.challengeId, code: code.demoCode,
    displayName: 'Must not store supplied display names', acknowledged: true });
  assert.equal(verified.status, 200);
  const cookie = verified.headers.get('set-cookie').split(';')[0];
  r.check('the hosted login uses a fictional name and creates no admin-alert job', (await verified.json()).account.displayName === 'Fictional reviewer' &&
    (await pool.query("SELECT id FROM recruitment_local.jobs WHERE kind = 'first_login'")).rowCount === 0);
  r.check('a cross-origin booking is rejected', (await write('/interviews', cookie, booking, 'POST', { Origin: 'https://elsewhere.example' })).status === 403);
  for (const input of [{ ...booking, candidateName: 'Custom name' }, { ...booking, notes: 'Unapproved notes' },
    { ...booking, location: 'https://company.example/unapproved' }, { ...booking, candidateEmail: 'other@candidates.example' }]) {
    assert.equal((await write('/interviews', cookie, input)).status, 422);
  }
  r.check('the server refuses custom names, addresses, notes and meeting links', (await pool.query('SELECT id FROM recruitment_local.interviews')).rowCount === 2);
  const opened = await write('/interviews', cookie, booking);
  assert.equal(opened.status, 201);
  const record = await opened.json();
  assert.equal((await write(`/interviews/${record.id}`, cookie, { input: { ...booking, notes: 'Unapproved notes' }, version: record.version }, 'PUT')).status, 422);
  r.check('the built-in candidate can be scheduled, but the same rules protect edits', record.candidateName === 'Jordan Vale');
  r.check('notifications use .example sample recipients only', (await pool.query("SELECT id FROM recruitment_local.jobs WHERE recipient NOT LIKE '%.example'")).rowCount === 0);

  r.section('Protected preview in Chrome');
  browser = await puppeteer.launch({ executablePath: findChrome(), headless: true,
    args: ['--no-sandbox', '--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 880 });
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: 'light' }]);
  await pinClock(page, clock);
  await page.authenticate({ username: 'reviewer', password: reviewerKey });
  await page.setRequestInterception(true);
  const issues = [];
  page.on('pageerror', () => issues.push('page error'));
  page.on('request', (req) => {
    if (req.url().startsWith(`${origin}/`) || /^data:/.test(req.url())) void req.continue();
    else { issues.push('non-local request'); void req.abort(); }
  });
  await page.goto(origin, { waitUntil: 'networkidle0' });
  const select = '[data-testid="demo-account"]';
  await page.waitForSelector(`${select} option[value="hr-mira"]`);
  await page.select(select, 'hr-mira');
  await page.click('[data-testid="request-code"]');
  await page.waitForSelector('[data-testid="demo-code"]');
  const simulated = await page.$eval('[data-testid="demo-code"]', (el) => el.textContent);
  await page.$eval('[data-testid="demo-code-input"]', (el, value) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, simulated);
  await page.click('[data-testid="demo-acknowledge"]');
  await page.waitForSelector('[data-testid="verify-code"]:not(:disabled)', { timeout: 8000 });
  const response = page.waitForResponse((res) => res.url().endsWith('/auth/verify') && res.request().method() === 'POST', { timeout: 8000 });
  await page.click('[data-testid="verify-code"]');
  assert.equal((await response).status(), 200, 'Browser verification must succeed');
  await page.waitForSelector('[data-testid="schedule-interview"]', { timeout: 8000 });
  r.check('built HTML shows the protected reviewer preview, not the live leave UI',
    (await page.$('[data-testid="leave-app-link"]')) === null && (await page.$eval('.r-sidebar-note', (el) => el.textContent)).includes('Reviewer preview'));
  await page.click('[data-testid="schedule-interview"]');
  await page.waitForSelector('[data-testid="hosted-preview-example"]');
  r.check('hosted form uses a fictional example picker, with no custom addresses or notes',
    (await page.$('[data-testid="field-candidateEmail"], [data-testid="field-notes"], [data-testid="field-location"]')) === null);
  await page.click('[data-testid="nav-interviews"]');
  await page.waitForSelector('[data-testid="interview-open"][aria-label*="Jordan Vale"]');
  await page.click('[data-testid="interview-open"][aria-label*="Jordan Vale"]');
  await page.waitForSelector('[data-testid="manual-calendar-download"]');
  await page.click('[data-testid="manual-copy-invitation"]');
  await page.waitForSelector('dialog[open]');
  const axe = await readFile(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
  await page.evaluate(axe);
  const violations = await page.evaluate(async () => (await globalThis.axe.run(document, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'best-practice'] },
  })).violations.map(({ id }) => id));
  r.check('hosted sharing preview passes axe with no other page or network errors', !violations.length && !issues.length, [...violations, ...issues].join(', '));
  const shots = join(ROOT, 'docs', 'screenshots', 'recruitment');
  await mkdir(shots, { recursive: true });
  await page.screenshot({ path: join(shots, 'hosted-reviewer-preview-local-test.png') });
} finally {
  await browser?.close();
  if (server?.listening) await new Promise((resolve) => server.close(resolve));
  await pool?.end();
  await refused?.end();
  await postgres.close();
}
console.log(`\nHosted recruitment preview: ${r.passed} passed, ${r.failures.length} failed. No provider was contacted.`);
process.exitCode = r.failures.length ? 1 : 0;
