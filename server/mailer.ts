// Sends the shared demo's sign-in codes through one of two services. chooseMailer() picks it from the
// settings:
//
//   - The Google Apps Script relay, the default: apps-script/code-relay.gs, a small web app in a
//     Gmail account made only for the codes, which sends each code from that account (free, 100
//     emails a day). Settings: MAIL_RELAY_URL (the web app's /exec address) and MAIL_RELAY_SECRET.
//   - Brevo's transactional email API (free plan: 300 emails a day), kept as the fallback. It is used
//     only when both relay settings are missing and BREVO_API_KEY is set.
//
// Both use Node's built-in fetch, no extra package. Set up: README, "Sign-in codes".
//
// The settings, the recipient's address and the code are never logged or sent back to the browser.
// Failures become a MailerError with a short code for the logs, e.g. RELAY_bad_secret or
// BREVO_SEND_403_permission_denied.

const BREVO_API = 'https://api.brevo.com/v3';
const SENDER_NAME = 'LeaveDesk demo';
/** How long the sender address read from Brevo is reused by a warm function instance. */
const SENDER_CACHE_MS = 60 * 60 * 1000;

export interface CodeEmail {
  to: string;
  code: string;
  /** Minutes until the code expires, for the text of the email. */
  minutes: number;
}

export interface Mailer {
  /** False when a setting is missing or malformed, so no code can be sent. */
  readonly configured: boolean;
  /** Which service sends the codes ('relay' or 'brevo'), for /api/health. */
  readonly service?: string;
  /** Why it isn't configured, as a short code such as MAIL_RELAY_SECRET_MISSING. Never a setting's value. */
  readonly problem?: string | null;
  send(email: CodeEmail): Promise<void>;
}

/**
 * `not_configured`: a missing or refused setting, or an account problem (fixed in the relay script,
 * in Brevo or in Vercel). `rejected`: this message was refused (e.g. the address). `busy`: a short
 * rate limit, worth trying again in a few minutes. `daily_limit`: the email service's allowance for
 * today is used up. `unavailable`: network problem, timeout or a server error.
 */
export type MailerFailure = 'not_configured' | 'rejected' | 'busy' | 'daily_limit' | 'unavailable';

export class MailerError extends Error {
  readonly reason: MailerFailure;
  /** A short code for the logs. Never contains a setting, the address or the code. */
  readonly detail: string;
  constructor(reason: MailerFailure, detail: string) {
    super(`The sign-in email could not be sent (${reason}).`);
    this.name = 'MailerError';
    this.reason = reason;
    this.detail = detail;
  }
}

const isTimeout = (error: unknown) => error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');

// ---- The Google Apps Script relay (apps-script/code-relay.gs) ----

/** This app's entry in the relay script's APPS list. */
export const RELAY_APP_ID = 'leavedesk';

/** What each `error` the relay script can answer means here. The tests check that the list is complete. */
export const RELAY_ERRORS: Readonly<Record<string, MailerFailure>> = {
  // The request or the setup is wrong: fixed in the script or in Vercel's settings.
  bad_request: 'not_configured',
  unknown_app: 'not_configured',
  not_set_up: 'not_configured',
  bad_secret: 'not_configured',
  // The script refused this address.
  bad_address: 'rejected',
  // This app's share for today (the script's dailyLimit), or the Gmail account's 100 a day.
  daily_limit: 'daily_limit',
  quota: 'daily_limit',
  // Another code was being sent at that moment.
  busy: 'busy',
  // Gmail failed for another reason.
  send_failed: 'unavailable',
};

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** Why the relay settings can't be used, as a short code, or null when they look right. */
function relayProblem(url: string, secret: string): string | null {
  if (!url && !secret) return 'MAIL_RELAY_NOT_SET';
  if (!url) return 'MAIL_RELAY_URL_MISSING';
  if (!secret) return 'MAIL_RELAY_SECRET_MISSING';
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return 'MAIL_RELAY_URL_INVALID';
  }
  // The web app address that Apps Script shows, or a stand-in on this machine (the tests).
  const google = parsed.protocol === 'https:' && parsed.hostname === 'script.google.com';
  const local = parsed.protocol === 'http:' && LOOPBACK.has(parsed.hostname);
  if (!google && !local) return 'MAIL_RELAY_URL_INVALID';
  // The test deployment's address: it only works for the script's owner, signed in.
  if (parsed.pathname.endsWith('/dev')) return 'MAIL_RELAY_URL_DEV';
  if (!parsed.pathname.endsWith('/exec')) return 'MAIL_RELAY_URL_NOT_EXEC';
  // The script makes 64 hex characters. This catches quotes, spaces and half-copied values.
  if (!/^[A-Za-z0-9_-]{32,256}$/.test(secret)) return 'MAIL_RELAY_SECRET_INVALID';
  return null;
}

function isGoogleSignIn(url: string): boolean {
  try {
    return new URL(url).hostname === 'accounts.google.com';
  } catch {
    return false;
  }
}

export interface RelayMailerOptions {
  /** Defaults to globalThis.fetch. Tests pass a fake. */
  fetch?: typeof fetch;
  /** Apps Script can take a few seconds to start. The function may run for 30. */
  timeoutMs?: number;
}

export function createRelayMailer(url: string, secret: string, options: RelayMailerOptions = {}): Mailer {
  const target = url.trim();
  const key = secret.trim();
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 20_000;
  const problem = relayProblem(target, key);

  async function post({ to, code, minutes }: CodeEmail): Promise<Response> {
    try {
      // Google runs the script on this POST, then redirects to a one-time address that serves its
      // answer. fetch follows that with a GET, so the body (with the secret) only goes to script.google.com.
      return await fetchImpl(target, {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        body: JSON.stringify({ app: RELAY_APP_ID, secret: key, to, code, minutes }),
        redirect: 'follow',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw new MailerError('unavailable', `RELAY_${isTimeout(error) ? 'TIMEOUT' : 'NETWORK'}`);
    }
  }

  return {
    configured: problem === null,
    service: 'relay',
    problem,
    async send(email) {
      if (problem) throw new MailerError('not_configured', problem);
      const response = await post(email);
      if (!response.ok) {
        await response.arrayBuffer().catch(() => undefined);
        const detail = `RELAY_HTTP_${response.status}`;
        if (response.status === 429) throw new MailerError('busy', detail);
        if (response.status >= 500) throw new MailerError('unavailable', detail);
        // 404: a wrong address or an archived deployment. 401/403: no access.
        throw new MailerError('not_configured', detail);
      }
      // "Who has access" isn't "Anyone": Google sent the request to its sign-in page.
      if (isGoogleSignIn(response.url)) {
        await response.arrayBuffer().catch(() => undefined);
        throw new MailerError('not_configured', 'RELAY_SIGN_IN_PAGE');
      }
      let answer: unknown;
      try {
        answer = await response.json();
      } catch {
        // A web page instead of the script's answer: an error page, or not the relay's address.
        throw new MailerError('not_configured', 'RELAY_NOT_JSON');
      }
      if (typeof answer !== 'object' || answer === null || typeof (answer as { ok?: unknown }).ok !== 'boolean') {
        throw new MailerError('not_configured', 'RELAY_BAD_ANSWER');
      }
      const { ok, error } = answer as { ok: boolean; error?: unknown };
      if (ok) return;
      // Only a short known shape goes into the log.
      if (typeof error !== 'string' || !/^[a-z_]{2,40}$/.test(error)) throw new MailerError('unavailable', 'RELAY_ERROR');
      throw new MailerError(Object.hasOwn(RELAY_ERRORS, error) ? RELAY_ERRORS[error] : 'unavailable', `RELAY_${error}`);
    },
  };
}

// ---- Brevo (the fallback) ----

/** Brevo error codes that mean the account or the key must be fixed, whatever the HTTP status. */
const ACCOUNT_CODES = new Set(['unauthorized', 'permission_denied', 'account_under_validation', 'reseller_permission_denied']);

export interface BrevoMailerOptions {
  /** Defaults to globalThis.fetch. Tests pass a fake. */
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export function createBrevoMailer(apiKey: string, options: BrevoMailerOptions = {}): Mailer {
  const key = apiKey.trim();
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 10_000;
  let sender: { email: string; at: number } | null = null;

  async function call(path: string, init: { method: 'GET' | 'POST'; body?: unknown }, step: string): Promise<Response> {
    try {
      return await fetchImpl(`${BREVO_API}${path}`, {
        method: init.method,
        headers: {
          accept: 'application/json',
          'api-key': key,
          ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw new MailerError('unavailable', `BREVO_${step}_${isTimeout(error) ? 'TIMEOUT' : 'NETWORK'}`);
    }
  }

  /** A MailerError for a non-2xx answer, keeping only Brevo's short error code from the body. */
  async function failure(response: Response, step: string): Promise<MailerError> {
    let code = '';
    try {
      const body = (await response.json()) as { code?: unknown };
      if (typeof body?.code === 'string' && /^[a-z_]{2,40}$/i.test(body.code)) code = body.code.toLowerCase();
    } catch {
      // No JSON body: the status is enough.
    }
    const detail = `BREVO_${step}_${response.status}${code ? `_${code}` : ''}`;
    if (response.status === 401 || response.status === 403 || ACCOUNT_CODES.has(code)) return new MailerError('not_configured', detail);
    if (response.status === 429 || code === 'not_enough_credits') return new MailerError('busy', detail);
    if (response.status >= 500) return new MailerError('unavailable', detail);
    // Reading the senders only fails like this when the account or key isn't usable.
    return new MailerError(step === 'SENDERS' ? 'not_configured' : 'rejected', detail);
  }

  async function senderEmail(): Promise<string> {
    if (sender && Date.now() - sender.at < SENDER_CACHE_MS) return sender.email;
    const response = await call('/senders', { method: 'GET' }, 'SENDERS');
    if (!response.ok) throw await failure(response, 'SENDERS');
    let list: unknown[] = [];
    try {
      const body = (await response.json()) as { senders?: unknown };
      if (Array.isArray(body?.senders)) list = body.senders;
    } catch {
      throw new MailerError('unavailable', 'BREVO_SENDERS_BAD_JSON');
    }
    const active = list.find(
      (item): item is { email: string } =>
        typeof item === 'object' && item !== null && (item as { active?: unknown }).active === true && typeof (item as { email?: unknown }).email === 'string',
    );
    if (!active) throw new MailerError('not_configured', 'BREVO_NO_ACTIVE_SENDER');
    sender = { email: active.email, at: Date.now() };
    return active.email;
  }

  return {
    configured: key.length > 0,
    service: 'brevo',
    problem: key ? null : 'BREVO_API_KEY_MISSING',
    async send({ to, code, minutes }) {
      if (!key) throw new MailerError('not_configured', 'BREVO_API_KEY_MISSING');
      const from = await senderEmail();
      const response = await call(
        '/smtp/email',
        {
          method: 'POST',
          body: {
            sender: { name: SENDER_NAME, email: from },
            to: [{ email: to }],
            subject: `${code} is your LeaveDesk sign-in code`,
            textContent: codeText(code, minutes),
            htmlContent: codeHtml(code, minutes),
            tags: ['leavedesk-sign-in-code'],
          },
        },
        'SEND',
      );
      if (!response.ok) {
        // A refused key or sender may have changed in Brevo: read the senders again next time.
        sender = null;
        throw await failure(response, 'SEND');
      }
      await response.arrayBuffer().catch(() => undefined);
    },
  };
}

// ---- Choosing the service ----

export interface MailSettings {
  MAIL_RELAY_URL?: string;
  MAIL_RELAY_SECRET?: string;
  BREVO_API_KEY?: string;
}

/**
 * The mailer for the live demo, and the key material for the sign-in fingerprints (emailAuth.ts).
 * The relay, unless both of its settings are missing and a Brevo key is set. With only one of the two
 * relay settings, the relay is still chosen, so the missing one is reported instead of quietly
 * switching to Brevo.
 */
export function chooseMailer(settings: MailSettings, options: { fetch?: typeof fetch } = {}): { mailer: Mailer; secret: string } {
  const relayUrl = settings.MAIL_RELAY_URL?.trim() ?? '';
  const relaySecret = settings.MAIL_RELAY_SECRET?.trim() ?? '';
  const brevoKey = settings.BREVO_API_KEY?.trim() ?? '';
  if (!relayUrl && !relaySecret && brevoKey) return { mailer: createBrevoMailer(brevoKey, options), secret: brevoKey };
  return { mailer: createRelayMailer(relayUrl, relaySecret, options), secret: relaySecret };
}

// The Brevo email: no links, no images and nothing the visitor typed (only the code, which is digits).
// The relay script has its own copy of the same text.

function codeText(code: string, minutes: number): string {
  return [
    `Your LeaveDesk sign-in code is ${code}`,
    '',
    `Enter it on the LeaveDesk sign-in page within ${minutes} minutes. It works once.`,
    '',
    "If you didn't ask for this code, you can ignore this email. Nothing happens unless the code is entered.",
    '',
    'LeaveDesk is a demo leave-management app. Everyone who signs in shares the same sample data.',
  ].join('\n');
}

function codeHtml(code: string, minutes: number): string {
  return `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:24px;background:#f1f3f8;font-family:Arial,Helvetica,sans-serif;color:#0f172a;">
    <div style="max-width:480px;margin:0 auto;background:#ffffff;border-radius:12px;padding:28px;">
      <p style="margin:0 0 8px;font-size:15px;">Your LeaveDesk sign-in code is</p>
      <p style="margin:0 0 20px;font-size:32px;font-weight:bold;letter-spacing:6px;font-family:'Courier New',Courier,monospace;">${code}</p>
      <p style="margin:0 0 12px;font-size:14px;line-height:1.5;">Enter it on the LeaveDesk sign-in page within ${minutes} minutes. It works once.</p>
      <p style="margin:0 0 12px;font-size:14px;line-height:1.5;color:#475569;">If you didn't ask for this code, you can ignore this email. Nothing happens unless the code is entered.</p>
      <p style="margin:0;font-size:12px;line-height:1.5;color:#475569;">LeaveDesk is a demo leave-management app. Everyone who signs in shares the same sample data.</p>
    </div>
  </body>
</html>`;
}
