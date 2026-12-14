import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { DeliveryKind } from '../../src/lib/recruitmentTypes';

export async function inTransaction<T>(pool: Pool, run: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  let discard = false;
  try {
    await client.query('BEGIN');
    const result = await run(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      discard = true;
    }
    throw error;
  } finally {
    client.release(discard);
  }
}

/** Serialize local mutations and fake dispatch, so cancelling and dispatching have a defined order. */
export const LOCK_RECRUITMENT = 'SELECT pg_advisory_xact_lock(127934855, 701)';

export interface InterviewJobPayload {
  position: string;
  round: string;
  startsAt: string;
  endsAt: string;
  timeZone: string;
  durationMinutes: number;
  locationType: 'online' | 'office';
  location: string;
  /** Only present on a fake calendar upsert. */
  attendees?: string[];
}

export type FirstLoginJobPayload = {
  providedName: string;
  verifiedEmail: string;
  signedInAt: string;
};

interface InterviewJobInput {
  kind: Exclude<DeliveryKind, 'first_login'>;
  interviewId: string;
  /** Notification generation, not the edit revision. */
  generation: number;
  recipient?: string;
  payload: InterviewJobPayload;
  dueAt: Date;
  now: Date;
  reason?: 'TOO_CLOSE';
}
interface FirstLoginJobInput {
  kind: 'first_login';
  staffId: string;
  recipient: string;
  payload: FirstLoginJobPayload;
  dueAt: Date;
  now: Date;
}

/** Inserts the intent in the caller's transaction. The same logical job always gets the same key. */
export async function enqueueJob(client: PoolClient, job: InterviewJobInput | FirstLoginJobInput): Promise<void> {
  const first = job.kind === 'first_login';
  const address = job.recipient ?? null;
  const key = first ? [job.kind, job.staffId] : [job.interviewId, job.generation, job.kind, address];
  const id = createHash('sha256').update(JSON.stringify(key)).digest('hex');
  const reason = first ? null : job.reason ?? null;
  await client.query(
    `INSERT INTO recruitment_local.jobs
      (id, interview_id, generation, kind, recipient, payload, due_at, ready_at, changed_at, status, reason)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $7, $8, $9, $10) ON CONFLICT (id) DO NOTHING`,
    [id, first ? null : job.interviewId, first ? null : job.generation, job.kind, address, JSON.stringify(job.payload), job.dueAt, job.now,
      reason ? 'suppressed' : 'pending', reason],
  );
}
