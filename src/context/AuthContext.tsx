import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Employee, Role, Session } from '../types';
import { api, isApiError, isUnavailable, type EmailStatus } from '../services';
import { preferences } from '../services/preferences';
import { setUnauthorizedHandler, useData } from '../hooks/useApi';

/** `unavailable`: the server couldn't be asked whether this tab is signed in (it is down or unreachable). */
type AuthStatus = 'loading' | 'signedOut' | 'signedIn' | 'unavailable';

/**
 * The shared demo's work-email check (an emailed code) before a role can be chosen. `notNeeded` in
 * the browser-only demo, which has no such check.
 */
export type EmailCheck = 'notNeeded' | 'unverified' | 'verified';

interface AuthContextValue {
  status: AuthStatus;
  session: Session | null;
  user: Employee | null;
  role: Role | null;
  email: EmailCheck;
  /** When this browser's email confirmation runs out (ISO date-time), if confirmed. */
  emailExpiresAt: string | null;
  /** True when a confirmation ran out while the demo was in use, so the sign-in page can say why. */
  emailLapsed: boolean;
  signIn: (role: Role) => Promise<Session>;
  /** Signs out of the role; on the shared demo also forgets this browser's email confirmation. */
  signOut: () => Promise<void>;
  /** The emailed code was accepted. */
  emailVerified: (status: EmailStatus) => void;
  /** "Use a different email": forgets this browser's confirmation. */
  forgetEmail: () => Promise<void>;
  /** Ask the server again after `unavailable`. */
  retry: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const { invalidate } = useData();
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [session, setSession] = useState<Session | null>(null);
  const [email, setEmail] = useState<EmailCheck>(api.emailVerification ? 'unverified' : 'notNeeded');
  const [emailExpiresAt, setEmailExpiresAt] = useState<string | null>(null);
  const [emailLapsed, setEmailLapsed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    (async () => {
      const check = api.emailVerification;
      if (check) {
        // The work email first: without it the server refuses everything else.
        const current = await check.status();
        if (!active) return;
        setEmail(current.verified ? 'verified' : 'unverified');
        setEmailExpiresAt(current.expiresAt);
        if (!current.verified) {
          setSession(null);
          setStatus('signedOut');
          return;
        }
      }
      const current = await api.auth.getSession();
      if (!active) return;
      setSession(current);
      setStatus(current ? 'signedIn' : 'signedOut');
    })().catch((error: unknown) => {
      if (!active) return;
      setSession(null);
      // A down server is not the same as being signed out: show a clear message with a retry.
      setStatus(isUnavailable(error) ? 'unavailable' : 'signedOut');
    });
    return () => {
      active = false;
    };
  }, [attempt]);

  const retry = useCallback(() => {
    setStatus('loading');
    setAttempt((n) => n + 1);
  }, []);

  /** The email confirmation ran out (or was forgotten in another tab): back to the email step. */
  const emailEnded = useCallback(() => {
    setEmail('unverified');
    setEmailExpiresAt(null);
    setEmailLapsed(true);
    setSession(null);
    setStatus('signedOut');
  }, []);

  useEffect(() => {
    setUnauthorizedHandler((code) => {
      if (code === 'email_required' && api.emailVerification) {
        emailEnded();
        return;
      }
      setSession(null);
      setStatus('signedOut');
    });
    return () => setUnauthorizedHandler(null);
  }, [emailEnded]);

  const signIn = useCallback(
    async (role: Role) => {
      try {
        const next = await api.auth.signIn(role);
        preferences.setLastRole(role);
        setSession(next);
        setStatus('signedIn');
        invalidate();
        return next;
      } catch (error) {
        if (isApiError(error) && error.code === 'email_required' && api.emailVerification) emailEnded();
        throw error;
      }
    },
    [invalidate, emailEnded],
  );

  const signOut = useCallback(async () => {
    await api.auth.signOut();
    if (api.emailVerification) {
      try {
        await api.emailVerification.forget();
      } catch {
        // The confirmation also runs out by itself; this browser is signed out of the role either way.
      }
      setEmail('unverified');
      setEmailExpiresAt(null);
      setEmailLapsed(false);
    }
    setSession(null);
    setStatus('signedOut');
  }, []);

  const emailVerified = useCallback(
    (next: EmailStatus) => {
      setEmail(next.verified ? 'verified' : 'unverified');
      setEmailExpiresAt(next.expiresAt);
      setEmailLapsed(false);
      invalidate();
    },
    [invalidate],
  );

  const forgetEmail = useCallback(async () => {
    try {
      await api.emailVerification?.forget();
    } finally {
      setEmail(api.emailVerification ? 'unverified' : 'notNeeded');
      setEmailExpiresAt(null);
      setEmailLapsed(false);
      setSession(null);
      setStatus('signedOut');
    }
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      session,
      user: session?.user ?? null,
      role: session?.role ?? null,
      email,
      emailExpiresAt,
      emailLapsed,
      signIn,
      signOut,
      emailVerified,
      forgetEmail,
      retry,
    }),
    [status, session, email, emailExpiresAt, emailLapsed, signIn, signOut, emailVerified, forgetEmail, retry],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used inside AuthProvider');
  return value;
}

/** For pages inside the signed-in layout, where a session always exists. */
export function useSession(): { session: Session; user: Employee; role: Role } {
  const { session } = useAuth();
  if (!session) throw new Error('useSession needs a signed-in user');
  return { session, user: session.user, role: session.role };
}
