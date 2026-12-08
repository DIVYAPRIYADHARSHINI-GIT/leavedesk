// The shared demo's work-email gate, over HTTP, with the real handler, the in-memory stores and a
// mailer that keeps the codes instead of sending them. No network, no database, no email account.

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { DEMO_USERS } from '../src/services/mock/seed';
import { CODE_MAX_ATTEMPTS, CODE_TTL_MS, LIMITS, RESEND_AFTER_MS, SESSION_TTL_MS, createEmailAuth } from './emailAuth';
import { createHandler } from './handler';
import { chooseMailer, MailerError, type CodeEmail, type Mailer } from './mailer';
import { createMemoryAuthStore, createMemoryStore, type MemoryAuthStore } from './memoryStore';

const START = new Date('2026-12-01T10:28:00Z');
const EMAIL = 'Priya.Sharma@Brightline.Example';
const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))));
});

interface Options {
  mailer?: Mailer;
  codes?: string[];
  /** Share one auth store between two starts (e.g. before and after the email secret changes). */
  auth?: MemoryAuthStore;
  /** The email service's secret, which keys the fingerprints. */
  secret?: string;
}

async function start(options: Options = {}) {
  let now = START;
  const sent: CodeEmail[] = [];
  const log: string[] = [];
  const auth: MemoryAuthStore = options.auth ?? createMemoryAuthStore();
  const mailer: Mailer = options.mailer ?? {
    configured: true,
    async send(email) {
      sent.push(email);
    },
  };
  const codes = [...(options.codes ?? [])];
  const emailAuth = createEmailAuth({
    store: auth,
    mailer,
    now: () => now,
    log: (line) => log.push(line),
    generateCode: codes.length ? () => codes.shift() ?? '000000' : undefined,
    secret: options.secret,
  });
  const server = createServer(createHandler({ store: createMemoryStore(), now: () => now, log: (line) => log.push(line), emailAuth }));
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;

  async function call(
    method: string,
    path: string,
    init: { body?: unknown; cookie?: string | null; role?: keyof typeof DEMO_USERS; ip?: string } = {},
  ) {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (init.body !== undefined) headers['Content-Type'] = 'application/json';
    if (init.cookie) headers.Cookie = init.cookie;
    if (init.ip) headers['X-Real-IP'] = init.ip;
    if (init.role) {
      headers['X-LeaveDesk-User'] = DEMO_USERS[init.role];
      headers['X-LeaveDesk-Role'] = init.role;
    }
    const response = await fetch(`${base}${path}`, { method, headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) });
    const text = await response.text();
    return {
      status: response.status,
      body: text ? (JSON.parse(text) as Record<string, unknown>) : null,
      setCookie: response.headers.get('set-cookie'),
      retryAfter: response.headers.get('retry-after'),
    };
  }

  /** Sends a code, reads it from the fake mailer, verifies it, and returns the session cookie. */
  async function signInEmail(address = EMAIL, ip?: string): Promise<string> {
    const sentBefore = sent.length;
    const requested = await call('POST', '/auth/email/code', { body: { email: address }, ip });
    expect(requested.status).toBe(200);
    expect(sent.length).toBe(sentBefore + 1);
    const verified = await call('POST', '/auth/email/verify', { body: { email: address, code: sent[sent.length - 1].code }, ip });
    expect(verified.status).toBe(200);
    return (verified.setCookie ?? '').split(';')[0];
  }

  return {
    call,
    signInEmail,
    sent,
    log,
    auth,
    advance: (ms: number) => {
      now = new Date(now.getTime() + ms);
    },
  };
}

describe('work-email gate', () => {
  it('refuses every data route and the role sign-in until a work email is confirmed', async () => {
    const { call } = await start();
    for (const [method, path] of [
      ['GET', '/auth/demo-accounts'],
      ['GET', '/auth/session'],
      ['POST', '/auth/session'],
      ['GET', '/me/leaves'],
      ['GET', '/teams'],
      ['POST', '/leaves'],
      ['GET', '/holidays?year=2027'],
      ['GET', '/nowhere'],
    ] as const) {
      const result = await call(method, path, { role: 'employee', body: method === 'POST' ? { role: 'employee' } : undefined });
      expect(result.status, `${method} ${path}`).toBe(401);
      expect(result.body).toMatchObject({ code: 'email_required' });
    }
    // Still open: the health check, the email check itself and signing out of a role.
    expect((await call('GET', '/health')).status).toBe(200);
    expect((await call('GET', '/auth/email')).body).toEqual({ verified: false, expiresAt: null });
    expect((await call('DELETE', '/auth/session')).status).toBe(204);
  });

  it('emails a 6-digit code, and the code opens the demo for 12 hours with an HttpOnly cookie', async () => {
    const { call, sent } = await start();
    const requested = await call('POST', '/auth/email/code', { body: { email: EMAIL } });
    expect(requested.status).toBe(200);
    expect(requested.body).toMatchObject({ sent: true, expiresInSeconds: CODE_TTL_MS / 1000, resendInSeconds: RESEND_AFTER_MS / 1000 });
    // The code goes to the address in lower case; it is never in the answer.
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: 'priya.sharma@brightline.example', minutes: 10 });
    expect(sent[0].code).toMatch(/^\d{6}$/);
    expect(JSON.stringify(requested.body)).not.toContain(sent[0].code);
    expect(requested.setCookie).toBeNull();

    const verified = await call('POST', '/auth/email/verify', { body: { email: EMAIL, code: sent[0].code } });
    expect(verified.status).toBe(200);
    expect(verified.body).toMatchObject({ verified: true, expiresAt: new Date(START.getTime() + SESSION_TTL_MS).toISOString() });
    const cookie = verified.setCookie ?? '';
    expect(cookie).toMatch(/^__Host-leavedesk-email=[A-Za-z0-9_-]{43}; Path=\/; Max-Age=43200; HttpOnly; Secure; SameSite=Strict$/);
    const jar = cookie.split(';')[0];

    expect((await call('GET', '/auth/email', { cookie: jar })).body).toMatchObject({ verified: true });
    const accounts = await call('GET', '/auth/demo-accounts', { cookie: jar });
    expect(accounts.status).toBe(200);
    const session = await call('POST', '/auth/session', { cookie: jar, body: { role: 'manager' } });
    expect(session.body).toMatchObject({ role: 'manager', userId: DEMO_USERS.manager });
    expect((await call('GET', '/approvals', { cookie: jar, role: 'manager' })).status).toBe(200);
  });

  it('uses each code once, and a new code replaces the old one', async () => {
    const { call, sent, advance } = await start({ codes: ['111111', '222222'] });
    await call('POST', '/auth/email/code', { body: { email: EMAIL } });
    advance(RESEND_AFTER_MS);
    await call('POST', '/auth/email/code', { body: { email: EMAIL } });
    expect(sent.map((email) => email.code)).toEqual(['111111', '222222']);
    const old = await call('POST', '/auth/email/verify', { body: { email: EMAIL, code: '111111' } });
    expect(old.status).toBe(422);
    expect(old.body).toMatchObject({ code: 'validation', fieldErrors: { code: expect.stringMatching(/isn.t right/) } });
    expect((await call('POST', '/auth/email/verify', { body: { email: EMAIL, code: '222222' } })).status).toBe(200);
    const again = await call('POST', '/auth/email/verify', { body: { email: EMAIL, code: '222222' } });
    expect(again.status).toBe(422);
    expect(again.body).toMatchObject({ fieldErrors: { code: expect.stringMatching(/isn.t valid any more/) } });
  });

  it('allows 5 tries per code, then asks for a new one', async () => {
    const { call } = await start({ codes: ['123456'] });
    await call('POST', '/auth/email/code', { body: { email: EMAIL } });
    const messages: string[] = [];
    for (let i = 0; i < CODE_MAX_ATTEMPTS; i += 1) {
      const wrong = await call('POST', '/auth/email/verify', { body: { email: EMAIL, code: '000000' } });
      expect(wrong.status).toBe(422);
      const fieldErrors = (wrong.body?.fieldErrors ?? {}) as Record<string, string>;
      messages.push(String(fieldErrors.code));
    }
    expect(messages[0]).toMatch(/4 tries left/);
    expect(messages[3]).toMatch(/1 try left/);
    expect(messages[4]).toMatch(/Too many wrong codes/);
    // The right code no longer works: the code was thrown away.
    const right = await call('POST', '/auth/email/verify', { body: { email: EMAIL, code: '123456' } });
    expect(right.status).toBe(422);
    expect(right.body).toMatchObject({ fieldErrors: { code: expect.stringMatching(/Ask for a new code/) } });
  });

  it('lets parallel guesses use at most the allowed number of tries', async () => {
    const { call } = await start({ codes: ['123456'] });
    await call('POST', '/auth/email/code', { body: { email: EMAIL } });
    const guesses = Array.from({ length: 12 }, (_, i) => String(100000 + i));
    const results = await Promise.all(guesses.map((code) => call('POST', '/auth/email/verify', { body: { email: EMAIL, code } })));
    expect(results.every((result) => result.status === 422)).toBe(true);
    const right = await call('POST', '/auth/email/verify', { body: { email: EMAIL, code: '123456' } });
    expect(right.status).toBe(422);
  });

  it('expires codes after 10 minutes and confirmations after 12 hours', async () => {
    const { call, sent, advance, signInEmail } = await start();
    await call('POST', '/auth/email/code', { body: { email: EMAIL } });
    advance(CODE_TTL_MS + 1000);
    const late = await call('POST', '/auth/email/verify', { body: { email: EMAIL, code: sent[0].code } });
    expect(late.status).toBe(422);
    expect(late.body).toMatchObject({ fieldErrors: { code: expect.stringMatching(/expired/) } });

    const jar = await signInEmail();
    advance(SESSION_TTL_MS - 1000);
    expect((await call('GET', '/teams', { cookie: jar, role: 'employee' })).status).toBe(200);
    advance(2000);
    const after = await call('GET', '/teams', { cookie: jar, role: 'employee' });
    expect(after.status).toBe(401);
    expect(after.body).toMatchObject({ code: 'email_required' });
  });

  it('refuses personal and malformed addresses before sending anything', async () => {
    const { call, sent } = await start();
    const personal = await call('POST', '/auth/email/code', { body: { email: 'someone@gmail.com' } });
    expect(personal.status).toBe(422);
    expect(personal.body).toMatchObject({ code: 'validation', fieldErrors: { email: expect.stringMatching(/work email/) } });
    expect((await call('POST', '/auth/email/code', { body: { email: 'not-an-email' } })).status).toBe(422);
    expect((await call('POST', '/auth/email/code', { body: {} })).status).toBe(422);
    expect((await call('POST', '/auth/email/verify', { body: { email: EMAIL, code: '12ab56' } })).status).toBe(422);
    expect(sent).toHaveLength(0);
  });

  it('limits how often codes are sent: per address, per network and per day', async () => {
    const { call, sent, advance } = await start();
    expect((await call('POST', '/auth/email/code', { body: { email: EMAIL } })).status).toBe(200);
    const tooSoon = await call('POST', '/auth/email/code', { body: { email: EMAIL } });
    expect(tooSoon.status).toBe(429);
    expect(tooSoon.body).toMatchObject({ code: 'rate_limited', retryAfter: 60 });
    expect(tooSoon.retryAfter).toBe('60');

    for (let i = 1; i < LIMITS.perEmailHour; i += 1) {
      advance(RESEND_AFTER_MS);
      expect((await call('POST', '/auth/email/code', { body: { email: EMAIL } })).status).toBe(200);
    }
    advance(RESEND_AFTER_MS);
    const perEmail = await call('POST', '/auth/email/code', { body: { email: EMAIL } });
    expect(perEmail.status).toBe(429);
    expect(perEmail.body).toMatchObject({ message: expect.stringMatching(/Too many codes for this address/) });
    expect(sent).toHaveLength(LIMITS.perEmailHour);

    // One network, many addresses.
    advance(60 * 60 * 1000);
    let status = 200;
    let count = 0;
    while (status === 200 && count < 50) {
      count += 1;
      status = (await call('POST', '/auth/email/code', { body: { email: `person${count}@brightline.example` }, ip: '203.0.113.7' })).status;
    }
    expect(count).toBe(LIMITS.perIpHour + 1);
    expect(status).toBe(429);
    // Another network is not affected.
    expect((await call('POST', '/auth/email/code', { body: { email: 'other@brightline.example' }, ip: '198.51.100.9' })).status).toBe(200);
  });

  it('stops at the daily email budget: 30 a day, this app’s share of the relay’s 100', async () => {
    const { call, sent } = await start();
    let last = 200;
    for (let i = 0; i < LIMITS.perDay + 1; i += 1) {
      // A different address and network each time, so only the daily budget applies.
      last = (await call('POST', '/auth/email/code', { body: { email: `p${i}@brightline.example` }, ip: `10.0.${Math.floor(i / 250)}.${i % 250}` })).status;
    }
    expect(sent).toHaveLength(LIMITS.perDay);
    expect(last).toBe(429);
    // Three apps share the relay's Gmail account: 100 emails a day.
    expect(LIMITS.perDay).toBe(30);
    expect(LIMITS.perDay * 3).toBeLessThanOrEqual(100);
  });

  it('says the day’s emails are used up when the email service’s own daily limit is reached', async () => {
    const usedUp = await start({
      mailer: {
        configured: true,
        send: async () => {
          throw new MailerError('daily_limit', 'RELAY_daily_limit');
        },
      },
    });
    const answer = await usedUp.call('POST', '/auth/email/code', { body: { email: EMAIL } });
    expect(answer.status).toBe(429);
    expect(answer.body).toMatchObject({ code: 'rate_limited', message: expect.stringMatching(/all the sign-in emails it can today/) });
    // Until midnight in India: START is 15:58 IST, so 8 h 2 min.
    expect(answer.body?.retryAfter).toBe(8 * 3600 + 2 * 60);
    expect(answer.retryAfter).toBe(String(8 * 3600 + 2 * 60));
    expect(usedUp.log).toEqual(['[leavedesk-api] sign-in email daily_limit (RELAY_daily_limit)']);
    expect(usedUp.auth.sizes().challenges).toBe(0);
  });

  it('starts the fingerprints afresh with a new email secret: old codes stop working, the daily count stays', async () => {
    const auth = createMemoryAuthStore();
    const before = await start({ auth, secret: 'secret-of-the-old-email-service', codes: ['111111'] });
    expect((await before.call('POST', '/auth/email/code', { body: { email: EMAIL } })).status).toBe(200);
    const after = await start({ auth, secret: 'secret-of-the-new-email-service', codes: ['222222'] });
    // The code sent before the change matches nothing any more.
    const old = await after.call('POST', '/auth/email/verify', { body: { email: EMAIL, code: '111111' } });
    expect(old.status).toBe(422);
    expect(old.body).toMatchObject({ fieldErrors: { code: expect.stringMatching(/isn.t valid any more/) } });
    // The one-minute wait for this address starts again, so a new code can be sent at once.
    expect((await after.call('POST', '/auth/email/code', { body: { email: EMAIL } })).status).toBe(200);
    expect((await after.call('POST', '/auth/email/verify', { body: { email: EMAIL, code: '222222' } })).status).toBe(200);
    // The daily count is one counter for the app, whatever the secret.
    const limits = (JSON.parse(auth.dump()) as { limits: Array<[string, { count: number }]> }).limits;
    expect(limits.find(([key]) => key === 'send:day')?.[1].count).toBe(2);
  });

  it('says on /api/health which email service is set up, without sending or showing any setting', async () => {
    const fetchCalls: string[] = [];
    const noFetch = (async (input: string | URL | Request) => {
      fetchCalls.push(String(input));
      throw new Error('the health check must not send anything');
    }) as typeof fetch;
    const relayUrl = 'https://script.google.com/macros/s/fake-deployment-for-health/exec';
    const relaySecret = 'f'.repeat(64);
    const relay = await start({ mailer: chooseMailer({ MAIL_RELAY_URL: relayUrl, MAIL_RELAY_SECRET: relaySecret }, { fetch: noFetch }).mailer });
    const health = await relay.call('GET', '/health');
    expect(health.status).toBe(200);
    expect(health.body).toEqual({ ok: true, database: 'reachable', email: 'relay' });

    const halfSet = await start({ mailer: chooseMailer({ MAIL_RELAY_URL: relayUrl, BREVO_API_KEY: 'k'.repeat(20) }, { fetch: noFetch }).mailer });
    const missing = await halfSet.call('GET', '/health');
    expect(missing.body).toEqual({ ok: true, database: 'reachable', email: 'not_configured', emailCode: 'MAIL_RELAY_SECRET_MISSING' });

    const brevo = await start({ mailer: chooseMailer({ BREVO_API_KEY: 'k'.repeat(20) }, { fetch: noFetch }).mailer });
    expect((await brevo.call('GET', '/health')).body).toEqual({ ok: true, database: 'reachable', email: 'brevo' });

    const text = JSON.stringify([health.body, missing.body]);
    expect(text).not.toContain('fake-deployment-for-health');
    expect(text).not.toContain(relaySecret);
    expect(fetchCalls).toEqual([]);
  });

  it('limits code checks per network', async () => {
    const { call } = await start();
    let status = 422;
    let count = 0;
    while (status === 422 && count < 100) {
      count += 1;
      status = (await call('POST', '/auth/email/verify', { body: { email: `x${count}@brightline.example`, code: '000000' }, ip: '203.0.113.8' })).status;
    }
    expect(count).toBe(LIMITS.verifyPerIp10Min + 1);
    expect(status).toBe(429);
  });

  it('stores fingerprints only: no address, code or cookie', async () => {
    const { auth, sent, signInEmail, call } = await start();
    const jar = await signInEmail();
    await call('POST', '/auth/email/code', { body: { email: 'kavya.nair@brightline.example' } });
    const stored = auth.dump().toLowerCase();
    expect(stored).not.toContain('brightline');
    expect(stored).not.toContain('priya');
    for (const email of sent) expect(stored).not.toContain(email.code);
    expect(stored).not.toContain(jar.split('=')[1].toLowerCase());
    expect(auth.sizes()).toMatchObject({ sessions: 1, challenges: 1 });
  });

  it('forgets the confirmation on sign-out, and ignores forged cookies', async () => {
    const { call, signInEmail, auth } = await start();
    const jar = await signInEmail();
    const forgot = await call('DELETE', '/auth/email', { cookie: jar });
    expect(forgot.status).toBe(204);
    expect(forgot.setCookie).toMatch(/^__Host-leavedesk-email=; Path=\/; Max-Age=0;/);
    expect(auth.sizes().sessions).toBe(0);
    expect((await call('GET', '/teams', { cookie: jar, role: 'employee' })).status).toBe(401);
    for (const forged of ['__Host-leavedesk-email=abc', `__Host-leavedesk-email=${'A'.repeat(43)}`, 'leavedesk-email=x']) {
      expect((await call('GET', '/teams', { cookie: forged, role: 'employee' })).status).toBe(401);
    }
  });

  it('answers 503 without sending when no email key is set, and explains failed sends', async () => {
    const unconfigured = await start({ mailer: { configured: false, send: async () => undefined } });
    const missing = await unconfigured.call('POST', '/auth/email/code', { body: { email: EMAIL } });
    expect(missing.status).toBe(503);
    expect(missing.body).toMatchObject({ code: 'unavailable', message: expect.stringMatching(/isn.t set up/) });

    const failing = (reason: MailerError['reason'], detail: string) =>
      start({
        mailer: {
          configured: true,
          send: async () => {
            throw new MailerError(reason, detail);
          },
        },
      });
    const refused = await failing('not_configured', 'BREVO_SEND_401_unauthorized');
    const answer = await refused.call('POST', '/auth/email/code', { body: { email: EMAIL } });
    expect(answer.status).toBe(503);
    expect(refused.log).toEqual(['[leavedesk-api] sign-in email not_configured (BREVO_SEND_401_unauthorized)']);
    expect(JSON.stringify(answer.body)).not.toContain('BREVO');
    // A failed send doesn't make the visitor wait before trying again, and leaves no code behind.
    expect((await refused.call('POST', '/auth/email/code', { body: { email: EMAIL } })).status).toBe(503);
    expect(refused.auth.sizes().challenges).toBe(0);

    const busy = await failing('busy', 'BREVO_SEND_429');
    const busyAnswer = await busy.call('POST', '/auth/email/code', { body: { email: EMAIL } });
    expect(busyAnswer.status).toBe(429);
    expect(busyAnswer.body).toMatchObject({ code: 'rate_limited' });

    const rejected = await failing('rejected', 'BREVO_SEND_400_invalid_parameter');
    const rejectedAnswer = await rejected.call('POST', '/auth/email/code', { body: { email: EMAIL } });
    expect(rejectedAnswer.status).toBe(422);
    expect(rejectedAnswer.body).toMatchObject({ fieldErrors: { email: expect.stringMatching(/couldn.t receive/) } });

    const down = await failing('unavailable', 'BREVO_SEND_TIMEOUT');
    expect((await down.call('POST', '/auth/email/code', { body: { email: EMAIL } })).status).toBe(503);
    // The logs never contain the address or the code.
    for (const lines of [refused.log, busy.log, rejected.log, down.log]) expect(lines.join(' ').toLowerCase()).not.toContain('brightline');
  });

  it('answers 405 for the wrong method on the email paths', async () => {
    const { call } = await start();
    expect((await call('GET', '/auth/email/code')).status).toBe(405);
    expect((await call('PUT', '/auth/email')).status).toBe(405);
  });
});
