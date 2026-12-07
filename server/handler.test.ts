// Tests for the shared-demo API, run without any database: the real handler, over HTTP, on the
// in-memory store (the same locking rules as the Postgres store) at a fixed "now".

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createSeed, DEMO_USERS } from '../src/services/mock/seed';
import { createHandler } from './handler';
import { createMemoryStore, type MemoryStore } from './memoryStore';
import { ConflictError, DatabaseUnavailableError, type StateStore } from './state';
import { connectionOptions, errorCode } from './store';

// Tue 1 Dec 2026, 15:58 India time (UTC+5:30).
const NOW = new Date('2026-12-01T10:28:00Z');
const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))));
});

async function start(store: StateStore, now: () => Date = () => NOW, log: string[] = []) {
  const server = createServer(createHandler({ store, now, log: (line) => log.push(line) }));
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return async function call(method: string, path: string, options: { role?: 'employee' | 'manager' | 'hr'; body?: unknown; raw?: string } = {}) {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (options.role) {
      headers['X-LeaveDesk-User'] = DEMO_USERS[options.role];
      headers['X-LeaveDesk-Role'] = options.role;
    }
    if (options.body !== undefined || options.raw !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(`${base}/api${path}`, {
      method,
      headers,
      body: options.raw ?? (options.body === undefined ? undefined : JSON.stringify(options.body)),
    });
    const text = await response.text();
    return { status: response.status, body: text ? (JSON.parse(text) as Record<string, unknown> & unknown[]) : null, headers: response.headers };
  };
}

describe('shared-demo API', () => {
  let store: MemoryStore;

  it('seeds the database on first use and signs in a demo role without a password', async () => {
    store = createMemoryStore();
    const call = await start(store);
    const accounts = await call('GET', '/auth/demo-accounts');
    expect(accounts.status).toBe(200);
    expect((accounts.body as unknown as { role: string }[]).map((a) => a.role)).toEqual(['employee', 'manager', 'hr']);
    expect(store.peek()?.version).toBe(1);
    expect(store.peek()?.db?.seededOn).toBe('2026-12-01');

    const session = await call('POST', '/auth/session', { body: { role: 'manager' } });
    expect(session.status).toBe(200);
    expect(session.body).toMatchObject({ userId: DEMO_USERS.manager, role: 'manager', user: { name: 'Arjun Mehta' } });
    expect(store.peek()?.version).toBe(1);
  });

  it('answers 401 without a role, and uses the role sent by the tab', async () => {
    store = createMemoryStore();
    const call = await start(store);
    expect((await call('GET', '/me/leaves')).status).toBe(401);
    expect((await call('GET', '/auth/session')).body).toBeNull();
    const session = await call('GET', '/auth/session', { role: 'hr' });
    expect(session.body).toMatchObject({ role: 'hr', userId: DEMO_USERS.hr });
    // Only the three demo people can be chosen.
    const forged = await fetch(`http://127.0.0.1:${(servers[0].address() as AddressInfo).port}/api/me/leaves`, {
      headers: { 'X-LeaveDesk-User': 'emp-005', 'X-LeaveDesk-Role': 'hr' },
    });
    expect(forged.status).toBe(401);
  });

  it('runs apply -> approve across roles and stores each change once', async () => {
    store = createMemoryStore();
    const call = await start(store);
    const applied = await call('POST', '/leaves', {
      role: 'employee',
      body: { type: 'casual', from: '2026-12-08', to: '2026-12-08', halfDay: null, reason: 'Bank work at the branch', attachment: null },
    });
    expect(applied.status).toBe(200);
    expect(applied.body).toMatchObject({ status: 'pending', days: 1, approverId: DEMO_USERS.manager });
    const id = (applied.body as unknown as { id: string }).id;
    expect(store.peek()?.version).toBe(2);

    const queue = await call('GET', '/approvals?scope=mine', { role: 'manager' });
    expect((queue.body as unknown as { request: { id: string } }[]).some((item) => item.request.id === id)).toBe(true);
    expect(store.peek()?.version).toBe(2);

    const decided = await call('POST', `/leaves/${id}/decision`, { role: 'manager', body: { decision: 'approved', comment: 'Sure' } });
    expect(decided.body).toMatchObject({ status: 'approved', decidedBy: DEMO_USERS.manager });
    expect(store.peek()?.version).toBe(3);

    const notes = await call('GET', '/me/notifications', { role: 'employee' });
    expect((notes.body as unknown as { kind: string; leaveId: string }[])[0]).toMatchObject({ kind: 'leave_approved', leaveId: id });
  });

  it('keeps the business rules and their field errors', async () => {
    store = createMemoryStore();
    const call = await start(store);
    const overlap = await call('POST', '/leaves', {
      role: 'employee',
      body: { type: 'casual', from: '2026-12-22', to: '2026-12-22', halfDay: null, reason: 'Errand in town', attachment: null },
    });
    expect(overlap.status).toBe(422);
    expect(overlap.body).toMatchObject({ code: 'validation', fieldErrors: { from: expect.stringMatching(/overlap/) } });
    expect((await call('GET', '/approvals', { role: 'employee' })).status).toBe(403);
    const reject = await call('POST', '/leaves/LV-1/decision', { role: 'manager', body: { decision: 'maybe' } });
    expect(reject.status).toBe(400);
    expect(store.peek()?.version).toBe(1);
  });

  it('rejects malformed requests with 400s, not server errors', async () => {
    store = createMemoryStore();
    const call = await start(store);
    expect((await call('POST', '/leaves', { role: 'employee', raw: '{not json' })).status).toBe(400);
    expect((await call('POST', '/leaves', { role: 'employee', body: { type: 'holiday' } })).status).toBe(400);
    expect((await call('POST', '/leaves', { role: 'employee', body: { type: 'casual', attachment: 'x' } })).status).toBe(400);
    expect((await call('GET', '/me/balances?year=abc', { role: 'employee' })).status).toBe(400);
    expect((await call('PUT', '/policies', { role: 'hr', body: { not: 'a list' } })).status).toBe(400);
    expect((await call('POST', '/holidays', { role: 'hr', body: { date: '2026-12-31', name: 'x', kind: 'festival' } })).status).toBe(400);
    expect((await call('POST', '/holidays/impact', { role: 'hr', body: { op: 'explode' } })).status).toBe(400);
    expect((await call('GET', '/nowhere')).status).toBe(404);
    expect((await call('DELETE', '/teams')).status).toBe(405);
    expect((await call('POST', '/leaves', { role: 'employee', raw: JSON.stringify({ reason: 'x'.repeat(70 * 1024) }) })).status).toBe(413);
    const policies = await call('PUT', '/policies', { role: 'hr', body: [{ type: 'casual', yearlyQuota: 'ten' }] });
    expect(policies.status).toBe(422);
  });

  it('puts the sample data back on the first request of a new day (India time)', async () => {
    store = createMemoryStore();
    let now = NOW;
    const call = await start(store, () => now);
    await call('POST', '/leaves/LV-1/cancel', { role: 'employee', body: {} });
    await call('POST', '/me/notifications/read-all', { role: 'employee' });
    const changed = store.peek()!;
    expect(changed.version).toBeGreaterThan(1);

    // 23:59 IST on the same day: no reset.
    now = new Date('2026-12-01T18:29:00Z');
    await call('GET', '/me/notifications', { role: 'employee' });
    expect(store.peek()?.version).toBe(changed.version);

    // 00:01 IST the next day (still 1 Dec in UTC): fresh sample data.
    now = new Date('2026-12-01T18:31:00Z');
    const notes = await call('GET', '/me/notifications', { role: 'employee' });
    expect(notes.status).toBe(200);
    expect(store.peek()?.version).toBe(changed.version + 1);
    expect(store.peek()?.db?.seededOn).toBe('2026-12-02');
    expect(JSON.stringify(store.peek()?.db)).toBe(JSON.stringify(createSeed(now)));
  });

  it('replaces data from an older app version', async () => {
    store = createMemoryStore({ db: null, version: 7 });
    const call = await start(store);
    expect((await call('GET', '/teams', { role: 'employee' })).status).toBe(200);
    expect(store.peek()).toMatchObject({ version: 8, db: { seededOn: '2026-12-01' } });
  });

  it('has no early-reset endpoint: visitors cannot wipe the shared data', async () => {
    store = createMemoryStore();
    const call = await start(store);
    await call('POST', '/me/notifications/read-all', { role: 'employee' });
    const before = store.peek()!.version;
    expect((await call('POST', '/demo/reset', { role: 'hr' })).status).toBe(404);
    expect(store.peek()?.version).toBe(before);
  });

  it('reads the path from the __path parameter when Vercel hands the function /api', async () => {
    store = createMemoryStore();
    const call = await start(store);
    const viaParam = await call('GET', '?__path=teams&x=1', { role: 'employee' });
    expect(viaParam.status).toBe(200);
    expect((viaParam.body as unknown as { id: string }[]).length).toBe(5);
    const nested = await call('GET', '?__path=me/balances&year=2026', { role: 'employee' });
    expect(nested.status).toBe(200);
  });

  it('retries on the fresh copy when another request saved first, so no change is lost', async () => {
    const inner = createMemoryStore();
    let raced = false;
    // Simulates another visitor saving between this request's load and save.
    const racing: StateStore = {
      load: (known) => inner.load(known),
      ping: () => inner.ping(),
      async save(db, expected) {
        if (!raced && expected !== null) {
          raced = true;
          const other = (await inner.load())!;
          const otherDb = other.db!;
          otherDb.notifications = otherDb.notifications.map((n) => ({ ...n, read: true }));
          await inner.save(otherDb, other.version);
        }
        return inner.save(db, expected);
      },
    };
    const call = await start(racing);
    const applied = await call('POST', '/leaves', {
      role: 'employee',
      body: { type: 'casual', from: '2026-12-08', to: '2026-12-08', halfDay: null, reason: 'Bank work at the branch', attachment: null },
    });
    expect(applied.status).toBe(200);
    const saved = inner.peek()!.db!;
    // Both changes are there: the other visitor's and this one.
    expect(saved.leaves.some((l) => l.id === (applied.body as unknown as { id: string }).id)).toBe(true);
    expect(saved.notifications.filter((n) => n.kind !== 'leave_requested' || n.leaveId !== (applied.body as unknown as { id: string }).id).every((n) => n.read)).toBe(true);
    // 1 seed, 2 the other visitor, 3 this request (saved on the second try).
    expect(inner.peek()?.version).toBe(3);
  });

  it('gives up with a 409 when the data keeps changing', async () => {
    const inner = createMemoryStore();
    const call = await start({
      load: (known) => inner.load(known),
      ping: () => inner.ping(),
      save: async (db, expected) => {
        if (expected === null) return inner.save(db, expected);
        throw new ConflictError();
      },
    });
    const result = await call('POST', '/me/notifications/read-all', { role: 'employee' });
    expect(result.status).toBe(409);
    expect(result.body).toMatchObject({ code: 'conflict' });
  });

  it('downloads the data only when it changed (egress on the free plan)', async () => {
    store = createMemoryStore();
    const call = await start(store);
    for (let i = 0; i < 5; i += 1) await call('GET', '/dashboard/employee', { role: 'employee' });
    // The first request seeded (no download); the rest only compared versions.
    expect(store.fullLoads).toBe(0);
    await call('POST', '/me/notifications/read-all', { role: 'manager' });
    await call('GET', '/me/notifications', { role: 'manager' });
    expect(store.fullLoads).toBe(0);
    // Another instance changed the data: this one downloads it once, then compares versions again.
    const other = (await store.load())!;
    await store.save({ ...other.db!, notifications: [] }, other.version);
    const notes = await call('GET', '/me/notifications', { role: 'manager' });
    expect(notes.body).toEqual([]);
    await call('GET', '/me/notifications', { role: 'manager' });
    expect(store.fullLoads).toBe(2);
  });

  it('answers 503 with a plain message when the database is down, without leaking details', async () => {
    const log: string[] = [];
    const down: StateStore = {
      load: async () => {
        throw new DatabaseUnavailableError('unreachable', 'ETIMEDOUT');
      },
      save: async () => {
        throw new DatabaseUnavailableError('unreachable', 'ETIMEDOUT');
      },
      ping: async () => {
        throw new DatabaseUnavailableError('unreachable', 'ETIMEDOUT');
      },
    };
    const call = await start(down, () => NOW, log);
    const accounts = await call('GET', '/auth/demo-accounts');
    expect(accounts.status).toBe(503);
    expect(accounts.headers.get('retry-after')).toBe('30');
    expect(accounts.body).toEqual({
      code: 'unavailable',
      message: "The demo database can't be reached right now. It may be starting up or paused. Please try again in a minute.",
    });
    const health = await call('GET', '/health');
    expect(health.status).toBe(503);
    expect(health.body).toEqual({ ok: false, database: 'unreachable', code: 'ETIMEDOUT' });
    expect(log).toEqual(['[leavedesk-api] database unreachable (ETIMEDOUT)']);
  });

  it('reports a missing DATABASE_URL as "not configured"', async () => {
    const { createPostgresStore } = await import('./store');
    // '' rather than undefined: an explicit undefined would fall back to the real DATABASE_URL.
    const call = await start(createPostgresStore(''));
    const health = await call('GET', '/health');
    expect(health.status).toBe(503);
    expect(health.body).toEqual({ ok: false, database: 'not_configured', code: 'DATABASE_URL_MISSING' });
    const page = await call('GET', '/teams', { role: 'employee' });
    expect(page.body).toMatchObject({ code: 'unavailable', message: expect.stringMatching(/isn't set up correctly/) });
  });

  it('turns unexpected errors into a generic 500', async () => {
    const log: string[] = [];
    const broken: StateStore = {
      load: async () => {
        throw new TypeError('secret detail');
      },
      save: async () => 1,
      ping: async () => {},
    };
    const call = await start(broken, () => NOW, log);
    const result = await call('GET', '/teams', { role: 'employee' });
    expect(result.status).toBe(500);
    expect(JSON.stringify(result.body)).not.toContain('secret');
    expect(log).toEqual(['[leavedesk-api] unexpected TypeError']);
  });
});

describe('Postgres connection settings', () => {
  // Made-up values only. The test addresses are put together from their parts at run time, so this
  // file contains no connection string, not even a fake one. Assertions compare them with `=== … true`
  // so a failure doesn't print them either.
  function fakeAddress(parts: { protocol?: string; username?: string; password?: string; search?: string } = {}): string {
    const url = new URL(`${parts.protocol ?? 'postgresql:'}//`);
    url.hostname = 'db.example.test';
    url.port = '6543';
    url.pathname = '/postgres';
    if (parts.username !== undefined) url.username = parts.username;
    if (parts.password !== undefined) url.password = parts.password;
    if (parts.search !== undefined) url.search = parts.search;
    return url.toString();
  }
  const sample = fakeAddress({ username: 'demo.user', password: 's3cretPassw0rd' });

  it('verifies TLS against the pinned Supabase CA and drops options from the URL', () => {
    const withOptions = fakeAddress({
      username: 'demo.user',
      password: 's3cretPassw0rd',
      search: '?sslmode=disable&options=-c%20statement_timeout%3D0',
    });
    const options = connectionOptions(withOptions);
    expect(options.connectionString === sample).toBe(true);
    expect(options.ssl).toMatchObject({ rejectUnauthorized: true, ca: expect.stringContaining('BEGIN CERTIFICATE') });
    expect(options.max).toBe(1);
    // Nothing that pg would send to the pooler at connection time.
    expect(options).not.toHaveProperty('statement_timeout');
    expect(options).not.toHaveProperty('application_name');
    expect(options).not.toHaveProperty('options');
  });

  it('refuses missing or malformed values without repeating them', () => {
    const attempt = (value: string | undefined) => {
      try {
        connectionOptions(value);
      } catch (error) {
        expect(error).toBeInstanceOf(DatabaseUnavailableError);
        const failure = error as DatabaseUnavailableError;
        expect(failure.reason).toBe('not_configured');
        expect(`${failure.message} ${failure.detail}`).not.toContain('s3cret');
        return failure.detail;
      }
      return 'accepted';
    };
    expect(attempt(undefined)).toBe('DATABASE_URL_MISSING');
    expect(attempt('   ')).toBe('DATABASE_URL_MISSING');
    expect(attempt('not a url s3cret')).toBe('DATABASE_URL_INVALID');
    expect(attempt(fakeAddress({ protocol: 'mysql:', username: 'demo.user', password: 's3cret' }))).toBe('DATABASE_URL_NOT_POSTGRES');
    expect(attempt(fakeAddress())).toBe('DATABASE_URL_INCOMPLETE');
    expect(attempt(fakeAddress({ username: 'demo.user' }))).toBe('DATABASE_URL_INCOMPLETE');
  });

  it('keeps percent-encoded special characters in the password', () => {
    const options = connectionOptions(fakeAddress({ username: 'demo.user', password: 'p%40ss%23word' }));
    expect(String(options.connectionString).includes(':p%40ss%23word@')).toBe(true);
  });

  it('reduces driver errors to short codes', () => {
    expect(errorCode({ code: '28P01', message: 'password authentication failed for user "x"' })).toBe('28P01');
    expect(errorCode({ code: 'ENOTFOUND', message: 'getaddrinfo ENOTFOUND db.example.test' })).toBe('ENOTFOUND');
    expect(errorCode(new Error('Connection terminated due to connection timeout'))).toBe('TIMEOUT');
    expect(errorCode(new Error('self-signed certificate in certificate chain'))).toBe('TLS_CERTIFICATE');
    expect(errorCode(new Error('Tenant or user not found'))).toBe('TENANT_NOT_FOUND');
    expect(errorCode('???')).toBe('UNKNOWN');
  });
});
