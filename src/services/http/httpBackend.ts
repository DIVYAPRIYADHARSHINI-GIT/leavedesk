// A REST implementation of `LeaveDeskApi`. It is not used by the demo; it is the drop-in for a real
// backend. Set VITE_API_BASE_URL and services/index.ts switches to it. Each method maps to one endpoint
// (the full table is in the README). The server should enforce the same rules as src/lib/leaveRules.ts.
//
// Errors: the server is expected to answer non-2xx with
//   { "code": "validation", "message": "…", "fieldErrors": { "from": "…" } }
// which becomes an ApiError, so the UI shows the same inline messages as with the mock backend.

import type { LeaveDeskApi } from '../api';
import { ApiError, type ApiErrorCode } from '../errors';

const KNOWN_CODES: readonly ApiErrorCode[] = [
  'unauthorized',
  'forbidden',
  'not_found',
  'validation',
  'conflict',
  'insufficient_balance',
  'network',
  'server',
];

function codeForStatus(status: number): ApiErrorCode {
  if (status === 401) return 'unauthorized';
  if (status === 403) return 'forbidden';
  if (status === 404) return 'not_found';
  if (status === 409) return 'conflict';
  if (status === 400 || status === 422) return 'validation';
  return 'server';
}

type Query = Record<string, string | number | undefined>;

export function createHttpBackend(baseUrl: string): LeaveDeskApi {
  const root = baseUrl.replace(/\/+$/, '');

  async function request<T>(method: string, path: string, body?: unknown, query?: Query): Promise<T> {
    const url = new URL(`${root}${path}`);
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== undefined && value !== '') url.searchParams.set(key, String(value));
    }
    let response: Response;
    try {
      response = await fetch(url, {
        method,
        credentials: 'include',
        headers: { Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new ApiError('network', "Can't reach the server. Check your connection and try again.");
    }
    if (response.status === 204) return undefined as T;
    const text = await response.text();
    const data: unknown = text ? safeJson(text) : undefined;
    if (!response.ok) {
      const payload = (data ?? {}) as { code?: string; message?: string; fieldErrors?: Record<string, string> };
      const code = KNOWN_CODES.includes(payload.code as ApiErrorCode)
        ? (payload.code as ApiErrorCode)
        : codeForStatus(response.status);
      throw new ApiError(code, payload.message ?? `Request failed (${response.status}).`, {
        status: response.status,
        fieldErrors: payload.fieldErrors,
        details: data,
      });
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
    // Server push (SSE/WebSocket) can call the listener; without it the UI refreshes on navigation.
    subscribe: () => () => {},

    auth: {
      listDemoAccounts: () => get('/auth/demo-accounts'),
      getSession: async () => {
        try {
          return await get('/auth/session');
        } catch (error) {
          if (error instanceof ApiError && error.code === 'unauthorized') return null;
          throw error;
        }
      },
      signIn: (role) => post('/auth/session', { role }),
      signOut: () => del('/auth/session'),
    },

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
      reset: async () => {
        throw new ApiError('forbidden', 'Demo reset is only available with the built-in mock data.');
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
