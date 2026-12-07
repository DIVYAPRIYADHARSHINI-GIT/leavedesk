// Sends the shared demo's sign-in codes through Brevo's transactional email API (free plan: 300
// emails a day, no card). Node's built-in fetch, no extra package.
//
// Set up (README, "Sign-in codes"): a Brevo account with a verified sender address, transactional
// email activated, and an API key in the BREVO_API_KEY environment variable (Vercel project settings).
// The sender is the first active sender of the account, read from GET /v3/senders.
//
// The key, the recipient's address and the code are never logged or sent back to the browser.
// Failures become a MailerError with a short code for the logs, e.g. BREVO_SEND_403_permission_denied.

const API = 'https://api.brevo.com/v3';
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
  /** False when there is no API key, so no code can be sent. */
  readonly configured: boolean;
  send(email: CodeEmail): Promise<void>;
}

/**
 * `not_configured`: missing or refused API key, no active sender, account not activated (fixed in Brevo
 * or Vercel). `rejected`: Brevo refused this message (e.g. the address). `busy`: Brevo's rate or daily
 * limit. `unavailable`: network problem, timeout or a Brevo server error.
 */
export type MailerFailure = 'not_configured' | 'rejected' | 'busy' | 'unavailable';

export class MailerError extends Error {
  readonly reason: MailerFailure;
  /** A short code for the logs. Never contains the key, the address or the code. */
  readonly detail: string;
  constructor(reason: MailerFailure, detail: string) {
    super(`The sign-in email could not be sent (${reason}).`);
    this.name = 'MailerError';
    this.reason = reason;
    this.detail = detail;
  }
}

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
      return await fetchImpl(`${API}${path}`, {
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
      const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
      throw new MailerError('unavailable', `BREVO_${step}_${timedOut ? 'TIMEOUT' : 'NETWORK'}`);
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

// The email: no links, no images and nothing the visitor typed (only the code, which is digits).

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
