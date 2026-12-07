// Persistence for the mock backend: localStorage when the browser allows it, memory otherwise
// (private mode with storage blocked, or tests). Changes made in another tab are picked up through
// the `storage` event, so two open tabs stay in sync.
//
// The sign-in is kept per tab (sessionStorage), so one tab can be the Employee and another the
// Manager on the same data, which is the easiest way to watch a request travel end to end. The last
// sign-in is also remembered in localStorage, so a new tab or a browser restart starts signed in.

import type { Role } from '../../types';
import { SCHEMA_VERSION, type MockDb } from './seed';

export const DB_KEY = 'leavedesk:db';
export const SESSION_KEY = 'leavedesk:session';

export interface PersistedSession {
  userId: string;
  role: Role;
  signedInAt: string;
}

export interface MockStorage {
  readonly persistent: boolean;
  loadDb(): MockDb | null;
  saveDb(db: MockDb): void;
  loadSession(): PersistedSession | null;
  saveSession(session: PersistedSession | null): void;
  /** Fires when another tab changed the stored data. Returns an unsubscribe function. */
  onExternalChange(listener: () => void): () => void;
}

/** True when `value` is demo data of the current schema version (used by the browser and the server). */
export function isMockDb(value: unknown): value is MockDb {
  if (!value || typeof value !== 'object') return false;
  const db = value as Partial<MockDb>;
  return (
    db.schemaVersion === SCHEMA_VERSION &&
    Array.isArray(db.employees) &&
    Array.isArray(db.teams) &&
    Array.isArray(db.leaves) &&
    Array.isArray(db.holidays) &&
    Array.isArray(db.policies) &&
    Array.isArray(db.notifications) &&
    Array.isArray(db.carryForward) &&
    Array.isArray(db.adjustments) &&
    typeof db.counters === 'object'
  );
}

function isSession(value: unknown): value is PersistedSession {
  if (!value || typeof value !== 'object') return false;
  const session = value as Partial<PersistedSession>;
  return (
    typeof session.userId === 'string' &&
    (session.role === 'employee' || session.role === 'manager' || session.role === 'hr') &&
    typeof session.signedInAt === 'string'
  );
}

function parse<T>(raw: string | null, guard: (value: unknown) => value is T): T | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    return guard(value) ? value : null;
  } catch {
    return null;
  }
}

export function createMemoryStorage(): MockStorage {
  let db: MockDb | null = null;
  let session: PersistedSession | null = null;
  return {
    persistent: false,
    loadDb: () => (db ? structuredClone(db) : null),
    saveDb: (next) => {
      db = structuredClone(next);
    },
    loadSession: () => session,
    saveSession: (next) => {
      session = next;
    },
    onExternalChange: () => () => {},
  };
}

function storageWorks(store: Storage): boolean {
  try {
    const probe = 'leavedesk:probe';
    store.setItem(probe, '1');
    store.removeItem(probe);
    return true;
  } catch {
    return false;
  }
}

export function createBrowserStorage(): MockStorage {
  if (typeof window === 'undefined') return createMemoryStorage();
  let local: Storage;
  let perTab: Storage | null;
  try {
    local = window.localStorage;
    if (!storageWorks(local)) return createMemoryStorage();
    perTab = storageWorks(window.sessionStorage) ? window.sessionStorage : null;
  } catch {
    return createMemoryStorage();
  }

  const memory = createMemoryStorage();
  let failed = false;

  const write = (store: Storage, key: string, value: string | null) => {
    if (failed && store === local) return;
    try {
      if (value === null) store.removeItem(key);
      else store.setItem(key, value);
    } catch {
      // Quota exceeded or storage revoked mid-session: keep working from memory.
      if (store === local) failed = true;
    }
  };

  const read = (store: Storage | null, key: string): string | null => {
    try {
      return store ? store.getItem(key) : null;
    } catch {
      return null;
    }
  };

  return {
    get persistent() {
      return !failed;
    },
    loadDb: () => (failed ? memory.loadDb() : parse(read(local, DB_KEY), isMockDb)),
    saveDb: (db) => {
      memory.saveDb(db);
      write(local, DB_KEY, JSON.stringify(db));
    },
    // This tab's own sign-in first; a fresh tab falls back to the last sign-in in this browser.
    loadSession: () =>
      (perTab ? parse(read(perTab, SESSION_KEY), isSession) : null) ??
      memory.loadSession() ??
      parse(read(local, SESSION_KEY), isSession),
    saveSession: (session) => {
      memory.saveSession(session);
      const value = session ? JSON.stringify(session) : null;
      if (perTab) write(perTab, SESSION_KEY, value);
      write(local, SESSION_KEY, value);
    },
    onExternalChange: (listener) => {
      const handler = (event: StorageEvent) => {
        if (event.storageArea === local && (event.key === DB_KEY || event.key === null)) {
          listener();
        }
      };
      window.addEventListener('storage', handler);
      return () => window.removeEventListener('storage', handler);
    },
  };
}
