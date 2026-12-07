// In-memory stores with the same rules as the Postgres ones (optimistic locking, "unchanged" answers
// for a known version; single-use codes, counted wrong tries, fixed-window rate limits), for tests and
// the local shared-mode check. They never touch a database.

import type { MockDb } from '../src/services/mock/seed';
import { ConflictError, type AuthStore, type CodeChallenge, type EmailSession, type StateStore, type StoredState } from './state';

export interface MemoryStore extends StateStore {
  /** The stored copy, for assertions. */
  peek(): { db: MockDb | null; version: number } | null;
  /** How many loads returned the full data (the rest answered "unchanged"). */
  readonly fullLoads: number;
}

export function createMemoryStore(initial: { db: MockDb | null; version: number } | null = null): MemoryStore {
  let state = initial ? structuredClone(initial) : null;
  let fullLoads = 0;
  return {
    async load(knownVersion?: number | null): Promise<StoredState | null> {
      if (!state) return null;
      if (knownVersion !== undefined && knownVersion !== null && knownVersion === state.version) return { version: state.version };
      fullLoads += 1;
      return { version: state.version, db: state.db ? structuredClone(state.db) : null };
    },
    async save(db: MockDb, expectedVersion: number | null) {
      const current = state ? state.version : null;
      if (current !== expectedVersion) throw new ConflictError();
      state = { db: structuredClone(db), version: (current ?? 0) + 1 };
      return state.version;
    },
    async ping() {},
    peek: () => (state ? structuredClone(state) : null),
    get fullLoads() {
      return fullLoads;
    },
  };
}

export interface MemoryAuthStore extends AuthStore {
  /** Counts of what is stored, for assertions. */
  sizes(): { challenges: number; sessions: number; limits: number };
  /** Everything stored, as text, for "no email address or code is stored" assertions. */
  dump(): string;
}

export function createMemoryAuthStore(): MemoryAuthStore {
  const challenges = new Map<string, CodeChallenge>();
  const sessions = new Map<string, EmailSession>();
  const limits = new Map<string, { count: number; resetAt: Date }>();
  return {
    async hit(key, now, windowEndsAt) {
      const current = limits.get(key);
      const next =
        current && current.resetAt.getTime() > now.getTime()
          ? { count: current.count + 1, resetAt: current.resetAt }
          : { count: 1, resetAt: windowEndsAt };
      limits.set(key, next);
      return { ...next };
    },
    async clearLimit(key) {
      limits.delete(key);
    },
    async putChallenge(emailHash, challenge) {
      challenges.set(emailHash, { ...challenge });
    },
    async attemptChallenge(emailHash) {
      const challenge = challenges.get(emailHash);
      if (!challenge) return null;
      challenge.attempts += 1;
      return { ...challenge };
    },
    async consumeChallenge(emailHash, codeHash) {
      const challenge = challenges.get(emailHash);
      if (!challenge || challenge.codeHash !== codeHash) return false;
      challenges.delete(emailHash);
      return true;
    },
    async deleteChallenge(emailHash) {
      challenges.delete(emailHash);
    },
    async createSession(tokenHash, session) {
      sessions.set(tokenHash, { ...session });
    },
    async getSession(tokenHash) {
      const session = sessions.get(tokenHash);
      return session ? { ...session } : null;
    },
    async deleteSession(tokenHash) {
      sessions.delete(tokenHash);
    },
    async sweep(now) {
      const t = now.getTime();
      for (const [key, value] of challenges) if (value.expiresAt.getTime() <= t) challenges.delete(key);
      for (const [key, value] of sessions) if (value.expiresAt.getTime() <= t) sessions.delete(key);
      for (const [key, value] of limits) if (value.resetAt.getTime() <= t) limits.delete(key);
    },
    sizes: () => ({ challenges: challenges.size, sessions: sessions.size, limits: limits.size }),
    dump: () => JSON.stringify({ challenges: [...challenges], sessions: [...sessions], limits: [...limits] }),
  };
}
