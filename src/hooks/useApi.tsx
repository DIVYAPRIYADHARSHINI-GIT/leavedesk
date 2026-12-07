// A tiny data layer over `api`: `useApi` loads data and keeps it fresh, `useMutation` runs a write
// and then invalidates every loaded query, so dashboards, badges and the bell all update after any
// change (including changes made in another tab, via `api.subscribe`).

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DependencyList,
  type ReactNode,
} from 'react';
import { api, isApiError } from '../services';

interface DataContextValue {
  version: number;
  invalidate: () => void;
}

const DataContext = createContext<DataContextValue>({ version: 0, invalidate: () => {} });

type EndedCode = 'unauthorized' | 'email_required';
let unauthorizedHandler: ((code: EndedCode) => void) | null = null;

/**
 * Registered by the auth provider: called when any request reports the session has ended
 * (`unauthorized`), or that the shared demo's work-email confirmation has (`email_required`).
 */
export function setUnauthorizedHandler(handler: ((code: EndedCode) => void) | null): void {
  unauthorizedHandler = handler;
}

function reportError(error: unknown): void {
  if (isApiError(error) && (error.code === 'unauthorized' || error.code === 'email_required')) unauthorizedHandler?.(error.code);
}

export function DataProvider({ children }: { children: ReactNode }) {
  const [version, setVersion] = useState(0);
  const invalidate = useCallback(() => setVersion((v) => v + 1), []);
  useEffect(() => api.subscribe(invalidate), [invalidate]);
  const value = useMemo(() => ({ version, invalidate }), [version, invalidate]);
  return <DataContext.Provider value={value}>{children}</DataContext.Provider>;
}

export function useData(): DataContextValue {
  return useContext(DataContext);
}

export interface ApiState<T> {
  data: T | undefined;
  error: unknown;
  /** True while any request is in flight, including background refreshes. */
  loading: boolean;
  /** True only until the first response for the current inputs arrives. */
  initialLoading: boolean;
  reload: () => void;
}

export interface UseApiOptions {
  /** Keep showing the previous data while new inputs load (default true). */
  keepPrevious?: boolean;
  /** Skip loading entirely (e.g. while a required id is missing). */
  enabled?: boolean;
  /** Refresh in the background every N ms. */
  pollMs?: number;
}

interface ApiResult<T> {
  /** Which request produced this result: inputs + data version + manual reloads. */
  requestKey: string;
  /** Which inputs produced it, to decide whether to keep showing it while new inputs load. */
  depsKey: string;
  data: T | undefined;
  error: unknown;
}

export function useApi<T>(fetcher: () => Promise<T>, deps: DependencyList, options: UseApiOptions = {}): ApiState<T> {
  const { keepPrevious = true, enabled = true, pollMs } = options;
  const { version } = useData();
  const [nonce, setNonce] = useState(0);
  const [result, setResult] = useState<ApiResult<T> | null>(null);
  const depsKey = JSON.stringify(deps);
  const requestKey = `${depsKey}#${version}#${nonce}`;
  // Always calls the latest `fetcher` without making it an effect dependency.
  const fetchLatest = useEffectEvent(() => fetcher());

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    fetchLatest().then(
      (data) => {
        if (active) setResult({ requestKey, depsKey, data, error: undefined });
      },
      (error: unknown) => {
        if (!active) return;
        reportError(error);
        // A failed refresh keeps the last good data for the same inputs.
        setResult((previous) => ({
          requestKey,
          depsKey,
          data: previous && previous.depsKey === depsKey ? previous.data : undefined,
          error,
        }));
      },
    );
    return () => {
      active = false;
    };
  }, [requestKey, depsKey, enabled]);

  useEffect(() => {
    if (!pollMs || !enabled) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') setNonce((n) => n + 1);
    }, pollMs);
    return () => window.clearInterval(timer);
  }, [pollMs, enabled]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  if (!enabled) {
    return { data: undefined, error: undefined, loading: false, initialLoading: false, reload };
  }
  const usable = result !== null && (keepPrevious || result.depsKey === depsKey);
  const data = usable ? result.data : undefined;
  const loading = result?.requestKey !== requestKey;
  return {
    data,
    error: result?.requestKey === requestKey || usable ? result?.error : undefined,
    loading,
    initialLoading: loading && data === undefined,
    reload,
  };
}

export interface MutationState<A extends unknown[], R> {
  run: (...args: A) => Promise<R>;
  pending: boolean;
  error: unknown;
  reset: () => void;
}

/** Wrap a write. On success every query refreshes; errors are re-thrown for the caller to show. */
export function useMutation<A extends unknown[], R>(fn: (...args: A) => Promise<R>): MutationState<A, R> {
  const { invalidate } = useData();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>(undefined);
  const fnRef = useRef(fn);
  useLayoutEffect(() => {
    fnRef.current = fn;
  });
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const run = useCallback(
    async (...args: A) => {
      setPending(true);
      setError(undefined);
      try {
        const result = await fnRef.current(...args);
        invalidate();
        return result;
      } catch (err) {
        reportError(err);
        if (mounted.current) setError(err);
        throw err;
      } finally {
        if (mounted.current) setPending(false);
      }
    },
    [invalidate],
  );
  const reset = useCallback(() => setError(undefined), []);
  return { run, pending, error, reset };
}
