import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Employee, Role, Session } from '../types';
import { api } from '../services';
import { preferences } from '../services/preferences';
import { setUnauthorizedHandler, useData } from '../hooks/useApi';

type AuthStatus = 'loading' | 'signedOut' | 'signedIn';

interface AuthContextValue {
  status: AuthStatus;
  session: Session | null;
  user: Employee | null;
  role: Role | null;
  signIn: (role: Role) => Promise<Session>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const { invalidate } = useData();
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [session, setSession] = useState<Session | null>(null);

  useEffect(() => {
    let active = true;
    api.auth.getSession().then(
      (current) => {
        if (!active) return;
        setSession(current);
        setStatus(current ? 'signedIn' : 'signedOut');
      },
      () => {
        if (!active) return;
        setSession(null);
        setStatus('signedOut');
      },
    );
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setSession(null);
      setStatus('signedOut');
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  const signIn = useCallback(
    async (role: Role) => {
      const next = await api.auth.signIn(role);
      preferences.setLastRole(role);
      setSession(next);
      setStatus('signedIn');
      invalidate();
      return next;
    },
    [invalidate],
  );

  const signOut = useCallback(async () => {
    await api.auth.signOut();
    setSession(null);
    setStatus('signedOut');
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ status, session, user: session?.user ?? null, role: session?.role ?? null, signIn, signOut }),
    [status, session, signIn, signOut],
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
