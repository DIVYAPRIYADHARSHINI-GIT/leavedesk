// The two mailers against a fake fetch: the requests they make, how the answers become MailerErrors,
// and which one the settings choose. Nothing is sent, and no key, secret or web app address is real.

import { describe, expect, it } from 'vitest';
import { chooseMailer, createBrevoMailer, createRelayMailer, MailerError, RELAY_ERRORS } from './mailer';

// Not real values: only the shapes matter here.
const KEY = ['test', 'key', 'for', 'unit', 'tests'].join('-');
const RELAY_URL = 'https://script.google.com/macros/s/fake-deployment-id/exec';
const RELAY_SECRET = ['test', 'relay', 'secret', 'for', 'unit', 'tests'].join('-').padEnd(64, 'x');
const EMAIL = { to: 'priya@brightline.example', code: '042917', minutes: 10 };

interface Recorded {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
  redirect?: RequestRedirect;
}

/** An answer: JSON as `body`, or a web page as `text`. `url` is the address after any redirects. */
type Answer = { status: number; body?: unknown; text?: string; url?: string } | Error;

function fakeFetch(answers: Answer[]) {
  const calls: Recorded[] = [];
  const queue = [...answers];
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url: String(input),
      method: init?.method ?? 'GET',
      headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>)),
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      redirect: init?.redirect,
    });
    const next = queue.shift();
    if (!next) throw new Error('no more answers');
    if (next instanceof Error) throw next;
    const page = next.text !== undefined;
    const response = new Response(page ? next.text : next.body === undefined ? null : JSON.stringify(next.body), {
      status: next.status,
      headers: { 'content-type': page ? 'text/html; charset=utf-8' : 'application/json' },
    });
    // fetch reports the address it ended up at; a Response made here has none.
    if (next.url) Object.defineProperty(response, 'url', { value: next.url });
    return response;
  }) as typeof fetch;
  return { impl, calls };
}

const SENDERS = { senders: [{ id: 1, name: 'Old', email: 'old@company.example', active: false }, { id: 2, name: 'Demo', email: 'demo@company.example', active: true }] };

async function failure(promise: Promise<unknown>): Promise<MailerError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(MailerError);
    return error as MailerError;
  }
  throw new Error('expected a MailerError');
}

describe('Apps Script relay mailer', () => {
  it('posts the code to the web app as JSON and follows Google’s redirect to the answer', async () => {
    const { impl, calls } = fakeFetch([{ status: 200, body: { ok: true } }]);
    const mailer = createRelayMailer(`  ${RELAY_URL}  `, `  ${RELAY_SECRET}\n`, { fetch: impl });
    expect(mailer).toMatchObject({ configured: true, service: 'relay', problem: null });
    await mailer.send(EMAIL);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ url: RELAY_URL, method: 'POST', redirect: 'follow' });
    expect(calls[0].headers['content-type']).toBe('application/json');
    expect(calls[0].body).toEqual({ app: 'leavedesk', secret: RELAY_SECRET, to: 'priya@brightline.example', code: '042917', minutes: 10 });
  });

  it('is not configured with a missing or malformed setting, and sends nothing', async () => {
    const cases: Array<[string, string, string]> = [
      ['', '', 'MAIL_RELAY_NOT_SET'],
      [RELAY_URL, ' ', 'MAIL_RELAY_SECRET_MISSING'],
      ['', RELAY_SECRET, 'MAIL_RELAY_URL_MISSING'],
      ['script.google.com/macros/s/x/exec', RELAY_SECRET, 'MAIL_RELAY_URL_INVALID'],
      ['http://script.google.com/macros/s/x/exec', RELAY_SECRET, 'MAIL_RELAY_URL_INVALID'],
      ['https://example.com/macros/s/x/exec', RELAY_SECRET, 'MAIL_RELAY_URL_INVALID'],
      // The test deployment's address, which only works for the script's owner.
      ['https://script.google.com/macros/s/x/dev', RELAY_SECRET, 'MAIL_RELAY_URL_DEV'],
      ['https://script.google.com/home/projects/x/edit', RELAY_SECRET, 'MAIL_RELAY_URL_NOT_EXEC'],
      [RELAY_URL, `"${RELAY_SECRET}"`, 'MAIL_RELAY_SECRET_INVALID'],
      [RELAY_URL, RELAY_SECRET.slice(0, 20), 'MAIL_RELAY_SECRET_INVALID'],
      [RELAY_URL, `${RELAY_SECRET.slice(0, 32)} ${RELAY_SECRET.slice(32)}`, 'MAIL_RELAY_SECRET_INVALID'],
    ];
    for (const [url, secret, problem] of cases) {
      const { impl, calls } = fakeFetch([]);
      const mailer = createRelayMailer(url, secret, { fetch: impl });
      expect(mailer, problem).toMatchObject({ configured: false, problem });
      const error = await failure(mailer.send(EMAIL));
      expect(error).toMatchObject({ reason: 'not_configured', detail: problem });
      expect(calls).toHaveLength(0);
    }
  });

  it('turns the script’s answers and Google’s pages into short reasons, without the secret, address or code', async () => {
    const cases: Array<[Answer, string, string]> = [
      ...Object.entries(RELAY_ERRORS).map(([error, reason]): [Answer, string, string] => [{ status: 200, body: { ok: false, error } }, reason, `RELAY_${error}`]),
      [{ status: 200, body: { ok: false, error: 'something_new' } }, 'unavailable', 'RELAY_something_new'],
      // Anything but a short code stays out of the log.
      [{ status: 200, body: { ok: false, error: 'Exception: priya@brightline.example 042917' } }, 'unavailable', 'RELAY_ERROR'],
      [{ status: 200, body: { ok: false } }, 'unavailable', 'RELAY_ERROR'],
      [{ status: 200, body: { sent: true } }, 'not_configured', 'RELAY_BAD_ANSWER'],
      [{ status: 200, text: '<!doctype html><title>Error</title>' }, 'not_configured', 'RELAY_NOT_JSON'],
      // "Who has access" isn't "Anyone": Google answers with its sign-in page.
      [{ status: 200, text: '<!doctype html><title>Sign in</title>', url: 'https://accounts.google.com/v3/signin/identifier?continue=x' }, 'not_configured', 'RELAY_SIGN_IN_PAGE'],
      [{ status: 404, text: '<!doctype html><title>Not Found</title>' }, 'not_configured', 'RELAY_HTTP_404'],
      [{ status: 403, text: 'Forbidden' }, 'not_configured', 'RELAY_HTTP_403'],
      [{ status: 429, text: 'Too many requests' }, 'busy', 'RELAY_HTTP_429'],
      [{ status: 502, text: 'Bad gateway' }, 'unavailable', 'RELAY_HTTP_502'],
    ];
    const timeout = new Error('The operation was aborted due to timeout');
    timeout.name = 'TimeoutError';
    const thrown: Array<[Answer, string, string]> = [
      [new TypeError('fetch failed'), 'unavailable', 'RELAY_NETWORK'],
      [timeout, 'unavailable', 'RELAY_TIMEOUT'],
    ];
    for (const [answer, reason, detail] of [...cases, ...thrown]) {
      const { impl } = fakeFetch([answer]);
      const error = await failure(createRelayMailer(RELAY_URL, RELAY_SECRET, { fetch: impl }).send(EMAIL));
      expect(error.reason, detail).toBe(reason);
      expect(error.detail).toBe(detail);
      const text = `${error.message} ${error.detail}`;
      expect(text).not.toContain(RELAY_SECRET);
      expect(text).not.toContain('brightline');
      expect(text).not.toContain('042917');
      expect(text).not.toContain('script.google.com');
    }
  });

  it('maps every relay error to a reason the sign-in step knows', () => {
    const known = new Set(['not_configured', 'rejected', 'busy', 'daily_limit', 'unavailable']);
    for (const reason of Object.values(RELAY_ERRORS)) expect(known.has(reason)).toBe(true);
  });
});

describe('Brevo mailer (the fallback)', () => {
  it('reads the first active sender once, then sends the code with the api-key header', async () => {
    const { impl, calls } = fakeFetch([{ status: 200, body: SENDERS }, { status: 201, body: { messageId: '<1@x>' } }, { status: 201, body: { messageId: '<2@x>' } }]);
    const mailer = createBrevoMailer(`  ${KEY}  `, { fetch: impl });
    expect(mailer).toMatchObject({ configured: true, service: 'brevo', problem: null });
    await mailer.send({ to: 'priya@brightline.example', code: '042917', minutes: 10 });
    await mailer.send({ to: 'priya@brightline.example', code: '555555', minutes: 10 });
    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
      'GET https://api.brevo.com/v3/senders',
      'POST https://api.brevo.com/v3/smtp/email',
      'POST https://api.brevo.com/v3/smtp/email',
    ]);
    expect(calls[1].headers['api-key']).toBe(KEY);
    const body = calls[1].body as Record<string, unknown>;
    expect(body).toMatchObject({
      sender: { name: 'LeaveDesk demo', email: 'demo@company.example' },
      to: [{ email: 'priya@brightline.example' }],
      subject: '042917 is your LeaveDesk sign-in code',
      tags: ['leavedesk-sign-in-code'],
    });
    expect(String(body.textContent)).toContain('042917');
    expect(String(body.textContent)).toContain('10 minutes');
    expect(String(body.htmlContent)).toContain('042917');
    expect(String(body.htmlContent)).not.toMatch(/<a |<img |https?:\/\//);
  });

  it('is not configured without a key, and sends nothing', async () => {
    const { impl, calls } = fakeFetch([]);
    const mailer = createBrevoMailer('   ', { fetch: impl });
    expect(mailer).toMatchObject({ configured: false, service: 'brevo', problem: 'BREVO_API_KEY_MISSING' });
    const error = await failure(mailer.send({ to: 'a@company.example', code: '123456', minutes: 10 }));
    expect(error).toMatchObject({ reason: 'not_configured', detail: 'BREVO_API_KEY_MISSING' });
    expect(calls).toHaveLength(0);
  });

  it('turns Brevo answers into short reasons, without the key, address or code', async () => {
    const cases: Array<[{ status: number; body?: unknown }, string, string, boolean]> = [
      [{ status: 401, body: { code: 'unauthorized', message: 'Key not found' } }, 'not_configured', 'BREVO_SEND_401_unauthorized', true],
      [{ status: 403, body: { code: 'permission_denied', message: 'Your SMTP account is not yet activated' } }, 'not_configured', 'BREVO_SEND_403_permission_denied', true],
      [{ status: 400, body: { code: 'account_under_validation', message: 'x' } }, 'not_configured', 'BREVO_SEND_400_account_under_validation', true],
      [{ status: 429, body: { code: 'too_many_requests', message: 'x' } }, 'busy', 'BREVO_SEND_429_too_many_requests', true],
      [{ status: 402, body: { code: 'not_enough_credits', message: 'x' } }, 'busy', 'BREVO_SEND_402_not_enough_credits', true],
      [{ status: 400, body: { code: 'invalid_parameter', message: 'email is not valid' } }, 'rejected', 'BREVO_SEND_400_invalid_parameter', true],
      [{ status: 502 }, 'unavailable', 'BREVO_SEND_502', true],
    ];
    for (const [answer, reason, detail] of cases) {
      const { impl } = fakeFetch([{ status: 200, body: SENDERS }, answer]);
      const error = await failure(createBrevoMailer(KEY, { fetch: impl }).send({ to: 'priya@brightline.example', code: '987654', minutes: 10 }));
      expect(error.reason, detail).toBe(reason);
      expect(error.detail).toBe(detail);
      const text = `${error.message} ${error.detail}`;
      expect(text).not.toContain(KEY);
      expect(text).not.toContain('brightline');
      expect(text).not.toContain('987654');
    }
  });

  it('needs an active sender, and reports network failures and timeouts', async () => {
    const none = fakeFetch([{ status: 200, body: { senders: [{ email: 'x@company.example', active: false }] } }]);
    expect(await failure(createBrevoMailer(KEY, { fetch: none.impl }).send({ to: 'a@company.example', code: '1', minutes: 10 }))).toMatchObject({
      reason: 'not_configured',
      detail: 'BREVO_NO_ACTIVE_SENDER',
    });
    const refused = fakeFetch([{ status: 401, body: { code: 'unauthorized' } }]);
    expect(await failure(createBrevoMailer(KEY, { fetch: refused.impl }).send({ to: 'a@company.example', code: '1', minutes: 10 }))).toMatchObject({
      reason: 'not_configured',
      detail: 'BREVO_SENDERS_401_unauthorized',
    });
    const offline = fakeFetch([new TypeError('fetch failed')]);
    expect(await failure(createBrevoMailer(KEY, { fetch: offline.impl }).send({ to: 'a@company.example', code: '1', minutes: 10 }))).toMatchObject({
      reason: 'unavailable',
      detail: 'BREVO_SENDERS_NETWORK',
    });
    const timeout = new Error('The operation was aborted due to timeout');
    timeout.name = 'TimeoutError';
    const slow = fakeFetch([timeout]);
    expect(await failure(createBrevoMailer(KEY, { fetch: slow.impl }).send({ to: 'a@company.example', code: '1', minutes: 10 }))).toMatchObject({
      reason: 'unavailable',
      detail: 'BREVO_SENDERS_TIMEOUT',
    });
  });

  it('reads the senders again after a refused send', async () => {
    const { impl, calls } = fakeFetch([
      { status: 200, body: SENDERS },
      { status: 400, body: { code: 'invalid_parameter' } },
      { status: 200, body: SENDERS },
      { status: 201, body: { messageId: '<3@x>' } },
    ]);
    const mailer = createBrevoMailer(KEY, { fetch: impl });
    await failure(mailer.send({ to: 'a@company.example', code: '1', minutes: 10 }));
    await mailer.send({ to: 'a@company.example', code: '2', minutes: 10 });
    expect(calls.filter((call) => call.url.endsWith('/senders'))).toHaveLength(2);
  });
});

describe('choosing the email service', () => {
  it('uses the relay when both of its settings are set, even with a Brevo key, and keys the fingerprints with its secret', async () => {
    const { impl, calls } = fakeFetch([{ status: 200, body: { ok: true } }]);
    const chosen = chooseMailer({ MAIL_RELAY_URL: RELAY_URL, MAIL_RELAY_SECRET: RELAY_SECRET, BREVO_API_KEY: KEY }, { fetch: impl });
    expect(chosen.mailer).toMatchObject({ service: 'relay', configured: true });
    expect(chosen.secret).toBe(RELAY_SECRET);
    await chosen.mailer.send(EMAIL);
    expect(calls.map((call) => call.url)).toEqual([RELAY_URL]);
  });

  it('falls back to Brevo only when both relay settings are missing or blank', () => {
    for (const relay of [{}, { MAIL_RELAY_URL: '', MAIL_RELAY_SECRET: '' }, { MAIL_RELAY_URL: '  ', MAIL_RELAY_SECRET: '\n' }]) {
      const chosen = chooseMailer({ ...relay, BREVO_API_KEY: ` ${KEY} ` });
      expect(chosen.mailer).toMatchObject({ service: 'brevo', configured: true });
      expect(chosen.secret).toBe(KEY);
    }
  });

  it('reports a half-set relay instead of quietly switching to Brevo', () => {
    expect(chooseMailer({ MAIL_RELAY_URL: RELAY_URL, BREVO_API_KEY: KEY }).mailer).toMatchObject({
      service: 'relay',
      configured: false,
      problem: 'MAIL_RELAY_SECRET_MISSING',
    });
    expect(chooseMailer({ MAIL_RELAY_SECRET: RELAY_SECRET, BREVO_API_KEY: KEY }).mailer).toMatchObject({
      service: 'relay',
      configured: false,
      problem: 'MAIL_RELAY_URL_MISSING',
    });
  });

  it('is not configured when nothing is set', () => {
    const chosen = chooseMailer({});
    expect(chosen.mailer).toMatchObject({ service: 'relay', configured: false, problem: 'MAIL_RELAY_NOT_SET' });
    expect(chosen.secret).toBe('');
  });
});
