import type { Pool, PoolClient } from 'pg';
import type { DeliveryStatus, InterviewStatus } from '../../src/lib/recruitmentTypes.ts';
import { createFakeProviders, FakeProviderError } from './fakeProviders.ts';
import type { FakeCalendarJob, FakeMailJob, FakeProviders } from './fakeProviders.ts';
import { DEMO_STAFF } from './fixtures.ts';
import { inTransaction, LOCK_RECRUITMENT } from './queue.ts';

type DueJob = (FakeMailJob | FakeCalendarJob) & {
  attempts: number;
  currentGeneration: number | null;
  interviewStatus: InterviewStatus | null;
  startsAt: Date | null;
  endsAt: Date | null;
  isCurrentCandidate: boolean | null;
};

type SuppressionReason = 'SUPERSEDED' | 'INTERVIEW_INACTIVE' | 'RECIPIENT_NOT_REMOVED' | 'INTERVIEW_STARTED' | 'INTERVIEW_ENDED';
type FailureReason = 'PROVIDER_TEMPORARY' | 'RETRIES_EXHAUSTED' | 'PROVIDER_PERMANENT' | 'PROVIDER_ERROR' | 'INVALID_SAMPLE_ADDRESS' | 'INVALID_PAYLOAD';

const MAX_ATTEMPTS = 3;
const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 100;

async function suppressionReason(client: PoolClient, job: DueJob, now: Date): Promise<SuppressionReason | null> {
  if (job.kind === 'first_login') return null;
  // Notification generation is independent of the business record's edit version.
  if (job.currentGeneration === null || job.currentGeneration !== job.generation) return 'SUPERSEDED';

  if (job.kind === 'calendar_cancel') return job.interviewStatus === 'cancelled' ? null : 'INTERVIEW_INACTIVE';
  if (job.kind === 'cancel') {
    if (job.interviewStatus === 'cancelled') return null;
    if (job.interviewStatus !== 'scheduled') return 'INTERVIEW_INACTIVE';
    // In a scheduled interview, a current-generation cancel can withdraw a removed
    // recipient's invitation; it must not notify someone still on the booking.
    if (job.isCurrentCandidate) return 'RECIPIENT_NOT_REMOVED';
    const staffIds = DEMO_STAFF.filter((staff) => staff.email === job.recipient.toLowerCase()).map((staff) => staff.id);
    if (staffIds.length) {
      const { rows } = await client.query(
        'SELECT 1 FROM recruitment_local.panel WHERE interview_id = $1 AND staff_id = ANY($2::text[]) LIMIT 1',
        [job.interviewId, staffIds],
      );
      if (rows.length) return 'RECIPIENT_NOT_REMOVED';
    }
    return null;
  }

  if (job.interviewStatus !== 'scheduled' || job.startsAt === null || job.endsAt === null) return 'INTERVIEW_INACTIVE';
  if (job.kind === 'reminder' && now >= job.startsAt) return 'INTERVIEW_STARTED';
  if (now >= job.endsAt) return 'INTERVIEW_ENDED';
  return null;
}

async function recordOutcome(client: PoolClient, id: string, now: Date, outcome: {
  status: DeliveryStatus;
  reason: SuppressionReason | FailureReason | null;
  attempted: boolean;
  retryAt?: Date;
}): Promise<void> {
  await client.query(
    `UPDATE recruitment_local.jobs SET status = $2, reason = $3, attempts = attempts + $4,
       changed_at = $5, ready_at = COALESCE($6::timestamptz, ready_at)
     WHERE id = $1`,
    [id, outcome.status, outcome.reason, outcome.attempted ? 1 : 0, now, outcome.retryAt ?? null],
  );
}

function providerFailure(error: unknown, attempts: number, now: Date): {
  status: 'pending' | 'failed'; reason: FailureReason; retryAt?: Date;
} {
  if (error instanceof FakeProviderError) {
    switch (error.failure) {
      case 'temporary':
        return attempts < MAX_ATTEMPTS
          ? { status: 'pending', reason: 'PROVIDER_TEMPORARY', retryAt: new Date(now.getTime() + 60_000 * 2 ** (attempts - 1)) }
          : { status: 'failed', reason: 'RETRIES_EXHAUSTED' };
      case 'permanent': return { status: 'failed', reason: 'PROVIDER_PERMANENT' };
      case 'invalid_address': return { status: 'failed', reason: 'INVALID_SAMPLE_ADDRESS' };
      case 'invalid_payload': return { status: 'failed', reason: 'INVALID_PAYLOAD' };
    }
  }
  return { status: 'failed', reason: 'PROVIDER_ERROR' };
}

/** Run one bounded, caller-driven tick. Returns due rows processed, including suppressions and retries. */
export async function runRecruitmentTick(
  pool: Pool,
  now: Date,
  providers: FakeProviders = createFakeProviders(),
  limit = DEFAULT_LIMIT,
): Promise<number> {
  const batchSize = Number.isFinite(limit) ? Math.min(MAX_LIMIT, Math.floor(limit)) : 0;
  let processed = 0;
  while (processed < batchSize) {
    const found = await inTransaction(pool, async (client) => {
      await client.query(LOCK_RECRUITMENT);
      const { rows: [job] } = await client.query<DueJob>(
        `SELECT j.id, j.interview_id AS "interviewId", j.generation, j.kind, j.recipient, j.payload, j.attempts,
                i.generation AS "currentGeneration", i.status AS "interviewStatus",
                i.starts_at AS "startsAt", i.ends_at AS "endsAt",
                i.candidate_email = lower(j.recipient) AS "isCurrentCandidate"
         FROM recruitment_local.jobs j LEFT JOIN recruitment_local.interviews i ON i.id = j.interview_id
         WHERE j.status = 'pending' AND j.ready_at <= $1 AND j.due_at <= $1
         ORDER BY j.ready_at, j.id LIMIT 1 FOR UPDATE OF j`,
        [now],
      );
      if (!job) return false;

      const reason = await suppressionReason(client, job, now);
      if (reason) {
        await recordOutcome(client, job.id, now, { status: 'suppressed', reason, attempted: false });
        return true;
      }

      // Keep the transaction lock and the job row while undoing any partial adapter write.
      await client.query('SAVEPOINT fake_dispatch');
      let outcome: ReturnType<typeof providerFailure> | { status: 'accepted'; reason: null };
      try {
        if (job.recipient === null) await providers.applyCalendar(client, job, now);
        else await providers.sendMail(client, job, now);
        outcome = { status: 'accepted', reason: null };
      } catch (error) {
        await client.query('ROLLBACK TO SAVEPOINT fake_dispatch');
        outcome = providerFailure(error, job.attempts + 1, now);
      }
      await client.query('RELEASE SAVEPOINT fake_dispatch');
      await recordOutcome(client, job.id, now, { ...outcome, attempted: true });
      return true;
    });
    if (!found) break;
    processed += 1;
  }
  return processed;
}
