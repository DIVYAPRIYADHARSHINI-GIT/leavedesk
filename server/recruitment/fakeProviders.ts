import type { PoolClient } from 'pg';
import { INTERVIEW_TIME_ZONE } from '../../src/lib/recruitmentTypes.ts';
import { isSampleAddress } from './fixtures.ts';
import type { FirstLoginJobPayload, InterviewJobPayload } from './queue.ts';

type InterviewMailKind = 'invite' | 'update' | 'cancel' | 'reminder';

export type FakeMailJob = { id: string; recipient: string } & (
  | { kind: 'first_login'; payload: FirstLoginJobPayload }
  | { kind: InterviewMailKind; interviewId: string; generation: number; payload: InterviewJobPayload }
);

export type FakeCalendarJob = {
  id: string;
  recipient: null;
  kind: 'calendar_upsert' | 'calendar_cancel';
  interviewId: string;
  generation: number;
  payload: InterviewJobPayload;
};

type FakeJob = FakeMailJob | FakeCalendarJob;

/** Adapters do not own the transaction. Use only this client, with no external effects. */
export type FakeProviders = {
  sendMail(client: PoolClient, job: FakeMailJob, now: Date): Promise<void>;
  applyCalendar(client: PoolClient, job: FakeCalendarJob, now: Date): Promise<void>;
};

export type FakeProviderFailure = 'temporary' | 'permanent' | 'invalid_address' | 'invalid_payload';

export class FakeProviderError extends Error {
  readonly failure: FakeProviderFailure;

  constructor(failure: FakeProviderFailure) {
    super(failure);
    this.failure = failure;
  }
}

const interviewCopy: Record<InterviewMailKind, { subject: string; intro: string }> = {
  invite: { subject: 'Interview invitation', intro: 'You are invited to the following interview.' },
  update: { subject: 'Interview updated', intro: 'Please use these updated interview details.' },
  cancel: { subject: 'Interview cancelled', intro: 'This interview booking no longer applies to you.' },
  reminder: { subject: 'Interview reminder', intro: 'A reminder about your upcoming interview.' },
};

const ist = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: INTERVIEW_TIME_ZONE,
});

function formatIst(timestamp: string): string {
  // The producer supplies a zoned instant, not a wall time in the worker's host zone.
  const time = typeof timestamp === 'string' && /T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(timestamp) ? Date.parse(timestamp) : NaN;
  if (!Number.isFinite(time)) throw new FakeProviderError('invalid_payload');
  return `${ist.format(time)} IST`;
}

function singleLine(value: string): string {
  if (typeof value !== 'string') throw new FakeProviderError('invalid_payload');
  return value.replace(/\s+/g, ' ').trim();
}

/** A preview assembled only from allowlisted payload fields. Never logged or persisted. */
export function renderFakeEmail(job: FakeMailJob): { subject: string; text: string } {
  if (!job.payload || typeof job.payload !== 'object') throw new FakeProviderError('invalid_payload');
  if (job.kind === 'first_login') {
    const { providedName, verifiedEmail, signedInAt } = job.payload;
    return {
      subject: 'First sign-in alert',
      text: [
        `Provided name (not verified): ${singleLine(providedName)}`,
        `Verified email: ${singleLine(verifiedEmail)}`,
        `Sign-in time: ${formatIst(signedInAt)}`,
        'Approximate city/country: Unavailable',
      ].join('\n'),
    };
  }

  const { position, round, startsAt, endsAt, timeZone, durationMinutes, locationType, location } = job.payload;
  if (!Number.isInteger(durationMinutes) || durationMinutes <= 0 || (locationType !== 'online' && locationType !== 'office')) {
    throw new FakeProviderError('invalid_payload');
  }
  const copy = interviewCopy[job.kind];
  const startIst = formatIst(startsAt);
  const endIst = formatIst(endsAt);
  let scheduledZone: string[] = [];
  if (timeZone !== INTERVIEW_TIME_ZONE) {
    try {
      if (typeof timeZone !== 'string' || !timeZone) throw new FakeProviderError('invalid_payload');
      const local = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone });
      scheduledZone = [`Scheduled in ${timeZone}: ${local.format(Date.parse(startsAt))} to ${local.format(Date.parse(endsAt))}`];
    } catch { throw new FakeProviderError('invalid_payload'); }
  }
  return {
    subject: copy.subject,
    text: [
      copy.intro,
      '',
      `Position: ${singleLine(position)}`,
      `Round: ${singleLine(round)}`,
      `Starts: ${startIst}`,
      `Ends: ${endIst}`,
      ...scheduledZone,
      `Duration: ${durationMinutes} minutes`,
      `Location (${locationType}): ${singleLine(location)}`,
      '',
      'Contact: recruiting@brightline.example',
    ].join('\n'),
  };
}

function requireSampleAddress(email: unknown): void {
  if (typeof email !== 'string' || email !== email.trim() || !isSampleAddress(email)) {
    throw new FakeProviderError('invalid_address');
  }
}

export function createFakeProviders(options: {
  fail?: (job: FakeJob) => 'temporary' | 'permanent' | undefined;
} = {}): FakeProviders {
  function injectFailure(job: FakeJob): void {
    const failure = options.fail?.(job);
    if (failure === 'temporary' || failure === 'permanent') throw new FakeProviderError(failure);
  }

  return {
    async sendMail(client, job, now) {
      requireSampleAddress(job.recipient);
      if (job.kind === 'first_login') requireSampleAddress(job.payload?.verifiedEmail);
      renderFakeEmail(job);
      // A duplicate key is already accepted; its original timestamp stays intact.
      if ((await client.query('SELECT 1 FROM recruitment_local.fake_mail_receipts WHERE job_id = $1', [job.id])).rows.length) return;
      injectFailure(job);
      await client.query(
        `INSERT INTO recruitment_local.fake_mail_receipts (job_id, accepted_at)
         VALUES ($1, $2) ON CONFLICT (job_id) DO NOTHING`,
        [job.id, now],
      );
    },

    async applyCalendar(client, job, now) {
      if (!job.payload || typeof job.payload !== 'object') throw new FakeProviderError('invalid_payload');
      const { attendees } = job.payload;
      if (attendees !== undefined) {
        if (!Array.isArray(attendees)) throw new FakeProviderError('invalid_payload');
        for (const attendee of attendees) requireSampleAddress(attendee);
      }
      injectFailure(job);
      if (job.kind === 'calendar_cancel') {
        // No event to cancel if the original upsert never ran. Do not invent one.
        await client.query(
          `UPDATE recruitment_local.calendar_links
           SET status = 'cancelled', generation = $2, changed_at = $3
           WHERE interview_id = $1 AND generation <= $2 AND (generation < $2 OR status <> 'cancelled')`,
          [job.interviewId, job.generation, now],
        );
      } else {
        await client.query(
          `INSERT INTO recruitment_local.calendar_links (interview_id, event_id, generation, status, changed_at)
           VALUES ($1, $2, $3, 'scheduled', $4)
           ON CONFLICT (interview_id) DO UPDATE SET
             generation = EXCLUDED.generation, status = EXCLUDED.status, changed_at = EXCLUDED.changed_at
           WHERE calendar_links.generation < EXCLUDED.generation`,
          [job.interviewId, `fake-interview-${job.interviewId}`, job.generation, now],
        );
      }
    },
  };
}
