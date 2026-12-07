// The Brevo mailer against a fake fetch: the request it makes, the sender lookup, and how Brevo's
// answers become MailerErrors. Nothing is sent and no key is real.

import { describe, expect, it } from 'vitest';
import { createBrevoMailer, MailerError } from './mailer';

// Not a real key: only the shape matters here.
const KEY = ['test', 'key', 'for', 'unit', 'tests'].join('-');

interface Recorded {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

function fakeFetch(answers: Array<{ status: number; body?: unknown } | Error>) {
  const calls: Recorded[] = [];
  const queue = [...answers];
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url: String(input),
      method: init?.method ?? 'GET',
      headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>)),
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
    });
    const next = queue.shift();
    if (!next) throw new Error('no more answers');
    if (next instanceof Error) throw next;
    return new Response(next.body === undefined ? null : JSON.stringify(next.body), {
      status: next.status,
      headers: { 'content-type': 'application/json' },
    });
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

describe('Brevo mailer', () => {
  it('reads the first active sender once, then sends the code with the api-key header', async () => {
    const { impl, calls } = fakeFetch([{ status: 200, body: SENDERS }, { status: 201, body: { messageId: '<1@x>' } }, { status: 201, body: { messageId: '<2@x>' } }]);
    const mailer = createBrevoMailer(`  ${KEY}  `, { fetch: impl });
    expect(mailer.configured).toBe(true);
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
    expect(mailer.configured).toBe(false);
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
