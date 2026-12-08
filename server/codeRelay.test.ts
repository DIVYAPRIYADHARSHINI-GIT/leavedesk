// The sign-in code relay (apps-script/code-relay.gs), run in a Node sandbox with Google's services
// replaced by fakes, and the relay mailer sending through it via a stand-in for script.google.com that
// answers with the same kind of redirect Google uses. Nothing leaves this machine, no email is sent,
// and the addresses are made up.

import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createContext, runInContext } from 'node:vm';
import { afterEach, describe, expect, it } from 'vitest';
import { LIMITS } from './emailAuth';
import { createRelayMailer, MailerError, RELAY_APP_ID, RELAY_ERRORS } from './mailer';

const SOURCE = readFileSync(new URL('../apps-script/code-relay.gs', import.meta.url), 'utf8');
const TODAY = '2026-12-08';
const REQUEST = { app: 'leavedesk', to: 'priya@brightline.example', code: '482913', minutes: 10 };
const EMAIL = { to: 'priya@brightline.example', code: '482913', minutes: 10 };

interface SentMail {
  to: string;
  subject: string;
  name: string;
  body: string;
  htmlBody: string;
}

/** What ContentService.createTextOutput(...).setMimeType(...) returns in the fake. */
interface Output {
  text: string;
  mime: string | null;
}

interface Script {
  doPost(event?: unknown): Output;
  doGet(): Output;
  setUp(): void;
  sendTestCode(): void;
  APPS: Record<string, { name: string; dailyLimit: number; about: string }>;
}

interface FakeGoogle {
  /** Recipients Gmail still allows today. */
  quota?: number;
  /** Whether the script lock can be taken. */
  lock?: boolean;
  /** Makes MailApp.sendEmail throw this message. */
  sendError?: string;
}

/** The relay script with fake Google services: script properties, MailApp, the lock and the date. */
function loadScript(fake: FakeGoogle = {}) {
  const properties = new Map<string, string>();
  const sent: SentMail[] = [];
  const formatCalls: string[][] = [];
  const state = { day: TODAY, locks: 0, released: 0 };
  const context = createContext({
    console: { log: () => undefined },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (name: string) => properties.get(name) ?? null,
        setProperty: (name: string, value: unknown) => {
          properties.set(name, String(value));
        },
      }),
    },
    Utilities: {
      getUuid: () => randomUUID(),
      formatDate: (...args: unknown[]) => {
        formatCalls.push(args.slice(1).map(String));
        return state.day;
      },
    },
    Session: { getEffectiveUser: () => ({ getEmail: () => 'relay-owner@gmail.example' }) },
    MailApp: {
      sendEmail: (message: SentMail) => {
        if (fake.sendError) throw new Error(fake.sendError);
        sent.push({ ...message });
      },
      getRemainingDailyQuota: () => (fake.quota ?? 100) - sent.length,
    },
    LockService: {
      getScriptLock: () => ({
        tryLock: () => {
          state.locks += 1;
          return fake.lock ?? true;
        },
        releaseLock: () => {
          state.released += 1;
        },
      }),
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (text: string) => {
        const output: Output & { setMimeType(mime: string): Output } = {
          text,
          mime: null,
          setMimeType(mime: string) {
            output.mime = mime;
            return output;
          },
        };
        return output;
      },
    },
  });
  const script = runInContext(`${SOURCE}\n;({ doPost, doGet, setUp, sendTestCode, APPS })`, context, { filename: 'code-relay.gs' }) as Script;
  const post = (body: unknown) => {
    const output = script.doPost({ postData: { contents: typeof body === 'string' ? body : JSON.stringify(body), type: 'application/json' } });
    return { ...(JSON.parse(output.text) as { ok: boolean; error?: string }), mime: output.mime };
  };
  return { script, properties, sent, state, formatCalls, post, secret: () => properties.get('SECRET_LEAVEDESK') ?? '' };
}

async function failure(promise: Promise<unknown>): Promise<MailerError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(MailerError);
    return error as MailerError;
  }
  throw new Error('expected a MailerError');
}

describe('relay script (apps-script/code-relay.gs)', () => {
  it('creates a 64-character secret once, and keeps it', () => {
    const relay = loadScript();
    expect(relay.post({ ...REQUEST, secret: 'x' })).toMatchObject({ ok: false, error: 'not_set_up' });
    relay.script.setUp();
    const first = relay.secret();
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    relay.script.setUp();
    expect(relay.secret()).toBe(first);
    expect(relay.sent).toHaveLength(0);
  });

  it('emails the code once for the right secret, and counts it for today in India time', () => {
    const relay = loadScript();
    relay.script.setUp();
    expect(relay.post({ ...REQUEST, secret: relay.secret() })).toEqual({ ok: true, mime: 'application/json' });
    expect(relay.sent).toHaveLength(1);
    const mail = relay.sent[0];
    expect(mail).toMatchObject({ to: 'priya@brightline.example', subject: '482913 is your LeaveDesk sign-in code', name: 'LeaveDesk demo' });
    expect(mail.body).toContain('Your LeaveDesk sign-in code is 482913');
    expect(mail.body).toContain('within 10 minutes');
    expect(mail.htmlBody).toContain('>482913<');
    expect(`${mail.body} ${mail.htmlBody}`).not.toMatch(/https?:|<a |<img/i);
    expect(relay.properties.get('SENT_TODAY_LEAVEDESK')).toBe(`${TODAY} 1`);
    expect(relay.formatCalls[0]).toEqual(['Asia/Kolkata', 'yyyy-MM-dd']);
    expect(relay.state.released).toBe(1);
  });

  it('refuses wrong secrets, other apps and anything but one address and a 6-digit code, sending nothing', () => {
    const relay = loadScript();
    relay.script.setUp();
    const secret = relay.secret();
    const wrong = `${secret.slice(0, -1)}${secret.endsWith('0') ? '1' : '0'}`;
    const cases: Array<[unknown, string]> = [
      [{ ...REQUEST, secret: wrong }, 'bad_secret'],
      [{ ...REQUEST }, 'bad_secret'],
      [{ ...REQUEST, secret: 12 }, 'bad_secret'],
      [{ ...REQUEST, app: 'otherapp', secret }, 'unknown_app'],
      [{ ...REQUEST, app: '__proto__', secret }, 'unknown_app'],
      [{ ...REQUEST, app: 'constructor', secret }, 'unknown_app'],
      [{ ...REQUEST, to: 'a@brightline.example,b@brightline.example', secret }, 'bad_address'],
      [{ ...REQUEST, to: 'a@brightline.example\nBcc: c@brightline.example', secret }, 'bad_address'],
      [{ ...REQUEST, to: 'Priya <priya@brightline.example>', secret }, 'bad_address'],
      [{ ...REQUEST, to: '', secret }, 'bad_address'],
      [{ ...REQUEST, code: '12345', secret }, 'bad_request'],
      [{ ...REQUEST, code: '12345a', secret }, 'bad_request'],
      [{ ...REQUEST, code: 482913, secret }, 'bad_request'],
      [{ ...REQUEST, minutes: 0, secret }, 'bad_request'],
      [{ ...REQUEST, minutes: 1.5, secret }, 'bad_request'],
      [{ ...REQUEST, minutes: '10', secret }, 'bad_request'],
      ['not json', 'bad_request'],
      ['null', 'bad_request'],
    ];
    for (const [body, error] of cases) expect(relay.post(body), `${error}: ${JSON.stringify(body)}`).toMatchObject({ ok: false, error });
    expect(JSON.parse(relay.script.doPost({}).text)).toEqual({ ok: false, error: 'bad_request' });
    expect(JSON.parse(relay.script.doPost().text)).toEqual({ ok: false, error: 'bad_request' });
    expect(relay.sent).toHaveLength(0);
    // All refused before the lock is taken.
    expect(relay.state.locks).toBe(0);
  });

  it('stops at the daily limit, and starts again the next India day', () => {
    const relay = loadScript();
    relay.script.setUp();
    const secret = relay.secret();
    const limit = relay.script.APPS.leavedesk.dailyLimit;
    for (let i = 0; i < limit; i += 1) expect(relay.post({ ...REQUEST, secret }).ok).toBe(true);
    expect(relay.post({ ...REQUEST, secret })).toMatchObject({ ok: false, error: 'daily_limit' });
    expect(relay.sent).toHaveLength(limit);
    relay.state.day = '2026-12-09';
    expect(relay.post({ ...REQUEST, secret }).ok).toBe(true);
    expect(relay.properties.get('SENT_TODAY_LEAVEDESK')).toBe('2026-12-09 1');
  });

  it('reports Gmail’s quota, a failed send and a busy lock, without counting them', () => {
    const used = loadScript({ quota: 0 });
    used.script.setUp();
    expect(used.post({ ...REQUEST, secret: used.secret() })).toMatchObject({ ok: false, error: 'quota' });
    expect(used.sent).toHaveLength(0);
    for (const [message, error] of [
      ['Service invoked too many times for one day: email.', 'quota'],
      ['Invalid email: someone@', 'bad_address'],
      ['Mail service failed. Try again later.', 'send_failed'],
    ]) {
      const relay = loadScript({ sendError: message });
      relay.script.setUp();
      expect(relay.post({ ...REQUEST, secret: relay.secret() }), message).toMatchObject({ ok: false, error });
      expect(relay.properties.has('SENT_TODAY_LEAVEDESK')).toBe(false);
      expect(relay.state.released).toBe(1);
    }
    const locked = loadScript({ lock: false });
    locked.script.setUp();
    expect(locked.post({ ...REQUEST, secret: locked.secret() })).toMatchObject({ ok: false, error: 'busy' });
    expect(locked.sent).toHaveLength(0);
    expect(locked.state.released).toBe(0);
  });

  it('answers a browser visit without secrets, and sends the test email to the account itself', () => {
    const relay = loadScript();
    relay.script.setUp();
    expect(JSON.parse(relay.script.doGet().text)).toEqual({ ok: true, service: 'sign-in code relay' });
    relay.script.sendTestCode();
    expect(relay.sent).toHaveLength(1);
    expect(relay.sent[0]).toMatchObject({ to: 'relay-owner@gmail.example', subject: '123456 is your LeaveDesk sign-in code' });
    // The test email isn't counted against the app's daily limit.
    expect(relay.properties.has('SENT_TODAY_LEAVEDESK')).toBe(false);
  });

  it('matches the app: every error it answers is known to the mailer, with the same daily limit', () => {
    const answered = new Set([...SOURCE.matchAll(/error: '([a-z_]+)'/g)].map((match) => match[1]));
    expect([...answered].sort()).toEqual(Object.keys(RELAY_ERRORS).sort());
    const { script } = loadScript();
    expect(Object.keys(script.APPS)).toContain(RELAY_APP_ID);
    expect(script.APPS[RELAY_APP_ID].dailyLimit).toBe(LIMITS.perDay);
    // Every app on the relay together stays inside the Gmail account's 100 emails a day.
    expect(Object.values(script.APPS).reduce((sum, app) => sum + app.dailyLimit, 0)).toBeLessThanOrEqual(100);
  });

  it('holds no secret, address or deployment URL: they live in Script Properties and Vercel', () => {
    expect(SOURCE).toContain("const TEST_TO = '';");
    expect(SOURCE).not.toMatch(/[0-9a-f]{32,}/i);
    expect(SOURCE).not.toMatch(/macros\/s\//);
    expect(SOURCE).not.toMatch(/[a-z0-9._%+-]+@[a-z0-9-]+\.[a-z]{2,}/i);
  });
});

// ---- The mailer and the script together, through HTTP on this machine ----

const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))));
});

async function listen(handler: (req: IncomingMessage, res: ServerResponse) => void): Promise<string> {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function readText(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : (chunk as Buffer));
  return Buffer.concat(chunks).toString('utf8');
}

interface Seen {
  host: 'script' | 'content';
  method: string;
  url: string;
  headers: IncomingMessage['headers'];
  body: string;
}

/**
 * A stand-in for Google. Like script.google.com, it runs doPost on the POST and answers 302 to a
 * one-time address on another origin (Google's is script.googleusercontent.com), which serves the
 * script's answer once.
 */
async function startFakeGoogle(script: Script) {
  const answers = new Map<string, Output>();
  const seen: Seen[] = [];
  const notFound = (res: ServerResponse) => res.writeHead(404, { 'content-type': 'text/html' }).end('<!doctype html><title>Not Found</title>');
  const content = await listen((req, res) => {
    void readText(req).then((body) => {
      seen.push({ host: 'content', method: req.method ?? '', url: req.url ?? '', headers: req.headers, body });
      const key = new URL(req.url ?? '/', 'http://content').searchParams.get('user_content_key') ?? '';
      const output = answers.get(key);
      answers.delete(key);
      if (req.method !== 'GET' || !output) return notFound(res);
      res.writeHead(200, { 'content-type': output.mime ?? 'text/plain' }).end(output.text);
    });
  });
  const origin = await listen((req, res) => {
    void readText(req).then((body) => {
      seen.push({ host: 'script', method: req.method ?? '', url: req.url ?? '', headers: req.headers, body });
      if (req.method !== 'POST' || req.url !== '/macros/s/fake-deployment/exec') return notFound(res);
      const output = script.doPost({ postData: { contents: body, type: String(req.headers['content-type'] ?? '') } });
      const key = randomUUID();
      answers.set(key, output);
      res.writeHead(302, { location: `${content}/macros/echo?user_content_key=${key}` }).end();
    });
  });
  return { url: `${origin}/macros/s/fake-deployment/exec`, seen };
}

describe('relay mailer and script together', () => {
  it('posts once, then follows Google’s redirect with a GET that carries no secret', async () => {
    const relay = loadScript();
    relay.script.setUp();
    const google = await startFakeGoogle(relay.script);
    await createRelayMailer(google.url, relay.secret()).send(EMAIL);
    expect(relay.sent.map((mail) => [mail.to, mail.subject])).toEqual([['priya@brightline.example', '482913 is your LeaveDesk sign-in code']]);
    expect(google.seen.map((request) => `${request.host} ${request.method}`)).toEqual(['script POST', 'content GET']);
    expect(JSON.parse(google.seen[0].body)).toEqual({ ...REQUEST, secret: relay.secret() });
    // After the 302, fetch asks for the answer with a GET and no body: the secret only went to the script.
    const followUp = google.seen[1];
    expect(followUp.body).toBe('');
    expect(`${followUp.url} ${JSON.stringify(followUp.headers)}`).not.toContain(relay.secret());
  });

  it('reports a wrong secret, a used-up day and an old deployment address from the real answers', async () => {
    const relay = loadScript();
    relay.script.setUp();
    const google = await startFakeGoogle(relay.script);
    const wrongSecret = await failure(createRelayMailer(google.url, 'not-the-relay-secret'.padEnd(64, 'x')).send(EMAIL));
    expect(wrongSecret).toMatchObject({ reason: 'not_configured', detail: 'RELAY_bad_secret' });
    relay.properties.set('SENT_TODAY_LEAVEDESK', `${TODAY} ${LIMITS.perDay}`);
    const usedUp = await failure(createRelayMailer(google.url, relay.secret()).send(EMAIL));
    expect(usedUp).toMatchObject({ reason: 'daily_limit', detail: 'RELAY_daily_limit' });
    const oldAddress = await failure(createRelayMailer(google.url.replace('/fake-deployment/', '/old-deployment/'), relay.secret()).send(EMAIL));
    expect(oldAddress).toMatchObject({ reason: 'not_configured', detail: 'RELAY_HTTP_404' });
    expect(relay.sent).toHaveLength(0);
  });
});
