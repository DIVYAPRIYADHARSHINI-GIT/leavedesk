// Postgres storage for LeaveDesk's shared demo: the whole demo company (employees, leave requests,
// holidays, policies, notifications) is kept as one versioned JSON document in one table row. The
// API loads it, lets the same business rules as the browser app make the change, and writes it back
// with optimistic locking, so the rules cannot drift between the two and concurrent writes can't
// overwrite each other.
//
// The work-email sign-in (emailAuth.ts) keeps its codes, confirmed-browser sessions and rate-limit
// counters in three more small tables, through the same connection. They hold fingerprints, counts
// and times only, never an email address, a code or a cookie.
//
// Connection: the PostgreSQL connection string is read from the DATABASE_URL environment variable
// (set in Vercel's project settings). It is never logged or returned. TLS is required, and the
// server certificate is checked against Supabase's public root CA (see supabaseCa.ts).

import pg from 'pg';
import type { MockDb } from '../src/services/mock/seed';
import { isMockDb } from '../src/services/mock/storage';
import { ConflictError, DatabaseUnavailableError, type AuthStore, type StateStore, type StoredState } from './state';
import { SUPABASE_ROOT_CA } from './supabaseCa';

const TABLE = 'leavedesk_state';
const ROW_ID = 'demo';
const CODES = 'leavedesk_email_codes';
const SESSIONS = 'leavedesk_email_sessions';
const LIMITS = 'leavedesk_rate_limits';

/** pg options for DATABASE_URL. Exported for tests: no connection is made. */
export function connectionOptions(raw: string | undefined): pg.PoolConfig {
  if (!raw || !raw.trim()) throw new DatabaseUnavailableError('not_configured', 'DATABASE_URL_MISSING');
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    // Never echo the value: it contains the password.
    throw new DatabaseUnavailableError('not_configured', 'DATABASE_URL_INVALID');
  }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    throw new DatabaseUnavailableError('not_configured', 'DATABASE_URL_NOT_POSTGRES');
  }
  if (!url.hostname || !url.username || !url.password) {
    throw new DatabaseUnavailableError('not_configured', 'DATABASE_URL_INCOMPLETE');
  }
  // TLS is set up below. Query options would override it (sslmode=...) or be sent when connecting,
  // which Supabase's transaction pooler can refuse, so only the user, password, host, port and
  // database name are kept.
  url.search = '';
  url.hash = '';
  return {
    connectionString: url.toString(),
    ssl: { ca: SUPABASE_ROOT_CA, rejectUnauthorized: true },
    // One connection per function instance; Supabase's pooler shares the real database connections.
    max: 1,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
    // A client-side limit: pg sends nothing to the server for it.
    query_timeout: 15_000,
  };
}

/**
 * A short, safe description of a driver error: an SQLSTATE (e.g. 28P01 wrong password) or a Node
 * network code (e.g. ENOTFOUND). Never the driver's message, which may repeat connection details.
 */
export function errorCode(error: unknown): string {
  if (error && typeof error === 'object') {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string' && /^[A-Z0-9_]{2,40}$/i.test(code)) return code.toUpperCase();
    const message = (error as { message?: unknown }).message;
    if (typeof message === 'string') {
      if (/timeout/i.test(message)) return 'TIMEOUT';
      if (/certificate|self[- ]signed|unable to verify/i.test(message)) return 'TLS_CERTIFICATE';
      if (/terminated|ended unexpectedly|connection closed|ECONNRESET/i.test(message)) return 'CONNECTION_CLOSED';
      if (/tenant or user not found/i.test(message)) return 'TENANT_NOT_FOUND';
    }
  }
  return 'UNKNOWN';
}

/**
 * Codes that mean the setting itself is wrong (fixed in Vercel's settings) rather than the database
 * being unavailable for a while: wrong password, unknown database, unknown host. "Tenant or user not
 * found" is not in this list: Supabase's pooler also answers it while a project is paused.
 */
const CONFIG_CODES = new Set(['28P01', '3D000', 'ENOTFOUND']);

export interface PostgresStores {
  /** The demo company (one JSON row). */
  state: StateStore;
  /** Sign-in codes, confirmed-browser sessions and rate limits. */
  auth: AuthStore;
}

/** The demo data and the sign-in tables over one connection pool (the Vercel entry, api.ts). */
export function createPostgresStores(raw: string | undefined = process.env.DATABASE_URL): PostgresStores {
  let pool: pg.Pool | null = null;
  return storesOverPool(() => {
    if (pool) return pool;
    pool = new pg.Pool(connectionOptions(raw));
    // An idle connection dropped by the pooler must not crash the function; the next query reconnects.
    pool.on('error', () => undefined);
    return pool;
  });
}

/** The demo data store alone. */
export function createPostgresStore(raw: string | undefined = process.env.DATABASE_URL): StateStore {
  return createPostgresStores(raw).state;
}

/**
 * Both stores over a pool the caller provides. The live demo uses createPostgresStores (TLS and the
 * pinned certificate); this is exported for checking the SQL against a throwaway local database.
 */
export function storesOverPool(getPool: () => pg.Pool): PostgresStores {
  let tableReady: Promise<void> | null = null;
  let authReady: Promise<void> | null = null;

  async function query<R extends pg.QueryResultRow>(text: string, values: unknown[] = []): Promise<pg.QueryResult<R>> {
    try {
      // Unnamed queries only: the transaction pooler (port 6543) does not keep prepared statements.
      return await getPool().query<R>(text, values);
    } catch (error) {
      if (error instanceof DatabaseUnavailableError) throw error;
      const code = errorCode(error);
      throw new DatabaseUnavailableError(CONFIG_CODES.has(code) ? 'not_configured' : 'unreachable', code);
    }
  }

  function ensureTable(): Promise<void> {
    tableReady ??= query(
      `create table if not exists ${TABLE} (
         id text primary key,
         data jsonb not null,
         version bigint not null default 1,
         updated_at timestamptz not null default now()
       )`,
    )
      // Supabase can publish tables in the public schema through its web API. Row Level Security with
      // no policies keeps that API out; this server connects as the table owner and is not affected.
      .then(() => query(`alter table ${TABLE} enable row level security`))
      .then(() => undefined)
      .catch((error: unknown) => {
        tableReady = null;
        throw error;
      });
    return tableReady;
  }

  function ensureAuthTables(): Promise<void> {
    // One statement per query (the transaction pooler is happiest that way), once per function instance.
    const statements = [
      `create table if not exists ${CODES} (
         email_hash text primary key,
         code_hash text not null,
         attempts integer not null default 0,
         sent_at timestamptz not null,
         expires_at timestamptz not null
       )`,
      `create table if not exists ${SESSIONS} (
         token_hash text primary key,
         created_at timestamptz not null,
         expires_at timestamptz not null
       )`,
      `create table if not exists ${LIMITS} (
         key text primary key,
         count integer not null,
         reset_at timestamptz not null
       )`,
      // Row Level Security with no policies, as for the demo data: Supabase's web API can't read them.
      `alter table ${CODES} enable row level security`,
      `alter table ${SESSIONS} enable row level security`,
      `alter table ${LIMITS} enable row level security`,
    ];
    authReady ??= statements
      .reduce<Promise<unknown>>((previous, text) => previous.then(() => query(text)), Promise.resolve())
      .then(() => undefined)
      .catch((error: unknown) => {
        authReady = null;
        throw error;
      });
    return authReady;
  }

  const state: StateStore = {
    async load(knownVersion?: number | null): Promise<StoredState | null> {
      await ensureTable();
      // The data only comes back when it changed since the caller's copy: most requests download a
      // version number, not the whole document.
      const result = await query<{ version: string; data: unknown }>(
        `select version, case when version = $2 then null else data end as data from ${TABLE} where id = $1`,
        [ROW_ID, knownVersion ?? null],
      );
      const row = result.rows[0];
      if (!row) return null;
      const version = Number(row.version);
      if (row.data === null && knownVersion === version) return { version };
      return { version, db: isMockDb(row.data) ? row.data : null };
    },

    async save(db: MockDb, expectedVersion: number | null): Promise<number> {
      await ensureTable();
      const json = JSON.stringify(db);
      const result =
        expectedVersion === null
          ? // First save: only if no other request created the row in the meantime.
            await query<{ version: string }>(
              `insert into ${TABLE} (id, data, version, updated_at) values ($1, $2::jsonb, 1, now())
               on conflict (id) do nothing
               returning version`,
              [ROW_ID, json],
            )
          : await query<{ version: string }>(
              `update ${TABLE} set data = $2::jsonb, version = version + 1, updated_at = now()
               where id = $1 and version = $3
               returning version`,
              [ROW_ID, json, expectedVersion],
            );
      if (result.rows.length === 0) throw new ConflictError();
      return Number(result.rows[0].version);
    },

    async ping(): Promise<void> {
      await query('select 1');
    },
  };

  const auth: AuthStore = {
    async hit(key, now, windowEndsAt) {
      await ensureAuthTables();
      // One statement, so requests at the same moment can't both see the old count.
      const result = await query<{ count: number; reset_at: Date }>(
        `insert into ${LIMITS} as l (key, count, reset_at) values ($1, 1, $3::timestamptz)
         on conflict (key) do update set
           count = case when l.reset_at <= $2::timestamptz then 1 else l.count + 1 end,
           reset_at = case when l.reset_at <= $2::timestamptz then excluded.reset_at else l.reset_at end
         returning count, reset_at`,
        [key, now, windowEndsAt],
      );
      const row = result.rows[0];
      return { count: Number(row.count), resetAt: new Date(row.reset_at) };
    },

    async clearLimit(key) {
      await ensureAuthTables();
      await query(`delete from ${LIMITS} where key = $1`, [key]);
    },

    async putChallenge(emailHash, challenge) {
      await ensureAuthTables();
      await query(
        `insert into ${CODES} (email_hash, code_hash, attempts, sent_at, expires_at)
         values ($1, $2, $3, $4::timestamptz, $5::timestamptz)
         on conflict (email_hash) do update set
           code_hash = excluded.code_hash, attempts = excluded.attempts,
           sent_at = excluded.sent_at, expires_at = excluded.expires_at`,
        [emailHash, challenge.codeHash, challenge.attempts, challenge.sentAt, challenge.expiresAt],
      );
    },

    async attemptChallenge(emailHash) {
      await ensureAuthTables();
      const result = await query<{ code_hash: string; attempts: number; sent_at: Date; expires_at: Date }>(
        `update ${CODES} set attempts = attempts + 1 where email_hash = $1
         returning code_hash, attempts, sent_at, expires_at`,
        [emailHash],
      );
      const row = result.rows[0];
      if (!row) return null;
      return { codeHash: row.code_hash, attempts: Number(row.attempts), sentAt: new Date(row.sent_at), expiresAt: new Date(row.expires_at) };
    },

    async consumeChallenge(emailHash, codeHash) {
      await ensureAuthTables();
      const result = await query(`delete from ${CODES} where email_hash = $1 and code_hash = $2 returning email_hash`, [emailHash, codeHash]);
      return result.rows.length === 1;
    },

    async deleteChallenge(emailHash) {
      await ensureAuthTables();
      await query(`delete from ${CODES} where email_hash = $1`, [emailHash]);
    },

    async createSession(tokenHash, session) {
      await ensureAuthTables();
      await query(
        `insert into ${SESSIONS} (token_hash, created_at, expires_at) values ($1, $2::timestamptz, $3::timestamptz)
         on conflict (token_hash) do nothing`,
        [tokenHash, session.createdAt, session.expiresAt],
      );
    },

    async getSession(tokenHash) {
      await ensureAuthTables();
      const result = await query<{ created_at: Date; expires_at: Date }>(
        `select created_at, expires_at from ${SESSIONS} where token_hash = $1`,
        [tokenHash],
      );
      const row = result.rows[0];
      return row ? { createdAt: new Date(row.created_at), expiresAt: new Date(row.expires_at) } : null;
    },

    async deleteSession(tokenHash) {
      await ensureAuthTables();
      await query(`delete from ${SESSIONS} where token_hash = $1`, [tokenHash]);
    },

    async sweep(now) {
      await ensureAuthTables();
      await query(
        `with old_codes as (delete from ${CODES} where expires_at <= $1::timestamptz),
              old_sessions as (delete from ${SESSIONS} where expires_at <= $1::timestamptz)
         delete from ${LIMITS} where reset_at <= $1::timestamptz`,
        [now],
      );
    },
  };

  return { state, auth };
}
