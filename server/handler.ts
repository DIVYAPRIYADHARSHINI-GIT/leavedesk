// The LeaveDesk API for the shared demo, run as one Vercel function (built by build/vercel.mjs).
//
// Every request loads the shared demo data, runs the call through the same LeaveDeskApi
// implementation the browser-only version uses (services/mock/mockBackend.ts: permissions,
// validation, notifications), and saves the data back only when the call changed something.
// Saving uses optimistic locking, so two people approving at the same moment can't overwrite each
// other; a request that loses the race runs again on the fresh copy.
//
// Daily reset: the data is put back to the sample company on the first request of each day (India
// time), so the shared demo never collects more than a day of visitors' changes. No scheduler or
// extra secret is needed.
//
// Work-email gate: when `emailAuth` is given (the live demo), every path except /health and
// /auth/email* needs a browser that confirmed a work email with an emailed code (emailAuth.ts),
// shown by an HttpOnly cookie. Without it the API answers 401 { code: "email_required" }.
//
// The browser talks to this through services/http/httpBackend.ts. The signed-in demo role is kept per
// browser tab and sent in the X-LeaveDesk-User / X-LeaveDesk-Role headers. Choosing a role needs no
// password by design (anyone who passed the email check can pick any role card), so these headers are
// not a security boundary; they only choose which of the three demo people a request acts as.

import './timezone';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { HolidayChange, LeaveDeskApi } from '../src/services/api';
import { ApiError } from '../src/services/errors';
import { createMockBackend } from '../src/services/mock/mockBackend';
import { createSeed, DEMO_USERS, type MockDb } from '../src/services/mock/seed';
import type { MockStorage, PersistedSession } from '../src/services/mock/storage';
import { toISODate } from '../src/lib/dates';
import {
  LEAVE_TYPES,
  type ApplyLeaveInput,
  type BalanceUpdateInput,
  type HolidayInput,
  type LeavePolicy,
  type LeaveTypeId,
  type Role,
} from '../src/types';
import type { createEmailAuth } from './emailAuth';
import { HttpError, isObject, readBody, send, type Json } from './http';
import { ConflictError, DatabaseUnavailableError, type StateStore } from './state';

const MAX_ATTEMPTS = 4;
const ROLES: readonly Role[] = ['employee', 'manager', 'hr'];

// ---- Input checks ----
// The browser app always sends well-formed bodies. These checks stop hand-made requests from reaching
// the business rules with the wrong shapes (which would otherwise surface as a 500). The rules
// themselves (dates, balances, permissions) are enforced by the mock backend, as in the browser.

const bad = (message: string): never => {
  throw new HttpError(400, 'validation', message);
};
const str = (value: unknown, max = 2000): string => (typeof value === 'string' ? value.slice(0, max) : '');
const optionalId = (value: string | null): string | undefined => (value ? value.slice(0, 100) : undefined);
const leaveType = (value: unknown): LeaveTypeId | undefined =>
  typeof value === 'string' && (LEAVE_TYPES as readonly string[]).includes(value) ? (value as LeaveTypeId) : undefined;

function year(value: string | null): number {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1970 && n <= 2200 ? n : bad('Choose a valid year.');
}

function applyInput(body: Json): ApplyLeaveInput {
  const type = leaveType(body.type) ?? bad('Choose a leave type.');
  const halfDay = body.halfDay === 'first' || body.halfDay === 'second' ? body.halfDay : null;
  let attachment: ApplyLeaveInput['attachment'] = null;
  if (body.attachment !== null && body.attachment !== undefined) {
    const file = body.attachment;
    if (!isObject(file) || typeof file.name !== 'string' || typeof file.size !== 'number' || typeof file.mimeType !== 'string') {
      return bad('The attachment details are not valid.');
    }
    attachment = { name: file.name.slice(0, 200), size: file.size, mimeType: file.mimeType.slice(0, 100) };
  }
  return { type, from: str(body.from, 10), to: str(body.to, 10), halfDay, reason: str(body.reason), attachment };
}

function holidayInput(value: unknown): HolidayInput {
  if (!isObject(value)) return bad('Send the holiday details.');
  const kind = value.kind === 'public' || value.kind === 'optional' ? value.kind : bad('Choose a holiday type.');
  return { date: str(value.date, 10), name: str(value.name, 200), kind };
}

function holidayChange(body: Json): HolidayChange {
  if (body.op === 'create') return { op: 'create', input: holidayInput(body.input) };
  if (body.op === 'update' && typeof body.id === 'string') return { op: 'update', id: body.id, input: holidayInput(body.input) };
  if (body.op === 'delete' && typeof body.id === 'string') return { op: 'delete', id: body.id };
  return bad('Describe the holiday change.');
}

function balanceInput(body: Json): BalanceUpdateInput {
  if (!isObject(body.entitlements)) return bad('Send the new entitlements.');
  const entitlements: BalanceUpdateInput['entitlements'] = {};
  for (const [key, value] of Object.entries(body.entitlements)) {
    const type = leaveType(key) ?? bad('Unknown leave type.');
    entitlements[type] = typeof value === 'number' ? value : bad('Entitlements must be numbers of days.');
  }
  return { entitlements, note: str(body.note, 1000) };
}

function policiesInput(body: unknown): LeavePolicy[] {
  if (!Array.isArray(body)) return bad('Send the list of policies.');
  return body.slice(0, LEAVE_TYPES.length).map((item: unknown): LeavePolicy => {
    if (!isObject(item)) return bad('Each policy needs a leave type.');
    return {
      type: leaveType(item.type) ?? bad('Each policy needs a leave type.'),
      name: str(item.name, 100),
      description: str(item.description, 500),
      // NaN fails the backend's whole-number check with its usual field message.
      yearlyQuota: typeof item.yearlyQuota === 'number' ? item.yearlyQuota : Number.NaN,
      carryForward: item.carryForward === true,
      carryForwardCap: typeof item.carryForwardCap === 'number' ? item.carryForwardCap : Number.NaN,
    };
  });
}

// ---- Routes (the same paths as services/http/httpBackend.ts, under /api) ----

interface Ctx {
  body: Json;
  rawBody: unknown;
  query: URLSearchParams;
  params: string[];
}

interface Route {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  pattern: RegExp;
  run: (api: LeaveDeskApi, ctx: Ctx) => Promise<unknown>;
}

const route = (method: Route['method'], pattern: RegExp, run: Route['run']): Route => ({ method, pattern, run });
const scope = (query: URLSearchParams) => (query.get('scope') === 'all' ? 'all' : 'mine');

const ROUTES: Route[] = [
  route('GET', /^\/auth\/demo-accounts$/, (api) => api.auth.listDemoAccounts()),
  route('GET', /^\/auth\/session$/, (api) => api.auth.getSession()),
  route('GET', /^\/employees$/, (api) => api.directory.listEmployees()),
  route('GET', /^\/teams$/, (api) => api.directory.listTeams()),
  route('GET', /^\/me\/leaves$/, (api) => api.leaves.listMine()),
  route('GET', /^\/leaves\/([^/]+)$/, (api, { params }) => api.leaves.get(params[0])),
  route('POST', /^\/leaves$/, (api, { body }) => api.leaves.apply(applyInput(body))),
  route('POST', /^\/leaves\/([^/]+)\/cancel$/, (api, { body, params }) => api.leaves.cancel(params[0], str(body.comment) || undefined)),
  route('POST', /^\/leaves\/([^/]+)\/decision$/, (api, { body, params }) => {
    const decision = body.decision === 'approved' || body.decision === 'rejected' ? body.decision : bad('Choose approve or reject.');
    return api.approvals.decide(params[0], decision, str(body.comment));
  }),
  route('GET', /^\/approvals$/, (api, { query }) => api.approvals.listPending(scope(query))),
  route('GET', /^\/approvals\/history$/, (api, { query }) => api.approvals.listHistory(scope(query))),
  route('POST', /^\/approvals\/bulk-approve$/, (api, { body }) => {
    const ids = Array.isArray(body.ids) ? body.ids.filter((id): id is string => typeof id === 'string').slice(0, 200) : [];
    return api.approvals.bulkApprove(ids, str(body.comment));
  }),
  route('GET', /^\/calendar$/, (api, { query }) =>
    api.calendar.list({ from: str(query.get('from'), 10), to: str(query.get('to'), 10), teamId: optionalId(query.get('teamId')) }),
  ),
  route('GET', /^\/me\/balances$/, (api, { query }) => api.balances.getMine(year(query.get('year')))),
  route('GET', /^\/employees\/([^/]+)\/balances$/, (api, { query, params }) => api.balances.get(params[0], year(query.get('year')))),
  route('GET', /^\/balances$/, (api, { query }) => api.balances.listAll(year(query.get('year')))),
  route('PUT', /^\/employees\/([^/]+)\/balances\/(\d{4})$/, (api, { body, params }) =>
    api.balances.update(params[0], year(params[1]), balanceInput(body)),
  ),
  route('GET', /^\/employees\/([^/]+)\/balance-adjustments$/, (api, { params }) => api.balances.listAdjustments(params[0])),
  route('GET', /^\/policies$/, (api) => api.policies.list()),
  route('PUT', /^\/policies$/, (api, { rawBody }) => api.policies.update(policiesInput(rawBody))),
  route('GET', /^\/holidays$/, (api, { query }) => api.holidays.list(query.get('year') ? year(query.get('year')) : undefined)),
  route('POST', /^\/holidays$/, (api, { body }) => api.holidays.create(holidayInput(body))),
  route('POST', /^\/holidays\/impact$/, (api, { body }) => api.holidays.previewImpact(holidayChange(body))),
  route('PATCH', /^\/holidays\/([^/]+)$/, (api, { body, params }) => api.holidays.update(params[0], holidayInput(body))),
  route('DELETE', /^\/holidays\/([^/]+)$/, (api, { params }) => api.holidays.remove(params[0])),
  route('GET', /^\/me\/notifications$/, (api) => api.notifications.list()),
  route('POST', /^\/me\/notifications\/read-all$/, (api) => api.notifications.markAllRead()),
  route('POST', /^\/me\/notifications\/([^/]+)\/read$/, (api, { params }) => api.notifications.markRead(params[0])),
  route('GET', /^\/dashboard\/employee$/, (api) => api.dashboard.employee()),
  route('GET', /^\/dashboard\/manager$/, (api) => api.dashboard.manager()),
  route('GET', /^\/dashboard\/hr$/, (api) => api.dashboard.hr()),
  route('GET', /^\/reports\/leave-summary$/, (api, { query }) =>
    api.reports.leaveSummary({ year: year(query.get('year')), teamId: optionalId(query.get('teamId')), type: leaveType(query.get('type')) }),
  ),
  route('GET', /^\/reports\/leave-records$/, (api, { query }) =>
    api.reports.leaveRecords({ year: year(query.get('year')), teamId: optionalId(query.get('teamId')), type: leaveType(query.get('type')) }),
  ),
];

// ---- Request plumbing ----

/** The demo person a request acts as, from the tab's headers. Only the three demo accounts are accepted. */
function sessionFrom(req: IncomingMessage, signedInAt: string): PersistedSession | null {
  const userId = req.headers['x-leavedesk-user'];
  const role = req.headers['x-leavedesk-role'];
  if (typeof userId !== 'string' || typeof role !== 'string') return null;
  if (!ROLES.includes(role as Role) || DEMO_USERS[role as Role] !== userId) return null;
  return { userId, role: role as Role, signedInAt };
}

const UNAVAILABLE_MESSAGE: Record<DatabaseUnavailableError['reason'], string> = {
  not_configured: "The demo database isn't set up correctly yet, so the shared demo data can't be loaded.",
  unreachable: "The demo database can't be reached right now. It may be starting up or paused. Please try again in a minute.",
};

function sendError(res: ServerResponse, error: unknown, log: (line: string) => void): void {
  if (error instanceof ApiError) {
    send(res, error.status || 400, { code: error.code, message: error.message, fieldErrors: error.fieldErrors });
  } else if (error instanceof HttpError) {
    const retryAfter = error.extra.retryAfter;
    if (typeof retryAfter === 'number') res.setHeader('Retry-After', String(retryAfter));
    send(res, error.status, { ...error.extra, code: error.code, message: error.message });
  } else if (error instanceof DatabaseUnavailableError) {
    // Only the reason and a short error code are logged; never the connection string or driver text.
    log(`[leavedesk-api] database ${error.reason}${error.detail ? ` (${error.detail})` : ''}`);
    res.setHeader('Retry-After', '30');
    send(res, 503, { code: 'unavailable', message: UNAVAILABLE_MESSAGE[error.reason] });
  } else {
    log(`[leavedesk-api] unexpected ${error instanceof Error ? error.name : typeof error}`);
    send(res, 500, { code: 'server', message: 'Something went wrong on the server. Please try again.' });
  }
}

export interface HandlerOptions {
  store: StateStore;
  now?: () => Date;
  log?: (line: string) => void;
  /**
   * The work-email gate (emailAuth.ts). Given on the live demo; without it any visitor can choose a
   * role straight away (the local checks that predate the gate).
   */
  emailAuth?: ReturnType<typeof createEmailAuth>;
}

/** Builds the (req, res) API handler over a store. The Vercel entry (api.ts) passes the Postgres store. */
export function createHandler({ store, now = () => new Date(), log = (line) => console.error(line), emailAuth }: HandlerOptions) {
  // The last copy this function instance loaded or saved. A warm instance only re-downloads the data
  // when someone else changed it, which keeps database egress small on the free plan.
  let cache: { db: MockDb; version: number } | null = null;

  /** A backend over an in-memory copy of the data. `changed` says whether it needs saving. */
  function backendOver(db: MockDb, session: PersistedSession | null) {
    // A private copy: the mock backend edits its data in place, and the cache must stay as stored.
    let current = structuredClone(db);
    let changed = false;
    const storage: MockStorage = {
      persistent: true,
      loadDb: () => current,
      saveDb: (next) => {
        current = next;
        changed = true;
      },
      loadSession: () => session,
      saveSession: () => undefined,
      onExternalChange: () => () => undefined,
    };
    const api = createMockBackend({ storage, latency: [0, 0], now });
    return { api, result: () => ({ db: current, changed }) };
  }

  /**
   * The data for today. Nothing stored yet, data from an older app version, or data from an earlier
   * day: put the sample company back (the daily reset). Only one request wins that race; the rest
   * load what it saved.
   */
  async function loadToday(): Promise<{ db: MockDb; version: number }> {
    for (let attempt = 1; ; attempt += 1) {
      // A snapshot: other requests in this instance may replace `cache` while this one waits.
      const known = cache;
      const state = await store.load(known ? known.version : null);
      let current: { db: MockDb; version: number } | null = null;
      if (state && state.db === undefined) {
        // "Unchanged since the copy you hold": only ever answered for the version that was sent.
        if (!known || known.version !== state.version) throw new Error('The store answered "unchanged" for another version.');
        current = known;
      } else if (state?.db) {
        current = { db: state.db, version: state.version };
        cache = current;
      }
      if (current && current.db.seededOn === toISODate(now())) return current;

      // Nothing stored yet, data from an older app version, or yesterday's data: the daily reset.
      // The save only succeeds if the stored version is still the one just read, so data that
      // another request saved in the meantime is never overwritten.
      const fresh = createSeed(now());
      try {
        const saved = { db: fresh, version: await store.save(fresh, state ? state.version : null) };
        cache = saved;
        return saved;
      } catch (error) {
        cache = null;
        if (!(error instanceof ConflictError) || attempt >= MAX_ATTEMPTS) throw error;
      }
    }
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://localhost');
    // build/vercel.mjs routes /api/<path> to this function as /api?__path=<path>. Vercel normally
    // keeps the original address in req.url; the parameter covers the case where it doesn't.
    const forwarded = url.searchParams.get('__path');
    url.searchParams.delete('__path');
    const pathname = forwarded !== null && /^\/api\/?$/.test(url.pathname) ? `/api/${forwarded}` : url.pathname;
    const path = pathname.replace(/^\/api(?=\/|$)/, '').replace(/\/+$/, '') || '/';
    const method = (req.method ?? 'GET').toUpperCase();

    if (path === '/health' && (method === 'GET' || method === 'HEAD')) {
      // For people checking the deployment: is the database configured and reachable, and which
      // email service sends the sign-in codes? No secrets, and no email is sent. `ok` is the database.
      const email = emailAuth ? emailAuth.emailStatus() : {};
      try {
        await store.ping();
        send(res, 200, { ok: true, database: 'reachable', ...email });
      } catch (error) {
        if (!(error instanceof DatabaseUnavailableError)) throw error;
        send(res, 503, { ok: false, database: error.reason, code: error.detail ?? null, ...email });
      }
      return;
    }

    if (emailAuth) {
      // The work-email check itself, then the gate for everything else.
      if (await emailAuth.route(path, method, req, res)) return;
      if (path === '/auth/session' && method === 'DELETE') {
        // Signing out of a role needs no check.
        send(res, 204);
        return;
      }
      await emailAuth.require(req);
    }

    // Signing in keeps no server state: the browser tab holds the chosen demo role.
    if (path === '/auth/session' && method === 'POST') {
      const body = await readBody(req);
      const role = isObject(body) ? body.role : undefined;
      if (typeof role !== 'string' || !ROLES.includes(role as Role)) throw new HttpError(400, 'validation', 'Choose a demo role.');
      const { db } = await loadToday();
      const userId = DEMO_USERS[role as Role];
      const user = db.employees.find((employee) => employee.id === userId);
      if (!user) throw new HttpError(404, 'not_found', 'That demo account no longer exists.');
      send(res, 200, { userId, role, signedInAt: now().toISOString(), user });
      return;
    }
    if (path === '/auth/session' && method === 'DELETE') {
      send(res, 204);
      return;
    }

    const match = ROUTES.find((candidate) => candidate.method === method && candidate.pattern.test(path));
    if (!match) {
      throw ROUTES.some((candidate) => candidate.pattern.test(path))
        ? new HttpError(405, 'validation', 'This endpoint does not support that method.')
        : new HttpError(404, 'not_found', 'No such API endpoint.');
    }
    let params: string[];
    try {
      params = (path.match(match.pattern) ?? []).slice(1).map((part) => decodeURIComponent(part));
    } catch {
      throw new HttpError(400, 'validation', 'The address is not valid.');
    }
    const rawBody = method === 'GET' || method === 'DELETE' ? {} : await readBody(req);
    const ctx: Ctx = { body: isObject(rawBody) ? rawBody : {}, rawBody, query: url.searchParams, params };
    const session = sessionFrom(req, now().toISOString());

    for (let attempt = 1; ; attempt += 1) {
      const { db, version } = await loadToday();
      const backend = backendOver(db, session);
      const value = await match.run(backend.api, ctx);
      const after = backend.result();
      if (!after.changed) {
        send(res, 200, value);
        return;
      }
      try {
        cache = { db: after.db, version: await store.save(after.db, version) };
        send(res, 200, value);
        return;
      } catch (error) {
        cache = null;
        if (!(error instanceof ConflictError)) throw error;
        if (attempt >= MAX_ATTEMPTS) throw new HttpError(409, 'conflict', 'Someone else changed the demo data at the same moment. Please try again.');
      }
    }
  }

  return async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      await handle(req, res);
    } catch (error) {
      sendError(res, error, log);
    }
  };
}
