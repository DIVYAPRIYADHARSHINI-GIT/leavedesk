// Work-email check for the shared demo: before choosing a demo role, a visitor proves they can read
// a work mailbox by typing a 6-digit code that is emailed to it (by the Google Apps Script relay, or
// by Brevo as a fallback; see mailer.ts).
//
//   POST   /auth/email/code    { email }        sends a code (work addresses only)
//   POST   /auth/email/verify  { email, code }  checks it; on success sets the session cookie
//   GET    /auth/email                          { verified, expiresAt } for this browser
//   DELETE /auth/email                          forgets this browser's confirmation
//
// Every other API path (apart from /health) answers 401 { code: "email_required" } without a
// confirmed session, so the gate is enforced by the server and not only by the sign-in page.
//
// What is stored (Postgres in production, see store.ts): keyed SHA-256 fingerprints of the address,
// of the network address, of the code and of the cookie's random token, plus counts and times. Never
// the address, the code or the cookie itself. The fingerprints are keyed with a key derived from the
// email service's secret (the relay secret, or the Brevo key), so they can't be matched against a
// list of addresses without it. A code lasts 10 minutes and allows 5 tries; a confirmed browser stays
// signed in for 12 hours (signing out ends it sooner). Expired rows are deleted the next time the demo
// is used.
//
// Limits: one code per address per minute, 5 per address per hour, 20 per IP address per hour, 30
// per day for this app, 30 code checks per IP per 10 minutes. The daily 30 is this app's share of
// the relay's Gmail account (100 emails a day), meant to be shared with PayrollLite and TeamTalk.

import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { checkWorkEmail, normalizeEmail } from '../src/lib/workEmail';
import { MailerError, type Mailer } from './mailer';
import { clientIp, HttpError, isObject, readBody, readCookie, send } from './http';
import type { AuthStore } from './state';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export const CODE_LENGTH = 6;
export const CODE_TTL_MS = 10 * MINUTE;
export const CODE_MAX_ATTEMPTS = 5;
export const RESEND_AFTER_MS = MINUTE;
export const SESSION_TTL_MS = 12 * HOUR;

export const LIMITS = {
  /** Codes sent to one address per hour. */
  perEmailHour: 5,
  /** Codes requested from one IP address per hour. */
  perIpHour: 20,
  /** Code checks from one IP address per 10 minutes. */
  verifyPerIp10Min: 30,
  /**
   * Codes sent per day by this app (India time). Apps Script lets the relay's Gmail account email 100
   * recipients a day, meant to be shared by LeaveDesk, PayrollLite and TeamTalk: 30 each, which leaves
   * 10 for tests, and the three can't run out together. The relay script (apps-script/code-relay.gs)
   * has the same daily limit for this app.
   */
  perDay: 30,
} as const;

/** `__Host-`: only accepted over HTTPS, for this exact host and path "/", never from a subdomain. */
const COOKIE = '__Host-leavedesk-email';
const COOKIE_TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** Domain separation for the fingerprints, so they can't be compared with other sites' hashes. */
const PEPPER = 'leavedesk-shared-demo:v1';

/** The cookie token is 256 random bits, so a plain (unkeyed) hash of it can't be guessed back. */
const tokenFingerprint = (token: string) => createHash('sha256').update(`${PEPPER}\u0000session\u0000${token}`).digest('hex');

function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a, 'hex');
  const y = Buffer.from(b, 'hex');
  return x.length === y.length && timingSafeEqual(x, y);
}

const NOT_CONFIGURED_MESSAGE =
  'Sign-in codes can’t be sent yet: the demo’s email service isn’t set up. Please try again later.';
const DAILY_LIMIT_MESSAGE = 'The demo has sent all the sign-in emails it can today. Please try again tomorrow.';

function emailRequired(): HttpError {
  return new HttpError(401, 'email_required', 'Confirm your work email to use the shared demo.');
}

function rateLimited(message: string, resetAt: Date, now: Date): HttpError {
  const retryAfter = Math.max(1, Math.ceil((resetAt.getTime() - now.getTime()) / 1000));
  return new HttpError(429, 'rate_limited', message, { retryAfter });
}

/** The next midnight in India (UTC+5:30, no daylight saving), when the daily email budget renews. */
function nextIndiaMidnight(now: Date): Date {
  const offset = 330 * MINUTE;
  const local = new Date(now.getTime() + offset);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + 1) - offset);
}

export interface EmailAuthOptions {
  store: AuthStore;
  mailer: Mailer;
  now: () => Date;
  log: (line: string) => void;
  /** The 6-digit code. Tests pass a fixed one. */
  generateCode?: () => string;
  /**
   * Key material for the fingerprints of addresses, network addresses and codes. The live demo passes
   * the email service's secret (the relay secret, or the Brevo key; see chooseMailer), so no extra
   * setting is needed; only a derived HMAC key is used, never the secret itself. A new secret starts
   * the fingerprints afresh: unused codes stop working and the per-address and per-network limits
   * restart (the daily count doesn't).
   */
  secret?: string;
}

export function createEmailAuth({ store, mailer, now, log, generateCode, secret }: EmailAuthOptions) {
  const newCode = generateCode ?? (() => String(randomInt(0, 10 ** CODE_LENGTH)).padStart(CODE_LENGTH, '0'));
  const fingerprintKey = secret?.trim() ? createHmac('sha256', PEPPER).update(secret.trim()).digest() : Buffer.from(PEPPER);
  const fingerprint = (purpose: string, value: string) => createHmac('sha256', fingerprintKey).update(`${purpose}\u0000${value}`).digest('hex');
  let lastSweep = 0;

  /** Deletes expired rows now and then (at most every 10 minutes per function instance). */
  async function sweepSometimes(at: Date): Promise<void> {
    if (at.getTime() - lastSweep < 10 * MINUTE) return;
    lastSweep = at.getTime();
    await store.sweep(at);
  }

  /** The secure-cookie rules browsers apply to HTTPS sites also hold on localhost and 127.0.0.1. */
  function setCookie(res: ServerResponse, token: string, maxAgeMs: number): void {
    res.setHeader('Set-Cookie', `${COOKIE}=${token}; Path=/; Max-Age=${Math.floor(maxAgeMs / 1000)}; HttpOnly; Secure; SameSite=Strict`);
  }

  function clearCookie(res: ServerResponse): void {
    res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`);
  }

  /** This browser's confirmed-email session: the token's fingerprint and expiry, or null. */
  async function currentSession(req: IncomingMessage): Promise<{ tokenHash: string; expiresAt: Date } | null> {
    const token = readCookie(req, COOKIE);
    if (!token || !COOKIE_TOKEN.test(token)) return null;
    const at = now();
    await sweepSometimes(at);
    const tokenHash = tokenFingerprint(token);
    const session = await store.getSession(tokenHash);
    if (!session || session.expiresAt.getTime() <= at.getTime()) return null;
    return { tokenHash, expiresAt: session.expiresAt };
  }

  async function sendCode(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await readBody(req);
    const raw = isObject(body) && typeof body.email === 'string' ? body.email.slice(0, 320) : '';
    const check = checkWorkEmail(raw);
    if (!check.ok) throw new HttpError(422, 'validation', check.message, { fieldErrors: { email: check.message } });
    if (!mailer.configured) throw new HttpError(503, 'unavailable', NOT_CONFIGURED_MESSAGE);

    const at = now();
    await sweepSometimes(at);
    const emailHash = fingerprint('email', check.email);
    const ip = fingerprint('ip', clientIp(req));
    const hourKey = `send:email:${emailHash}`;
    const gapKey = `send:gap:${emailHash}`;

    const gap = await store.hit(gapKey, at, new Date(at.getTime() + RESEND_AFTER_MS));
    if (gap.count > 1) throw rateLimited('A code was just sent to this address. Wait a moment before asking for another.', gap.resetAt, at);
    const perEmail = await store.hit(hourKey, at, new Date(at.getTime() + HOUR));
    if (perEmail.count > LIMITS.perEmailHour) {
      throw rateLimited('Too many codes for this address. Try again later.', perEmail.resetAt, at);
    }
    const perIp = await store.hit(`send:ip:${ip}`, at, new Date(at.getTime() + HOUR));
    if (perIp.count > LIMITS.perIpHour) throw rateLimited('Too many codes requested from this network. Try again later.', perIp.resetAt, at);
    const perDay = await store.hit('send:day', at, nextIndiaMidnight(at));
    if (perDay.count > LIMITS.perDay) throw rateLimited(DAILY_LIMIT_MESSAGE, perDay.resetAt, at);

    const code = newCode();
    const expiresAt = new Date(at.getTime() + CODE_TTL_MS);
    // Stored before sending, so a code that arrives can always be checked.
    await store.putChallenge(emailHash, { codeHash: fingerprint('code', `${emailHash}:${code}`), attempts: 0, sentAt: at, expiresAt });
    try {
      await mailer.send({ to: check.email, code, minutes: Math.round(CODE_TTL_MS / MINUTE) });
    } catch (error) {
      await store.deleteChallenge(emailHash);
      // A failed send shouldn't make the visitor wait a minute before trying again.
      await store.clearLimit(gapKey);
      if (!(error instanceof MailerError)) throw error;
      // The short code only: no address, secret or code.
      log(`[leavedesk-api] sign-in email ${error.reason} (${error.detail})`);
      if (error.reason === 'not_configured') throw new HttpError(503, 'unavailable', NOT_CONFIGURED_MESSAGE);
      // The email service's own allowance for today is used up (e.g. the Gmail account's 100).
      if (error.reason === 'daily_limit') throw rateLimited(DAILY_LIMIT_MESSAGE, nextIndiaMidnight(at), at);
      if (error.reason === 'busy') {
        throw new HttpError(429, 'rate_limited', 'The email service is busy. Please try again in a few minutes.', { retryAfter: 300 });
      }
      if (error.reason === 'rejected') {
        const message = 'This address couldn’t receive the email. Check it, or try another work email.';
        throw new HttpError(422, 'validation', message, { fieldErrors: { email: message } });
      }
      throw new HttpError(503, 'unavailable', 'The sign-in email couldn’t be sent right now. Please try again in a minute.');
    }
    send(res, 200, {
      sent: true,
      expiresAt: expiresAt.toISOString(),
      resendAfter: new Date(at.getTime() + RESEND_AFTER_MS).toISOString(),
      expiresInSeconds: Math.round(CODE_TTL_MS / 1000),
      resendInSeconds: Math.round(RESEND_AFTER_MS / 1000),
    });
  }

  async function verifyCode(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await readBody(req);
    const email = isObject(body) && typeof body.email === 'string' ? normalizeEmail(body.email.slice(0, 320)) : '';
    const code = isObject(body) && typeof body.code === 'string' ? body.code.replace(/\s+/g, '') : '';
    if (!new RegExp(`^\\d{${CODE_LENGTH}}$`).test(code)) {
      const message = `Enter the ${CODE_LENGTH}-digit code from the email.`;
      throw new HttpError(422, 'validation', message, { fieldErrors: { code: message } });
    }
    const at = now();
    const ip = fingerprint('ip', clientIp(req));
    const perIp = await store.hit(`verify:ip:${ip}`, at, new Date(at.getTime() + 10 * MINUTE));
    if (perIp.count > LIMITS.verifyPerIp10Min) throw rateLimited('Too many tries. Wait a few minutes, then try again.', perIp.resetAt, at);

    const emailHash = fingerprint('email', email);
    const challenge = await store.attemptChallenge(emailHash);
    const invalid = (message: string) => new HttpError(422, 'validation', message, { fieldErrors: { code: message } });
    if (!challenge) throw invalid('That code isn’t valid any more. Ask for a new code.');
    if (challenge.expiresAt.getTime() <= at.getTime()) {
      await store.deleteChallenge(emailHash);
      throw invalid('That code has expired. Ask for a new code.');
    }
    if (challenge.attempts > CODE_MAX_ATTEMPTS) {
      await store.deleteChallenge(emailHash);
      throw invalid('Too many wrong codes. Ask for a new code.');
    }
    const codeHash = fingerprint('code', `${emailHash}:${code}`);
    if (!sameHash(codeHash, challenge.codeHash)) {
      const left = CODE_MAX_ATTEMPTS - challenge.attempts;
      if (left <= 0) {
        await store.deleteChallenge(emailHash);
        throw invalid('Too many wrong codes. Ask for a new code.');
      }
      throw invalid(`That code isn’t right. ${left === 1 ? '1 try' : `${left} tries`} left.`);
    }
    if (!(await store.consumeChallenge(emailHash, codeHash))) throw invalid('That code isn’t valid any more. Ask for a new code.');

    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(at.getTime() + SESSION_TTL_MS);
    await store.createSession(tokenFingerprint(token), { createdAt: at, expiresAt });
    // Replaces an older confirmation of this browser, if any.
    const previous = readCookie(req, COOKIE);
    if (previous && COOKIE_TOKEN.test(previous) && previous !== token) await store.deleteSession(tokenFingerprint(previous));
    setCookie(res, token, SESSION_TTL_MS);
    send(res, 200, { verified: true, expiresAt: expiresAt.toISOString() });
  }

  async function status(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const session = await currentSession(req);
    send(res, 200, session ? { verified: true, expiresAt: session.expiresAt.toISOString() } : { verified: false, expiresAt: null });
  }

  async function forget(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const token = readCookie(req, COOKIE);
    if (token && COOKIE_TOKEN.test(token)) await store.deleteSession(tokenFingerprint(token));
    clearCookie(res);
    send(res, 204);
  }

  return {
    /** Answers the /auth/email* paths. Returns false for any other path. */
    async route(path: string, method: string, req: IncomingMessage, res: ServerResponse): Promise<boolean> {
      const endpoints: Record<string, Partial<Record<string, () => Promise<void>>>> = {
        '/auth/email/code': { POST: () => sendCode(req, res) },
        '/auth/email/verify': { POST: () => verifyCode(req, res) },
        '/auth/email': { GET: () => status(req, res), DELETE: () => forget(req, res) },
      };
      const handlers = endpoints[path];
      if (!handlers) return false;
      const run = handlers[method];
      if (!run) throw new HttpError(405, 'validation', 'This endpoint does not support that method.');
      await run();
      return true;
    },

    /** Throws 401 email_required unless this browser has confirmed a work email. */
    async require(req: IncomingMessage): Promise<void> {
      if (!(await currentSession(req))) throw emailRequired();
    },

    /** Which email service sends the codes, for /api/health: a short code if none is set up, never a setting. */
    emailStatus(): { email: string; emailCode?: string } {
      if (mailer.configured) return { email: mailer.service ?? 'configured' };
      return { email: 'not_configured', emailCode: mailer.problem ?? 'EMAIL_NOT_CONFIGURED' };
    },
  };
}
