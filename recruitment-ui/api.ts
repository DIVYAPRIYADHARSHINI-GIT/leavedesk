import { useEffect, useState } from 'react';
import { RECRUITMENT_API, type InterviewDetail } from '../src/lib/recruitmentTypes.ts';

export type FieldErrors = Record<string, string | string[]>;

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fieldErrors: FieldErrors;

  constructor(status: number, message: string, code = '', fieldErrors: FieldErrors = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.fieldErrors = fieldErrors;
  }
}

export async function api<T>(path: string, options: { method?: string; body?: unknown; signal?: AbortSignal; key?: string } = {}): Promise<T> {
  const { method = 'GET', body, signal, key } = options;
  const headers = new Headers({ Accept: 'application/json' });
  if (body !== undefined) headers.set('Content-Type', 'application/json');
  if (key) headers.set('Idempotency-Key', key);
  const response = await fetch(`${RECRUITMENT_API}${path}`, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal,
    credentials: 'same-origin', mode: 'same-origin', redirect: 'error', cache: 'no-store',
  });
  if (response.status === 204) return undefined as T;
  const json = response.headers.get('content-type')?.includes('application/json') ? await response.json() : null;
  if (!response.ok) {
    throw new ApiError(response.status, typeof json?.message === 'string' ? json.message : 'The local recruitment API could not complete this request.', json?.code, json?.fieldErrors ?? {});
  }
  if (json === null) throw new ApiError(response.status, 'The recruitment API is unavailable. Open this page through the local recruitment runner.');
  return json as T;
}

export const errorMessage = (error: unknown) => error instanceof ApiError ? error.message : 'Could not reach the local recruitment API. Check the runner and try again.';
export const interviewPath = (id: string) => `/interviews/${encodeURIComponent(id)}`;

/** A 409 can also mean overlap, so only replace the draft on a confirmed stale version. */
export async function changedInterview(error: unknown, record: InterviewDetail): Promise<InterviewDetail | null> {
  if (!(error instanceof ApiError) || ![409, 412].includes(error.status)) return null;
  try {
    const latest = await api<InterviewDetail>(interviewPath(record.id));
    return latest.version !== record.version || latest.status !== record.status || !latest.management ? latest : null;
  } catch { return null; }
}

type Result<T> = { state: 'loading' } | { state: 'ready'; data: T } | { state: 'error'; error: unknown };

/** Tag responses by request so navigation never renders another route’s data. */
export function useResource<T>(path: string | null, refresh = 0) {
  const [attempt, setAttempt] = useState(0);
  const key = JSON.stringify([path, refresh, attempt]);
  const [result, setResult] = useState<{ key: string; value: Result<T> }>();
  useEffect(() => {
    if (!path) return;
    const request = new AbortController();
    void api<T>(path, { signal: request.signal }).then(
      (data) => { if (!request.signal.aborted) setResult({ key, value: { state: 'ready', data } }); },
      (error: unknown) => { if (!request.signal.aborted) setResult({ key, value: { state: 'error', error } }); },
    );
    return () => request.abort();
  }, [key, path]);
  const value: Result<T> = path && result?.key === key ? result.value : { state: 'loading' };
  return { ...value, reload: () => setAttempt((previous) => previous + 1) };
}

/** A failed, unchanged write can be replayed with the same key; edits explicitly reset it. */
export function createInterviewWriter() {
  let previous: { request: string; key: string } | null = null;
  let inFlight = false;
  return {
    reset: () => { previous = null; },
    async send<T>(path: string, method: 'POST' | 'PUT', body: unknown) {
      if (inFlight) throw new Error('An interview change is already being saved.');
      const request = JSON.stringify([path, method, body]);
      if (previous?.request !== request) previous = { request, key: crypto.randomUUID() };
      inFlight = true;
      try {
        const result = await api<T>(path, { method, body, key: previous.key });
        previous = null;
        return result;
      } finally {
        inFlight = false;
      }
    },
  };
}

export function useInterviewWrite() {
  const [writer] = useState(createInterviewWriter);
  return writer;
}
