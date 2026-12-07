// A REST implementation of `LeaveDeskApi`. Set VITE_API_BASE_URL and services/index.ts switches to it.
// Each method maps to one endpoint (the full table is in the README). The server should enforce the
// same rules as src/lib/leaveRules.ts. The shared demo on Vercel uses it against server/handler.ts,
// which does (with VITE_API_BASE_URL=/api).
//
// Errors: the server is expected to answer non-2xx with
//   { "code": "validation", "message": "…", "fieldErrors": { "from": "…" } }
// which becomes an ApiError, so the UI shows the same inline messages as with the mock backend.
//
// Demo sign-in: the shared demo has no passwords. The role picked on the sign-in screen is kept per
// browser tab (sessionStorage, with the last choice in localStorage for new tabs, as in the browser-only
// version) and sent as the X-LeaveDesk-User / X-LeaveDesk-Role headers. A server with real accounts can
// ignore those and use its own cookie session instead (requests are sent with credentials).
//
// Work-email check (shared demo only, `emailVerification`): before choosing a role, a visitor types a
// code emailed to their work address. The server then sets an HttpOnly cookie, which every request
// sends (credentials: 'include'); this file never sees it. Without it the server answers 401
// `email_required`.

import type { Role, Session } from '../../types';
import type { CodeSent, EmailStatus, LeaveDeskApi } from '../api';
import { ApiError, type ApiErrorCode } from '../errors';

const KNOWN_CODES: readonly ApiErrorCode[] = [
  'unauthorized',
  'forbidden',
  'not_found',
  'validation',
  'conflict',
  'insufficient_balance',
  'network',
  'unavailable',
  'email_required',
  'rate_limited',
  'server',
];

function codeForStatus(status: number): ApiErrorCode {
  if (status === 401) return 'unauthorized';
  if (status === 403) return 'forbidden';
  if (status === 404) return 'not_found';
  if (status === 409) return 'conflict';
  if (status === 400 || status === 422) return 'validation';
  if (status === 429) return 'rate_limited';
  if (status === 502 || status === 503 || status === 504) return 'unavailable';
  return 'server';
}

type Query = Record<string, string | number | undefined>;

const SESSION_KEY = 'leavedesk:http-session';

interface StoredDemoSession {
  userId: string;
  role: Role;
}

function isStoredSession(value: unknown): value is StoredDemoSession {
  if (!value || typeof value !== 'object') return false;
  const v = value as Partial<StoredDemoSession>;
  return typeof v.userId === 'string' && (v.role === 'employee' || v.role === 'manager' || v.role === 'hr');
}

/** The demo role of this tab: this tab's own choice first, then the last choice in this browser. */
function readSession(): StoredDemoSession | null {
  for (const store of [() => window.sessionStorage, () => window.localStorage]) {
    try {
      const raw = store().getItem(SESSION_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : null;
      if (isStoredSession(parsed)) return parsed;
    } catch {
      // Storage blocked or unreadable: try the next one.
    }
  }
  return null;
}

function writeSession(session: StoredDemoSession | null): void {
  for (const store of [() => window.sessionStorage, () => window.localStorage]) {
    try {
      if (session) store().setItem(SESSION_KEY, JSON.stringify(session));
      else store().removeItem(SESSION_KEY);
    } catch {
      // Storage blocked: the choice lasts for this page view only.
    }
  }
}

export interface HttpBackendOptions {
  /** Everyone using this server shares the same data (the public demo). Shows the shared-data notice. */
  shared?: boolean;
}

export function createHttpBackend(baseUrl: string, options: HttpBackendOptions = {}): LeaveDeskApi {
  const root = baseUrl.replace(/\/+$/, '');
  let memorySession: StoredDemoSession | null = null;
  const currentSession = () => (typeof window === 'undefined' ? memorySession : (readSession() ?? memorySession));

  async function request<T>(method: string, path: string, body?: unknown, query?: Query): Promise<T> {
    // A relative base such as "/api" is resolved against the page, so the app and API share an origin.
    const url = new URL(`${root}${path}`, typeof window === 'undefined' ? undefined : window.location.origin);
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== undefined && value !== '') url.searchParams.set(key, String(value));
    }
    const session = currentSession();
    let response: Response;
    try {
      response = await fetch(url, {
        method,
        credentials: 'include',
        headers: {
          Accept: 'application/json',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...(session ? { 'X-LeaveDesk-User': session.userId, 'X-LeaveDesk-Role': session.role } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new ApiError('network', "Can't reach the server. Check your connection and try again.");
    }
    if (response.status === 204) return undefined as T;
    const text = await response.text();
    const data: unknown = text ? safeJson(text) : undefined;
    if (!response.ok) {
      const payload = (data ?? {}) as { code?: string; message?: string; fieldErrors?: Record<string, string>; retryAfter?: unknown };
      const code = KNOWN_CODES.includes(payload.code as ApiErrorCode)
        ? (payload.code as ApiErrorCode)
        : codeForStatus(response.status);
      const fallback =
        code === 'unavailable'
          ? "The server can't be reached right now. Please try again in a minute."
          : code === 'rate_limited'
            ? 'Too many tries. Please wait a moment and try again.'
            : `Request failed (${response.status}).`;
      const header = Number(response.headers.get('Retry-After'));
      const retryAfterSeconds =
        typeof payload.retryAfter === 'number' && payload.retryAfter > 0
          ? payload.retryAfter
          : Number.isFinite(header) && header > 0
            ? header
            : undefined;
      throw new ApiError(code, payload.message ?? fallback, {
        status: response.status,
        fieldErrors: payload.fieldErrors,
        details: data,
        retryAfterSeconds,
      });
    }
    // A non-JSON success (for example an HTML page because /api isn't routed) is a server problem.
    if (text && data === undefined) {
      throw new ApiError('unavailable', "The server sent an unexpected answer. Please try again in a minute.", { status: response.status });
    }
    return data as T;
  }

  const get = <T>(path: string, query?: Query) => request<T>('GET', path, undefined, query);
  const post = <T>(path: string, body?: unknown) => request<T>('POST', path, body ?? {});
  const put = <T>(path: string, body: unknown) => request<T>('PUT', path, body);
  const patch = <T>(path: string, body: unknown) => request<T>('PATCH', path, body);
  const del = <T>(path: string) => request<T>('DELETE', path);
  const id = encodeURIComponent;

  return {
    mode: 'http',
    persistent: true,
    shared: options.shared ?? false,
    // Server push (SSE/WebSocket) can call the listener; without it the UI refreshes on navigation.
    subscribe: () => () => {},

    auth: {
      listDemoAccounts: () => get('/auth/demo-accounts'),
      getSession: async () => {
        // No role chosen in this browser yet: signed out, without a round trip.
        if (!currentSession()) return null;
        try {
          const session = await get<Session | null>('/auth/session');
          if (!session) writeSession(null);
          return session;
        } catch (error) {
          // `email_required`: the work-email confirmation ran out; the role is chosen again after it.
          if (error instanceof ApiError && (error.code === 'unauthorized' || error.code === 'email_required')) {
            writeSession(null);
            return null;
          }
          throw error;
        }
      },
      signIn: async (role) => {
        const session = await post<Session>('/auth/session', { role });
        memorySession = { userId: session.userId, role: session.role };
        if (typeof window !== 'undefined') writeSession(memorySession);
        return session;
      },
      signOut: async () => {
        memorySession = null;
        if (typeof window !== 'undefined') writeSession(null);
        try {
          await del('/auth/session');
        } catch {
          // Signed out locally either way.
        }
      },
    },

    ...(options.shared
      ? {
          emailVerification: {
            status: () => get<EmailStatus>('/auth/email'),
            sendCode: (email: string) => post<CodeSent>('/auth/email/code', { email }),
            verify: (email: string, code: string) => post<EmailStatus>('/auth/email/verify', { email, code }),
            forget: async () => {
              memorySession = null;
              if (typeof window !== 'undefined') writeSession(null);
              await del('/auth/email');
            },
          },
        }
      : {}),

    directory: {
      listEmployees: () => get('/employees'),
      listTeams: () => get('/teams'),
    },

    leaves: {
      listMine: () => get('/me/leaves'),
      get: (leaveId) => get(`/leaves/${id(leaveId)}`),
      apply: (input) => post('/leaves', input),
      cancel: (leaveId, comment) => post(`/leaves/${id(leaveId)}/cancel`, { comment }),
    },

    approvals: {
      listPending: (scope) => get('/approvals', { scope, status: 'pending' }),
      listHistory: (scope) => get('/approvals/history', { scope }),
      decide: (leaveId, decision, comment) => post(`/leaves/${id(leaveId)}/decision`, { decision, comment }),
      bulkApprove: (ids, comment) => post('/approvals/bulk-approve', { ids, comment }),
    },

    calendar: {
      list: ({ from, to, teamId }) => get('/calendar', { from, to, teamId }),
    },

    balances: {
      getMine: (year) => get('/me/balances', { year }),
      get: (employeeId, year) => get(`/employees/${id(employeeId)}/balances`, { year }),
      listAll: (year) => get('/balances', { year }),
      update: (employeeId, year, input) => put(`/employees/${id(employeeId)}/balances/${year}`, input),
      listAdjustments: (employeeId) => get(`/employees/${id(employeeId)}/balance-adjustments`),
    },

    policies: {
      list: () => get('/policies'),
      update: (policies) => put('/policies', policies),
    },

    holidays: {
      list: (year) => get('/holidays', { year }),
      create: (input) => post('/holidays', input),
      update: (holidayId, input) => patch(`/holidays/${id(holidayId)}`, input),
      remove: (holidayId) => del(`/holidays/${id(holidayId)}`),
      previewImpact: (change) => post('/holidays/impact', change),
    },

    notifications: {
      list: () => get('/me/notifications'),
      markRead: (notificationId) => post(`/me/notifications/${id(notificationId)}/read`),
      markAllRead: () => post('/me/notifications/read-all'),
    },

    dashboard: {
      employee: () => get('/dashboard/employee'),
      manager: () => get('/dashboard/manager'),
      hr: () => get('/dashboard/hr'),
    },

    reports: {
      leaveSummary: (query) => get('/reports/leave-summary', { ...query }),
      leaveRecords: (query) => get('/reports/leave-records', { ...query }),
    },

    demo: {
      // Server data is not reset from the browser. The shared demo puts its sample data back every day.
      reset: async () => {
        throw new ApiError('forbidden', 'The shared demo data resets automatically every day.');
      },
    },
  };
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
