import { createHash, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { canManageInterviews, REMINDER_MINUTES } from '../../src/lib/recruitmentTypes';
import type {
  DeliveryView, DemoAccount, InterviewChange, InterviewDetail, InterviewInput, InterviewStatus, InterviewSummary, StaffRef,
} from '../../src/lib/recruitmentTypes';
import { HttpError, isObject } from '../http';
import { DEMO_STAFF, findDemoStaff } from './fixtures';
import { istMonthRange, requireFutureStart, validateIdempotencyKey, validateInterview, validateVersion } from './interviewValidation';
import type { ValidatedInterview } from './interviewValidation';
import { enqueueJob, inTransaction, LOCK_RECRUITMENT } from './queue';
import type { InterviewJobPayload } from './queue';

type Actor = Pick<DemoAccount, 'id' | 'role'>;
type Reader = Pick<PoolClient, 'query'>;
type Timestamp = Date | string;
type Transition = 'cancel' | 'complete';

interface SummaryRow {
  id: string;
  version: number;
  status: InterviewStatus;
  candidate_name: string;
  position: string;
  round: string;
  panel_ids: string[];
  local_date: string;
  local_time: string;
  duration_minutes: number;
  time_zone: string;
  starts_at: Date;
  ends_at: Date;
  location_type: InterviewInput['locationType'];
  location: string;
}

interface StoredInterview extends SummaryRow {
  generation: number;
  candidate_email: string;
  notes: string;
  reminder: boolean;
}

interface AuditRow {
  action: InterviewChange['action'];
  actor_id: string;
  at: Timestamp;
  previous_start: Timestamp | null;
  previous_zone: string | null;
  new_start: Timestamp | null;
  new_zone: string | null;
}

interface DeliveryRow {
  id: string;
  kind: DeliveryView['kind'];
  recipient: string | null;
  status: DeliveryView['status'];
  due_at: Timestamp;
  changed_at: Timestamp;
  attempts: number;
  reason: string | null;
}

interface DetailRow extends StoredInterview {
  history: AuditRow[];
  deliveries: DeliveryRow[];
  calendar: { event_id: string; status: 'scheduled' | 'cancelled'; generation: number } | null;
}

const SUMMARY_COLUMNS = `i.id, i.version, i.status, i.candidate_name, i.position, i.round, i.local_date, i.local_time,
  i.duration_minutes, i.time_zone, i.starts_at, i.ends_at, i.location_type, i.location,
  ARRAY(SELECT p.staff_id FROM recruitment_local.panel p WHERE p.interview_id = i.id ORDER BY p.staff_id) AS panel_ids`;
const PRIVATE_COLUMNS = 'i.generation, i.candidate_email, i.notes, i.reminder';
const ASSIGNED = `EXISTS (SELECT 1 FROM recruitment_local.panel p WHERE p.interview_id = i.id AND p.staff_id = $2)`;
const MS_PER_MINUTE = 60_000;

function requireManager(actor: Actor): void {
  if (!actor.id || !canManageInterviews(actor.role)) throw new HttpError(403, 'forbidden', 'You cannot manage interviews.');
}

function requireReader(actor: Actor): void {
  if (!actor.id || (actor.role !== 'interviewer' && !canManageInterviews(actor.role))) {
    throw new HttpError(403, 'forbidden', 'You cannot view interviews.');
  }
}

const notFound = () => new HttpError(404, 'not_found', 'Interview not found.');
const duplicate = () => new HttpError(409, 'conflict', 'An identical booking already exists.');
const staleVersion = () => new HttpError(409, 'conflict', 'The interview changed. Reload it before making another edit.');

function interviewId(id: string): string {
  if (typeof id !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) throw notFound();
  return id.toLowerCase();
}

/** Do not let query diagnostics, constraint details or parameters escape the service. */
async function database<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof HttpError) throw error;
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === '23505' &&
      'constraint' in error && error.constraint === 'recruitment_unique_booking') throw duplicate();
    throw new HttpError(500, 'internal_error', 'Interview data is unavailable.');
  }
}

const iso = (value: Timestamp) => new Date(value).toISOString();
const staffRef = (id: string): StaffRef => ({ id, name: findDemoStaff(id)?.name ?? id });

function summary(row: SummaryRow): InterviewSummary {
  return {
    id: row.id, version: row.version, status: row.status, candidateName: row.candidate_name,
    position: row.position, round: row.round, interviewers: row.panel_ids.map(staffRef),
    date: row.local_date, time: row.local_time, durationMinutes: row.duration_minutes, timeZone: row.time_zone,
    startsAt: iso(row.starts_at), endsAt: iso(row.ends_at), locationType: row.location_type, location: row.location,
  };
}

async function detail(db: Reader, id: string, viewerId?: string): Promise<InterviewDetail> {
  if (viewerId !== undefined) {
    const { rows: [row] } = await db.query<SummaryRow>(
      `SELECT ${SUMMARY_COLUMNS} FROM recruitment_local.interviews i WHERE i.id = $1 AND ${ASSIGNED}`, [id, viewerId],
    );
    if (!row) throw notFound();
    return summary(row);
  }

  // One statement keeps the row, timeline and current delivery status on the same PostgreSQL snapshot.
  const { rows: [row] } = await db.query<DetailRow>(
    `SELECT ${SUMMARY_COLUMNS}, ${PRIVATE_COLUMNS},
      COALESCE((SELECT jsonb_agg(to_jsonb(a) ORDER BY a.version) FROM recruitment_local.audit a
        WHERE a.interview_id = i.id), '[]'::jsonb) AS history,
      COALESCE((SELECT jsonb_agg(to_jsonb(j) ORDER BY j.generation, j.due_at, j.kind, j.id) FROM (
        SELECT id, generation, kind, recipient, status, due_at, changed_at, attempts, reason
        FROM recruitment_local.jobs WHERE interview_id = i.id AND kind <> 'first_login'
      ) j), '[]'::jsonb) AS deliveries,
      (SELECT to_jsonb(c) FROM recruitment_local.calendar_links c WHERE c.interview_id = i.id) AS calendar
     FROM recruitment_local.interviews i WHERE i.id = $1`, [id],
  );
  if (!row) throw notFound();
  return {
    ...summary(row),
    management: {
      candidateEmail: row.candidate_email, notes: row.notes, reminder: row.reminder,
      history: row.history.map((a) => ({
        action: a.action, actor: findDemoStaff(a.actor_id)?.name ?? a.actor_id, at: iso(a.at),
        ...(a.previous_start !== null ? { previousStart: iso(a.previous_start) } : {}),
        ...(a.previous_zone !== null ? { previousZone: a.previous_zone } : {}),
        ...(a.new_start !== null ? { newStart: iso(a.new_start) } : {}),
        ...(a.new_zone !== null ? { newZone: a.new_zone } : {}),
      })),
      deliveries: row.deliveries.map((j) => ({ id: j.id, kind: j.kind, recipient: j.recipient, status: j.status,
        dueAt: iso(j.due_at), changedAt: iso(j.changed_at), attempts: j.attempts, reason: j.reason })),
      simulatedCalendar: row.calendar === null ? null : {
        eventId: row.calendar.event_id, status: row.calendar.status, version: row.calendar.generation,
      },
    },
  };
}

async function editable(client: PoolClient, id: string, version: number): Promise<StoredInterview> {
  const { rows: [row] } = await client.query<StoredInterview>(
    `SELECT ${SUMMARY_COLUMNS}, ${PRIVATE_COLUMNS} FROM recruitment_local.interviews i WHERE i.id = $1`, [id],
  );
  if (!row) throw notFound();
  if (row.version !== version) throw staleVersion();
  if (row.status !== 'scheduled') throw new HttpError(409, 'conflict', 'Only scheduled interviews can be changed.');
  return row;
}

function recipients(candidateEmail: string, panelIds: string[]): string[] {
  const addresses = new Set([candidateEmail.toLowerCase()]);
  for (const id of panelIds) {
    const member = findDemoStaff(id);
    if (member?.role === 'interviewer') addresses.add(member.email.toLowerCase());
  }
  return [...addresses].sort();
}

async function requireAvailability(client: PoolClient, interview: ValidatedInterview, id: string | null): Promise<void> {
  const { input, startsAt, endsAt } = interview;
  const emails = recipients(input.candidateEmail, input.interviewerIds);
  // An address may happen to be both a candidate and a panel member. Block overlaps in either capacity.
  const staffIds = DEMO_STAFF.filter((staff) => staff.role === 'interviewer' && emails.includes(staff.email.toLowerCase()))
    .map((staff) => staff.id);
  const { rows: [collision] } = await client.query<{ duplicate: boolean; overlap: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM recruitment_local.interviews i WHERE i.id IS DISTINCT FROM $1::uuid
         AND i.status <> 'cancelled' AND i.candidate_email = $2
         AND lower(i.position) = lower($3) AND lower(i.round) = lower($4) AND i.starts_at = $5
     ) AS duplicate, EXISTS (
       SELECT 1 FROM recruitment_local.interviews i WHERE i.id IS DISTINCT FROM $1::uuid
         AND i.status = 'scheduled' AND i.starts_at < $6 AND i.ends_at > $5
         AND (i.candidate_email = ANY($7::text[]) OR EXISTS (
           SELECT 1 FROM recruitment_local.panel p WHERE p.interview_id = i.id AND p.staff_id = ANY($8::text[])
         ))
     ) AS overlap`, [id, input.candidateEmail, input.position, input.round, startsAt, endsAt, emails, staffIds],
  );
  if (collision.duplicate) throw duplicate();
  if (collision.overlap) throw new HttpError(409, 'conflict', 'The candidate or an interviewer has an overlapping interview.');
}

function values(interview: ValidatedInterview) {
  const { input, startsAt, endsAt } = interview;
  return [input.candidateName, input.candidateEmail, input.position, input.round, input.date, input.time, input.timeZone,
    startsAt, endsAt, input.durationMinutes, input.locationType, input.location, input.notes, input.reminder];
}

async function setPanel(client: PoolClient, id: string, panel: string[]): Promise<void> {
  await client.query('DELETE FROM recruitment_local.panel WHERE interview_id = $1', [id]);
  await client.query(
    `INSERT INTO recruitment_local.panel (interview_id, staff_id) SELECT $1::uuid, staff_id FROM unnest($2::text[]) AS p(staff_id)`,
    [id, panel],
  );
}

async function audit(client: PoolClient, id: string, version: number, action: InterviewChange['action'], actor: Actor,
  now: Date, before?: StoredInterview, after?: ValidatedInterview): Promise<void> {
  await client.query(
    `INSERT INTO recruitment_local.audit (interview_id, version, action, actor_id, at, previous_start, previous_zone, new_start, new_zone)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [id, version, action, actor.id, now, before?.starts_at ?? null, before?.time_zone ?? null,
      after?.startsAt ?? null, after?.input.timeZone ?? null],
  );
}

function jobPayload(input: Pick<InterviewInput, 'position' | 'round' | 'timeZone' | 'durationMinutes' | 'locationType' | 'location'>,
  startsAt: Date, endsAt: Date): InterviewJobPayload {
  const { position, round, timeZone, durationMinutes, locationType, location } = input;
  return { position, round, startsAt: iso(startsAt), endsAt: iso(endsAt), timeZone, durationMinutes, locationType, location };
}

interface JobContext {
  interviewId: string;
  generation: number;
  now: Date;
  payload: InterviewJobPayload;
}

async function notifiedAudience(client: PoolClient, id: string): Promise<Map<string, InterviewJobPayload>> {
  const { rows } = await client.query<{ recipient: string; kind: 'invite' | 'update' | 'reminder' | 'cancel'; payload: InterviewJobPayload }>(
    `SELECT DISTINCT ON (lower(recipient)) lower(recipient) AS recipient, kind, payload
     FROM recruitment_local.jobs WHERE interview_id = $1 AND status = 'accepted'
       AND kind IN ('invite', 'update', 'reminder', 'cancel')
     ORDER BY lower(recipient), generation DESC, changed_at DESC, id DESC`, [id],
  );
  return new Map(rows.filter((row) => row.kind !== 'cancel').map((row) => [row.recipient, row.payload]));
}

async function suppressObsolete(client: PoolClient, job: JobContext, reason: 'SUPERSEDED' | 'CANCELLED'): Promise<void> {
  await client.query(
    `UPDATE recruitment_local.jobs SET status = 'suppressed', reason = $4, changed_at = $3
     WHERE interview_id = $1 AND generation < $2 AND status = 'pending'`,
    [job.interviewId, job.generation, job.now, reason],
  );
}

async function enqueueReminders(client: PoolClient, job: JobContext, addresses: string[]): Promise<void> {
  const dueAt = new Date(Date.parse(job.payload.startsAt) - REMINDER_MINUTES * MS_PER_MINUTE);
  const reason = dueAt < job.now ? 'TOO_CLOSE' : undefined;
  // Changing a location/panel without moving the start must not send a second reminder to an already reminded address.
  const { rows } = await client.query<{ recipient: string }>(
    `SELECT lower(recipient) AS recipient FROM recruitment_local.jobs
     WHERE interview_id = $1 AND kind = 'reminder' AND due_at = $2 AND status = 'accepted'`, [job.interviewId, dueAt],
  );
  const alreadyReminded = new Set(rows.map((row) => row.recipient));
  for (const recipient of addresses) {
    if (!alreadyReminded.has(recipient)) await enqueueJob(client, { ...job, kind: 'reminder', recipient, dueAt, reason });
  }
}

async function notifySchedule(client: PoolClient, job: JobContext, addresses: string[], reminder: boolean, edit: boolean): Promise<void> {
  const informed = edit ? await notifiedAudience(client, job.interviewId) : new Map<string, InterviewJobPayload>();
  for (const recipient of addresses) {
    await enqueueJob(client, { ...job, kind: informed.has(recipient) ? 'update' : 'invite', recipient, dueAt: job.now });
  }
  // Reissue undelivered removal notices at the latest generation until accepted. Use only what that address previously saw.
  const current = new Set(addresses);
  for (const [recipient, payload] of informed) {
    if (!current.has(recipient)) await enqueueJob(client, { ...job, payload, kind: 'cancel', recipient, dueAt: job.now });
  }
  await enqueueJob(client, { ...job, kind: 'calendar_upsert', payload: { ...job.payload, attendees: addresses }, dueAt: job.now });
  if (reminder) await enqueueReminders(client, job, addresses);
}

async function toggleReminders(client: PoolClient, job: JobContext, addresses: string[], enabled: boolean): Promise<void> {
  if (enabled) {
    // The reminder identity is stable within this generation; reopen only ones explicitly disabled by an edit.
    await client.query(
      `UPDATE recruitment_local.jobs SET status = CASE WHEN due_at < $3 THEN 'suppressed' ELSE 'pending' END,
         reason = CASE WHEN due_at < $3 THEN 'TOO_CLOSE' ELSE NULL END, changed_at = $3
       WHERE interview_id = $1 AND generation = $2 AND kind = 'reminder'
         AND status = 'suppressed' AND reason = 'REMINDER_DISABLED'`, [job.interviewId, job.generation, job.now],
    );
    await enqueueReminders(client, job, addresses);
  } else {
    await client.query(
      `UPDATE recruitment_local.jobs SET status = 'suppressed', reason = 'REMINDER_DISABLED', changed_at = $3
       WHERE interview_id = $1 AND generation = $2 AND kind = 'reminder' AND status = 'pending'`,
      [job.interviewId, job.generation, job.now],
    );
  }
}

async function notifyCancellation(client: PoolClient, job: JobContext, addresses: string[]): Promise<void> {
  const audience = await notifiedAudience(client, job.interviewId);
  for (const recipient of addresses) audience.set(recipient, job.payload);
  for (const [recipient, payload] of audience) {
    await enqueueJob(client, { ...job, payload, kind: 'cancel', recipient, dueAt: job.now });
  }
  await enqueueJob(client, { ...job, kind: 'calendar_cancel', dueAt: job.now });
}

export function createInterviewService(pool: Pool, clock: () => Date) {
  function mutate(actor: Actor, idempotencyKey: unknown, command: unknown[], run: (client: PoolClient, now: Date) => Promise<string>) {
    const key = validateIdempotencyKey(idempotencyKey);
    // Inputs are validated and normalized first, with stable property/panel ordering. 'command' includes the operation and target/version.
    const fingerprint = createHash('sha256').update(JSON.stringify(command)).digest('hex');
    return database(() => inTransaction(pool, async (client) => {
      // Take the shared worker lock before any read. Subsequent statements must see the previous lock holder's commits.
      await client.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
      await client.query(LOCK_RECRUITMENT);
      const { rows: [prior] } = await client.query<{ fingerprint: string; interview_id: string }>(
        'SELECT fingerprint, interview_id FROM recruitment_local.commands WHERE actor_id = $1 AND key = $2', [actor.id, key],
      );
      if (prior) {
        if (prior.fingerprint !== fingerprint) throw new HttpError(409, 'conflict', 'That Idempotency-Key was already used for another request.');
        return detail(client, prior.interview_id);
      }
      const id = await run(client, clock());
      await client.query('INSERT INTO recruitment_local.commands (actor_id, key, fingerprint, interview_id) VALUES ($1, $2, $3, $4)',
        [actor.id, key, fingerprint, id]);
      return detail(client, id);
    }));
  }

  return {
    async list(actor: Actor): Promise<InterviewSummary[]> {
      requireReader(actor);
      return database(async () => {
        const viewer = actor.role === 'interviewer' ? actor.id : null;
        const { rows } = await pool.query<SummaryRow>(
          `SELECT ${SUMMARY_COLUMNS} FROM recruitment_local.interviews i
           WHERE $1::text IS NULL OR EXISTS (
             SELECT 1 FROM recruitment_local.panel p WHERE p.interview_id = i.id AND p.staff_id = $1
           ) ORDER BY i.starts_at, i.id`, [viewer],
        );
        return rows.map(summary);
      });
    },

    async calendar(actor: Actor, month: string): Promise<InterviewSummary[]> {
      requireManager(actor);
      const range = istMonthRange(month);
      return database(async () => {
        const { rows } = await pool.query<SummaryRow>(
          `SELECT ${SUMMARY_COLUMNS} FROM recruitment_local.interviews i
           WHERE i.starts_at >= $1 AND i.starts_at < $2 ORDER BY i.starts_at, i.id`, range,
        );
        return rows.map(summary);
      });
    },

    async get(actor: Actor, id: string): Promise<InterviewDetail> {
      requireReader(actor);
      const target = interviewId(id);
      return database(() => detail(pool, target, actor.role === 'interviewer' ? actor.id : undefined));
    },

    interviewers(actor: Actor): StaffRef[] {
      requireManager(actor);
      return DEMO_STAFF.filter((staff) => staff.role === 'interviewer').map((staff) => staffRef(staff.id));
    },

    async create(actor: Actor, input: unknown, idempotencyKey: unknown): Promise<InterviewDetail> {
      requireManager(actor);
      const interview = validateInterview(input);
      return mutate(actor, idempotencyKey, ['create', interview.input], async (client, now) => {
        requireFutureStart(interview, now);
        await requireAvailability(client, interview, null);
        const id = randomUUID();
        await client.query(
          `INSERT INTO recruitment_local.interviews (id, version, generation, status, candidate_name, candidate_email,
             position, round, local_date, local_time, time_zone, starts_at, ends_at, duration_minutes, location_type, location, notes, reminder, changed_at)
           VALUES ($1, 1, 1, 'scheduled', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
          [id, ...values(interview), now],
        );
        const { interviewerIds, candidateEmail, reminder } = interview.input;
        await setPanel(client, id, interviewerIds);
        await audit(client, id, 1, 'scheduled', actor, now, undefined, interview);
        const job = { interviewId: id, generation: 1, now, payload: jobPayload(interview.input, interview.startsAt, interview.endsAt) };
        await notifySchedule(client, job, recipients(candidateEmail, interviewerIds), reminder, false);
        return id;
      });
    },

    async update(actor: Actor, id: string, body: unknown, idempotencyKey: unknown): Promise<InterviewDetail> {
      requireManager(actor);
      const target = interviewId(id);
      const version = validateVersion(isObject(body) ? body.version : undefined);
      const interview = validateInterview(isObject(body) ? body.input : undefined);
      return mutate(actor, idempotencyKey, ['update', target, version, interview.input], async (client, now) => {
        const before = await editable(client, target, version);
        const { input, startsAt, endsAt } = interview;
        const panelChanged = [...before.panel_ids].sort().join(',') !== input.interviewerIds.join(',');
        const intervalChanged = before.starts_at.getTime() !== startsAt.getTime() || before.ends_at.getTime() !== endsAt.getTime();
        const rescheduled = intervalChanged || before.time_zone !== input.timeZone;
        const audienceChanged = panelChanged || before.candidate_email !== input.candidateEmail;
        const notify = rescheduled || audienceChanged || before.position !== input.position || before.round !== input.round ||
          before.location_type !== input.locationType || before.location !== input.location;
        if (notify || (!before.reminder && input.reminder)) requireFutureStart(interview, now);
        if (notify) await requireAvailability(client, interview, target);
        const generation = before.generation + Number(notify);
        const updated = await client.query(
          `UPDATE recruitment_local.interviews SET candidate_name = $2, candidate_email = $3, position = $4, round = $5,
             local_date = $6, local_time = $7, time_zone = $8, starts_at = $9, ends_at = $10, duration_minutes = $11,
             location_type = $12, location = $13, notes = $14, reminder = $15, changed_at = $16, version = version + 1, generation = $17
           WHERE id = $1 AND version = $18`, [target, ...values(interview), now, generation, version],
        );
        if (updated.rowCount !== 1) throw staleVersion();
        if (panelChanged) await setPanel(client, target, input.interviewerIds);
        await audit(client, target, version + 1, rescheduled ? 'rescheduled' : 'edited', actor, now,
          rescheduled ? before : undefined, rescheduled ? interview : undefined);
        const job = { interviewId: target, generation, now, payload: jobPayload(input, startsAt, endsAt) };
        if (notify) {
          await suppressObsolete(client, job, 'SUPERSEDED');
          await notifySchedule(client, job, recipients(input.candidateEmail, input.interviewerIds), input.reminder, true);
        } else if (before.reminder !== input.reminder) {
          await toggleReminders(client, job, recipients(input.candidateEmail, input.interviewerIds), input.reminder);
        }
        return target;
      });
    },

    async transition(actor: Actor, id: string, action: Transition, body: unknown, idempotencyKey: unknown): Promise<InterviewDetail> {
      requireManager(actor);
      if (action !== 'cancel' && action !== 'complete') throw new HttpError(400, 'validation', 'Choose a valid interview action.');
      const target = interviewId(id);
      const version = validateVersion(isObject(body) ? body.version : undefined);
      return mutate(actor, idempotencyKey, [action, target, version], async (client, now) => {
        const before = await editable(client, target, version);
        const cancelling = action === 'cancel';
        if (!cancelling && now < before.ends_at) throw new HttpError(409, 'conflict', 'The interview has not ended yet.');
        const status = cancelling ? 'cancelled' : 'completed';
        const generation = before.generation + Number(cancelling);
        const updated = await client.query(
          `UPDATE recruitment_local.interviews SET status = $2, version = version + 1, generation = $3, changed_at = $4
           WHERE id = $1 AND version = $5`, [target, status, generation, now, version],
        );
        if (updated.rowCount !== 1) throw staleVersion();
        await audit(client, target, version + 1, status, actor, now);
        if (cancelling) {
          const job = { interviewId: target, generation, now, payload: jobPayload({ position: before.position, round: before.round,
            timeZone: before.time_zone, durationMinutes: before.duration_minutes, locationType: before.location_type, location: before.location },
          before.starts_at, before.ends_at) };
          await suppressObsolete(client, job, 'CANCELLED');
          await notifyCancellation(client, job, recipients(before.candidate_email, before.panel_ids));
        } else {
          // A completed interview no longer has work to dispatch. Keep previously accepted outcomes intact.
          await client.query(
            `UPDATE recruitment_local.jobs SET status = 'suppressed', reason = 'COMPLETED', changed_at = $2
             WHERE interview_id = $1 AND status = 'pending'`, [target, now],
          );
        }
        return target;
      });
    },
  };
}
