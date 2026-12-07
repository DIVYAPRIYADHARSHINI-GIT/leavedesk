// The storage contract the API uses for the shared demo data, and its two failure types. The live
// site keeps the data in Postgres (store.ts); tests and the local shared-mode check use memoryStore.ts.

import type { MockDb } from '../src/services/mock/seed';

export interface StoredState {
  version: number;
  /**
   * The data. `undefined` when the caller passed `knownVersion` and it is still current, so its own
   * copy is up to date and nothing was downloaded. `null` when the stored data is from an older app
   * version and has to be replaced.
   */
  db?: MockDb | null;
}

export interface StateStore {
  /**
   * The stored demo data, or null when nothing has been stored yet. Pass the version of a copy you
   * already hold as `knownVersion`: if it is still current, only the version comes back. That keeps
   * database egress tiny for the many requests that change nothing (the free plan has a monthly cap).
   */
  load(knownVersion?: number | null): Promise<StoredState | null>;
  /**
   * Save `db` only if nobody else saved since `expectedVersion` was read (optimistic locking), or,
   * with `expectedVersion` null, only if nothing is stored yet. Otherwise throws ConflictError.
   * Returns the new version.
   */
  save(db: MockDb, expectedVersion: number | null): Promise<number>;
  /** A cheap round trip, for the health check. */
  ping(): Promise<void>;
}

/**
 * `not_configured`: DATABASE_URL is missing or wrong (bad URL, wrong password, unknown database).
 * `unreachable`: the database can't be used right now (paused, starting up, network, timeout).
 */
export type UnavailableReason = 'not_configured' | 'unreachable';

/** The database can't be used right now. The API answers 503 with a plain message. */
export class DatabaseUnavailableError extends Error {
  readonly reason: UnavailableReason;
  /**
   * A short code (an SQLSTATE such as 28P01, or a Node code such as ENOTFOUND) for the logs and the
   * health check. Never a driver message, which could repeat connection details.
   */
  readonly detail: string | undefined;

  constructor(reason: UnavailableReason, detail?: string) {
    super(reason === 'not_configured' ? 'The database is not configured.' : 'The database could not be reached.');
    this.name = 'DatabaseUnavailableError';
    this.reason = reason;
    this.detail = detail;
  }
}

/** Another request saved first. The caller loads the fresh copy and tries again. */
export class ConflictError extends Error {
  constructor() {
    super('The data changed while this request was being handled.');
    this.name = 'ConflictError';
  }
}

// ---- Work-email sign-in (see emailAuth.ts) ----
// Nothing here holds an email address, a code or a cookie: only keyed SHA-256 fingerprints of them,
// counts and times. Each browser keeps the shortened address it showed (d•••a@company.com) itself.

/** A sign-in code that was emailed. */
export interface CodeChallenge {
  /** SHA-256 fingerprint of the code, never the code itself. */
  codeHash: string;
  /** Tries so far (each try is counted before it is checked). */
  attempts: number;
  sentAt: Date;
  expiresAt: Date;
}

/** A browser that confirmed a work email, keyed by a fingerprint of its cookie's random token. */
export interface EmailSession {
  createdAt: Date;
  expiresAt: Date;
}

/** Storage for sign-in codes, confirmed-email sessions and rate-limit counters. */
export interface AuthStore {
  /**
   * Counts one use of a rate-limited action and returns the count in the current window. A window
   * that has ended (resetAt <= now) starts again at 1 and ends at `windowEndsAt`.
   */
  hit(key: string, now: Date, windowEndsAt: Date): Promise<{ count: number; resetAt: Date }>;
  /** Forgets a rate-limit window (used when an email could not be sent, so the wait doesn't apply). */
  clearLimit(key: string): Promise<void>;
  /** Stores the code for an address fingerprint, replacing an earlier code for it. */
  putChallenge(emailHash: string, challenge: CodeChallenge): Promise<void>;
  /**
   * Counts one try at the code (before it is checked, so requests sent in parallel can't get more
   * tries than allowed) and returns the code with the new count, or null when there is no code.
   */
  attemptChallenge(emailHash: string): Promise<CodeChallenge | null>;
  /**
   * Uses the code up. True only for the one request that removes it, so a code can't be used twice
   * (or after a newer code replaced it).
   */
  consumeChallenge(emailHash: string, codeHash: string): Promise<boolean>;
  deleteChallenge(emailHash: string): Promise<void>;
  createSession(tokenHash: string, session: EmailSession): Promise<void>;
  getSession(tokenHash: string): Promise<EmailSession | null>;
  deleteSession(tokenHash: string): Promise<void>;
  /** Deletes codes, sessions and rate-limit windows that have expired. */
  sweep(now: Date): Promise<void>;
}
