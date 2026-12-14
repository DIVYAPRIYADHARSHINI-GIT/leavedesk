// This verification flow is a localhost demonstration. The fake inbox is served in the response.
// The production entry never loads it. A staff role is always resolved from the server's directory.
import { createHash, createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Pool } from 'pg';
import { RECRUITMENT_API, type RecruitmentSession } from '../../src/lib/recruitmentTypes';
import { HttpError, isObject, readCookie } from '../http';
import { EXISTING_ACCOUNT_IDS, findDemoStaff, isSampleAddress } from './fixtures';
import { enqueueJob, inTransaction } from './queue';

const MAX_ATTEMPTS = 5;
const CHALLENGE_TTL_MS = 10 * 60_000;
const SESSION_TTL_MS = 8 * 60 * 60_000;
const COOKIE = 'leavedesk-recruitment-local';
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');

function writeCookie(res: ServerResponse, token: string, maxAge: number): void {
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; Path=${RECRUITMENT_API}; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Strict`);
}

function invalidCode(): HttpError {
  return new HttpError(422, 'invalid_code', 'That demo code is invalid or has expired. Check the code or request a new one.');
}

/** The local operator supplies only a fictional mailbox. A blank setting disables the alert. */
export function createDemoAuth(pool: Pool, now: () => Date, configuredAdmin: string) {
  const admin = configuredAdmin.trim().toLowerCase();
  if (admin && !isSampleAddress(admin)) throw new Error('The local ADMIN_ALERT_EMAIL must be a fictional .example address.');
  // Short-lived pending codes do not survive a server restart. Session and first-login records do.
  const challengeKey = randomBytes(32);
  const hashCode = (id: string, code: string) => createHmac('sha256', challengeKey).update(`${id}:${code}`).digest();

  async function session(req: IncomingMessage): Promise<RecruitmentSession | null> {
    const token = readCookie(req, COOKIE);
    if (!token || !TOKEN.test(token)) return null;
    const { rows: [row] } = await pool.query<{ staff_id: string; provided_name: string }>(
      'SELECT staff_id, provided_name FROM recruitment_local.sessions WHERE token_hash = $1 AND expires_at > $2',
      [tokenHash(token), now()],
    );
    const staff = row && findDemoStaff(row.staff_id);
    return staff ? { ...staff, displayName: row.provided_name } : null;
  }

  return {
    session,
    async issue(body: unknown) {
      const staff = isObject(body) && typeof body.accountId === 'string' ? findDemoStaff(body.accountId) : undefined;
      if (!staff) throw new HttpError(422, 'invalid_account', 'Choose a fictional staff account for this sandbox.');
      const id = randomUUID();
      const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
      const at = now();
      await inTransaction(pool, async (client) => {
        // Bound the number of active challenges, even if two requests arrive together.
        await client.query('SELECT pg_advisory_xact_lock(127934855, 702)');
        await client.query('DELETE FROM recruitment_local.challenges WHERE expires_at <= $1', [at]);
        const count = await client.query('SELECT id FROM recruitment_local.challenges WHERE staff_id = $1 LIMIT 10', [staff.id]);
        if (count.rows.length >= 10) throw new HttpError(429, 'rate_limited', 'Too many pending demo codes. Wait for an old code to expire.');
        await client.query(
          'INSERT INTO recruitment_local.challenges (id, staff_id, code_hash, expires_at) VALUES ($1, $2, $3, $4)',
          [id, staff.id, hashCode(id, code).toString('hex'), new Date(at.getTime() + CHALLENGE_TTL_MS)],
        );
      });
      // This is the fake inbox, not a log, and this branch is not deployable through the leave API.
      return { challengeId: id, demoCode: code };
    },
    async verify(body: unknown, req: IncomingMessage, res: ServerResponse): Promise<RecruitmentSession> {
      if (!isObject(body) || typeof body.challengeId !== 'string' || !UUID.test(body.challengeId) ||
          typeof body.code !== 'string' || !/^\d{6}$/.test(body.code)) throw invalidCode();
      if (body.acknowledged !== true) throw new HttpError(422, 'notice_required', 'Acknowledge the sandbox notice before signing in.');
      const displayName = typeof body.displayName === 'string' ? body.displayName.trim().normalize('NFC') : '';
      if (!displayName || displayName.length > 100 || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(displayName)) {
        throw new HttpError(422, 'validation', 'Enter a fictional display name of up to 100 characters.', {
          fieldErrors: { displayName: 'Enter a fictional display name of up to 100 characters.' },
        });
      }
      const { challengeId, code } = body;
      const at = now();
      const token = randomBytes(32).toString('base64url');
      const previous = readCookie(req, COOKIE);
      const account = await inTransaction(pool, async (client) => {
        const { rows: [row] } = await client.query<{ staff_id: string; code_hash: string; expires_at: Date; attempts: number }>(
          'SELECT staff_id, code_hash, expires_at, attempts FROM recruitment_local.challenges WHERE id = $1 FOR UPDATE', [challengeId],
        );
        if (!row || row.attempts >= MAX_ATTEMPTS || row.expires_at.getTime() <= at.getTime()) return null;
        const staff = findDemoStaff(row.staff_id);
        if (!staff) return null;
        const expected = Buffer.from(row.code_hash, 'hex');
        if (expected.length !== 32 || !timingSafeEqual(expected, hashCode(challengeId, code))) {
          await client.query('UPDATE recruitment_local.challenges SET attempts = attempts + 1 WHERE id = $1', [challengeId]);
          return null; // Commit the failed attempt, but never create a session, activity marker or alert.
        }
        await client.query('DELETE FROM recruitment_local.challenges WHERE id = $1', [challengeId]);
        await client.query('DELETE FROM recruitment_local.sessions WHERE expires_at <= $1', [at]);
        if (previous && TOKEN.test(previous)) await client.query('DELETE FROM recruitment_local.sessions WHERE token_hash = $1', [tokenHash(previous)]);
        await client.query(
          'INSERT INTO recruitment_local.sessions (token_hash, staff_id, provided_name, expires_at) VALUES ($1, $2, $3, $4)',
          [tokenHash(token), staff.id, displayName, new Date(at.getTime() + SESSION_TTL_MS)],
        );
        const first = await client.query(
          'INSERT INTO recruitment_local.first_verified_sign_ins (staff_id, observed_at) VALUES ($1, $2) ON CONFLICT (staff_id) DO NOTHING',
          [staff.id, at],
        );
        if (first.rowCount === 1 && admin && !EXISTING_ACCOUNT_IDS.has(staff.id)) {
          await enqueueJob(client, {
            kind: 'first_login', staffId: staff.id, recipient: admin, dueAt: at, now: at,
            payload: { providedName: displayName, verifiedEmail: staff.email, signedInAt: at.toISOString() },
          });
        }
        return { ...staff, displayName };
      });
      if (!account) throw invalidCode();
      writeCookie(res, token, SESSION_TTL_MS / 1000);
      return account;
    },
    async signOut(req: IncomingMessage, res: ServerResponse) {
      const token = readCookie(req, COOKIE);
      if (token && TOKEN.test(token)) await pool.query('DELETE FROM recruitment_local.sessions WHERE token_hash = $1', [tokenHash(token)]);
      writeCookie(res, '', 0);
    },
  };
}
