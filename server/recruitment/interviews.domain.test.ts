import type { Pool } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import type { DemoAccount, InterviewInput } from '../../src/lib/recruitmentTypes';
import { createInterviewService } from './interviews';
import { LOCK_RECRUITMENT } from './queue';
import type { InterviewJobPayload } from './queue';

const id = '3c23dfa0-ae83-4659-a9cc-424fbbd32201';
const hr = { id: 'hr-mira', role: 'hr' } as const;
const admin = { id: 'admin-dev', role: 'admin' } as const;
const panel = { id: 'panel-ishan', role: 'interviewer' } as const;
const employee = { id: 'staff-nila', role: 'employee' } as const;
const ishan = 'ishan.mehta@brightline.example';
const tara = 'tara.sen@brightline.example';
const candidate = 'somebody@candidates.example';
const fresh = 'new@candidates.example';
const input: InterviewInput = {
  candidateName: 'Private Candidate', candidateEmail: candidate, position: 'Developer', round: 'Panel',
  interviewerIds: [panel.id], date: '2027-02-01', time: '10:30', timeZone: 'Asia/Kolkata', durationMinutes: 30,
  locationType: 'online', location: 'https://meet.brightline.example/room', notes: 'Private notes', reminder: true,
};
const start = '2027-02-01T05:00:00.000Z';
const end = '2027-02-01T05:30:00.000Z';
const now = '2027-02-01T03:00:00.000Z';
const payload: InterviewJobPayload = { position: input.position, round: input.round, startsAt: start, endsAt: end,
  durationMinutes: 30, timeZone: input.timeZone, locationType: 'online', location: input.location };
const row = {
  id, version: 1, generation: 1, status: 'scheduled', candidate_name: input.candidateName, candidate_email: candidate,
  position: input.position, round: input.round, panel_ids: [panel.id], local_date: input.date, local_time: input.time,
  duration_minutes: 30, time_zone: input.timeZone, starts_at: new Date(start), ends_at: new Date(end),
  location_type: input.locationType, location: input.location, notes: input.notes, reminder: true,
  history: [{ action: 'scheduled', actor_id: hr.id, at: now, new_start: start, new_zone: input.timeZone, previous_start: null, previous_zone: null }],
  deliveries: [{ id: 'job', kind: 'reminder', recipient: candidate, status: 'suppressed', due_at: '2027-02-01T04:00:00Z',
    changed_at: now, attempts: 0, reason: 'TOO_CLOSE', payload: { secret: 'do not expose a payload' } }],
  calendar: { event_id: 'fake-event', status: 'scheduled', generation: 1 },
};

/** A SQL-boundary double: records real query text/parameters, but doesn't pretend to evaluate PostgreSQL predicates. */
function harness(options: {
  row?: typeof row | null;
  collision?: { duplicate: boolean; overlap: boolean };
  audience?: { recipient: string; kind: string; payload: InterviewJobPayload }[];
  reminded?: string[];
  writeError?: unknown;
} = {}) {
  const record = options.row === undefined ? row : options.row;
  const commands = new Map<string, { fingerprint: unknown; interview_id: unknown }>();
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    if (sql.includes('SELECT fingerprint, interview_id')) {
      const command = commands.get(JSON.stringify(params));
      return { rows: command ? [command] : [] };
    }
    if (sql.includes('INSERT INTO recruitment_local.commands')) {
      commands.set(JSON.stringify(params.slice(0, 2)), { fingerprint: params[2], interview_id: params[3] });
    }
    if (sql.includes('AS duplicate')) return { rows: [options.collision ?? { duplicate: false, overlap: false }] };
    if (sql.includes('SELECT DISTINCT ON (lower(recipient))')) return { rows: options.audience ?? [] };
    if (sql.includes('SELECT lower(recipient) AS recipient')) return { rows: (options.reminded ?? []).map((recipient) => ({ recipient })) };
    if (sql.includes('FROM recruitment_local.interviews i') && sql.trimStart().startsWith('SELECT')) {
      return { rows: record ? [params[0] && sql.includes('i.id = $1') ? { ...record, id: params[0] } : record] : [] };
    }
    if (sql.includes('INSERT INTO recruitment_local.interviews') && options.writeError) throw options.writeError;
    return { rows: [], rowCount: 1 };
  });
  const release = vi.fn();
  const connect = vi.fn(async () => ({ query, release }));
  const clock = vi.fn(() => new Date(now));
  const service = createInterviewService({ query, connect } as unknown as Pool, clock);
  const matching = (fragment: string) => query.mock.calls.filter(([sql]) => sql.includes(fragment));
  const jobs = () => matching('INSERT INTO recruitment_local.jobs').map(([, params = []]) => ({
    id: params[0], interviewId: params[1], generation: params[2], kind: params[3], recipient: params[4],
    payload: JSON.parse(String(params[5])) as InterviewJobPayload, dueAt: params[6], status: params[8], reason: params[9],
  }));
  return { query, connect, release, clock, service, matching, jobs };
}

const forbidden = { status: 403, code: 'forbidden' };
const notFound = { status: 404, code: 'not_found' };
const conflict = { status: 409, code: 'conflict' };

describe('interview service read policy', () => {
  it('rejects the employee on every operation and makes no query', async () => {
    const { service, query, connect } = harness();
    await expect(service.list(employee)).rejects.toMatchObject(forbidden);
    await expect(service.calendar(employee, '2027-02')).rejects.toMatchObject(forbidden);
    await expect(service.get(employee, id)).rejects.toMatchObject(forbidden);
    expect(() => service.interviewers(employee)).toThrow(expect.objectContaining(forbidden));
    await expect(service.create(employee, {}, '')).rejects.toMatchObject(forbidden);
    await expect(service.update(employee, id, {}, '')).rejects.toMatchObject(forbidden);
    await expect(service.transition(employee, id, 'cancel', {}, '')).rejects.toMatchObject(forbidden);
    expect(query).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
  });

  it('uses bound assignment filters and never projects private data into panel reads', async () => {
    const { service, query } = harness();
    const [listed] = await service.list(panel);
    expect(await service.get(panel, id)).toEqual(listed);
    expect(listed).toMatchObject({ candidateName: input.candidateName, interviewers: [{ id: panel.id, name: 'Ishan Mehta' }] });
    expect(listed).not.toHaveProperty('management');
    expect(JSON.stringify(listed)).not.toContain(candidate);
    expect(JSON.stringify(listed)).not.toContain(input.notes);
    expect(query.mock.calls[0][0]).toContain('p.staff_id = $1');
    expect(query.mock.calls[0][1]).toEqual([panel.id]);
    expect(query.mock.calls[1][0]).toContain('p.staff_id = $2');
    expect(query.mock.calls[1][1]).toEqual([id, panel.id]);
    for (const [sql] of query.mock.calls) expect(sql).not.toMatch(/candidate_email|\.notes|\.audit|\.jobs/);
    await expect(service.calendar(panel, '2027-02')).rejects.toMatchObject(forbidden);
    await expect(service.update(panel, id, {}, 'panel-edit')).rejects.toMatchObject(forbidden);
  });

  it('returns 404 for unassigned or missing records and rejects malformed ids without SQL', async () => {
    const { service, query } = harness({ row: null });
    await expect(service.get(panel, id)).rejects.toMatchObject(notFound);
    await expect(service.get(hr, id)).rejects.toMatchObject(notFound);
    await expect(service.get(hr, 'not-an-id')).rejects.toMatchObject(notFound);
    expect(query).toHaveBeenCalledTimes(2);
    await expect(service.list(panel)).resolves.toEqual([]);
  });

  it('maps management history, outbox and simulated calendar without returning raw job payloads', async () => {
    const { service, query } = harness();
    const result = await service.get(admin, id);
    expect(result.management).toEqual({ candidateEmail: candidate, notes: input.notes, reminder: true,
      history: [{ action: 'scheduled', actor: 'Mira Rao', at: now, newStart: start, newZone: input.timeZone }],
      deliveries: [{ id: 'job', kind: 'reminder', recipient: candidate, status: 'suppressed', dueAt: '2027-02-01T04:00:00.000Z',
        changedAt: now, attempts: 0, reason: 'TOO_CLOSE' }],
      simulatedCalendar: { eventId: 'fake-event', status: 'scheduled', version: 1 } });
    expect(service.interviewers(hr)).toEqual([{ id: panel.id, name: 'Ishan Mehta' }, { id: 'panel-tara', name: 'Tara Sen' }]);
    const [event] = await service.calendar(hr, '2027-02');
    expect(event).not.toHaveProperty('management');
    expect(query.mock.calls[1][0]).toContain('i.starts_at >= $1 AND i.starts_at < $2');
    expect(query.mock.calls[1][1]).toEqual([new Date('2027-01-31T18:30Z'), new Date('2027-02-28T18:30Z')]);
  });
});

describe('interview service commands', () => {
  it('locks before checking replay/availability, atomically enqueues normalized contacts and replays after time advances', async () => {
    const { service, query, matching, jobs, clock, release } = harness();
    const request = { ...input, candidateEmail: ' ISHAN.MEHTA@BRIGHTLINE.EXAMPLE ', position: "Product 'Research'" };
    const created = await service.create(hr, request, 'create');
    expect(query.mock.calls.slice(0, 3).map(([sql]) => sql)).toEqual(['BEGIN', 'SET TRANSACTION ISOLATION LEVEL READ COMMITTED', LOCK_RECRUITMENT]);
    expect(matching('AS duplicate')[0][0]).toContain('i.starts_at < $6 AND i.ends_at > $5');
    expect(matching('AS duplicate')[0][1]).toEqual([null, ishan, request.position, input.round, new Date(start), new Date(end), [ishan], [panel.id]]);
    expect(matching('INSERT INTO recruitment_local.interviews')[0][0]).not.toContain(request.position);
    expect(matching('INSERT INTO recruitment_local.commands')[0][1]).toEqual([hr.id, 'create', expect.stringMatching(/^[a-f0-9]{64}$/), created.id]);
    expect(jobs().map(({ kind, recipient }) => [kind, recipient])).toEqual([
      ['invite', ishan], ['calendar_upsert', null], ['reminder', ishan],
    ]);
    expect(jobs()[0].payload).toEqual({ ...payload, position: request.position });
    expect(jobs()[1].payload.attendees).toEqual([ishan]);
    expect(jobs()[2]).toMatchObject({ dueAt: new Date('2027-02-01T04:00Z'), status: 'pending', reason: null });
    expect(new Set(jobs().map((job) => job.id)).size).toBe(3);
    expect(query.mock.calls.at(-1)?.[0]).toBe('COMMIT');
    expect(release).toHaveBeenCalledWith(false);

    clock.mockReturnValue(new Date(end));
    const replay = await service.create(hr, { ...request, candidateEmail: ishan }, 'create');
    expect(replay.id).toBe(created.id);
    expect(clock).toHaveBeenCalledTimes(1);
    expect(matching('INSERT INTO recruitment_local.interviews')).toHaveLength(1);
    expect(jobs()).toHaveLength(3);
    await expect(service.create(hr, { ...request, notes: 'changed' }, 'create')).rejects.toMatchObject(conflict);
    await expect(service.transition(hr, created.id, 'cancel', { version: 1 }, 'create')).rejects.toMatchObject(conflict);
    clock.mockReturnValue(new Date(now));
    await service.create(admin, request, 'create');
    expect(matching('INSERT INTO recruitment_local.commands').map(([, params]) => params?.slice(0, 2)))
      .toEqual([[hr.id, 'create'], [admin.id, 'create']]);
  });

  it.each([
    [{ duplicate: true, overlap: true }, 'An identical booking already exists.'],
    [{ duplicate: false, overlap: true }, 'The candidate or an interviewer has an overlapping interview.'],
  ] as const)('rolls back on a conflict without storing a command or jobs', async (collision, message) => {
    const { service, query, matching, jobs } = harness({ collision });
    await expect(service.create(hr, input, 'conflict')).rejects.toMatchObject({ ...conflict, message });
    expect(query.mock.calls.at(-1)?.[0]).toBe('ROLLBACK');
    expect(matching('INSERT INTO recruitment_local')).toHaveLength(0);
    expect(jobs()).toHaveLength(0);
  });

  it('maps the unique-booking backstop and hides all PostgreSQL diagnostics', async () => {
    const writeError = Object.assign(new Error('DB DETAIL: sensitive fields'), { code: '23505', constraint: 'recruitment_unique_booking' });
    await expect(harness({ writeError }).service.create(hr, input, 'duplicate'))
      .rejects.toMatchObject({ ...conflict, message: 'An identical booking already exists.' });
    const { service, release } = harness({ writeError: new Error('Connection details: sensitive') });
    await expect(service.create(hr, input, 'fault')).rejects.toMatchObject({ status: 500, message: 'Interview data is unavailable.' });
    expect(release).toHaveBeenCalledWith(false);
  });

  it('records too-close reminders as suppressed with their actual due time and rejects past creates', async () => {
    const { service, jobs, clock, matching } = harness();
    clock.mockReturnValue(new Date('2027-02-01T04:10Z'));
    await service.create(hr, input, 'too-close');
    expect(jobs().filter((job) => job.kind === 'reminder')).toEqual([
      expect.objectContaining({ recipient: ishan, status: 'suppressed', reason: 'TOO_CLOSE', dueAt: new Date('2027-02-01T04:00Z') }),
      expect.objectContaining({ recipient: candidate, status: 'suppressed', reason: 'TOO_CLOSE', dueAt: new Date('2027-02-01T04:00Z') }),
    ]);
    clock.mockReturnValue(new Date(start));
    await expect(service.create(hr, input, 'past')).rejects.toMatchObject({ status: 400, code: 'validation' });
    expect(matching('INSERT INTO recruitment_local.interviews')).toHaveLength(1);
  });

  it('keeps notification generation and the outbox untouched for notes-only edits and rejects stale versions', async () => {
    const { service, matching, jobs, clock } = harness();
    clock.mockReturnValue(new Date(end));
    const notes = 'Replacement secret';
    await service.update(hr, id, { input: { ...input, notes }, version: 1 }, 'note');
    const [sql, params] = matching('UPDATE recruitment_local.interviews')[0];
    expect(sql).toContain('WHERE id = $1 AND version = $18');
    expect(params?.slice(13)).toEqual([notes, true, new Date(end), 1, 1]);
    expect(matching('INSERT INTO recruitment_local.audit')[0][1]).toEqual([id, 2, 'edited', hr.id, new Date(end), null, null, null, null]);
    expect(jobs()).toHaveLength(0);
    expect(matching('UPDATE recruitment_local.jobs')).toHaveLength(0);
    await expect(service.update(hr, id, { input, version: 2 }, 'stale')).rejects.toMatchObject(conflict);
    expect(matching('UPDATE recruitment_local.interviews')).toHaveLength(1);
  });

  it('updates informed contacts, invites new ones and carries removal notices into the current generation', async () => {
    const historical = { ...payload, location: 'https://old.brightline.example/room' };
    const { service, matching, jobs } = harness({ row: { ...row, generation: 3, version: 3 }, audience: [
      { recipient: ishan, kind: 'invite', payload }, { recipient: candidate, kind: 'update', payload },
      { recipient: tara, kind: 'invite', payload: historical },
      { recipient: 'closed@candidates.example', kind: 'cancel', payload },
    ] });
    await service.update(hr, id, { input: { ...input, time: '11:30', candidateEmail: fresh }, version: 3 }, 'reschedule');
    expect(matching('generation < $2')[0][1]).toEqual([id, 4, new Date(now), 'SUPERSEDED']);
    expect(jobs().map(({ kind, recipient }) => [kind, recipient])).toEqual([
      ['update', ishan], ['invite', fresh], ['cancel', candidate], ['cancel', tara], ['calendar_upsert', null],
      ['reminder', ishan], ['reminder', fresh],
    ]);
    expect(jobs().every((job) => job.generation === 4)).toBe(true);
    expect(jobs().find((job) => job.recipient === tara)?.payload).toEqual(historical);
    expect(jobs().find((job) => job.kind === 'calendar_upsert')?.payload.attendees).toEqual([ishan, fresh]);
    expect(jobs().filter((job) => job.kind === 'reminder').map((job) => job.dueAt)).toEqual([
      new Date('2027-02-01T05:00Z'), new Date('2027-02-01T05:00Z'),
    ]);
    expect(matching('INSERT INTO recruitment_local.audit')[0][1]).toEqual([
      id, 4, 'rescheduled', hr.id, new Date(now), new Date(start), input.timeZone, new Date('2027-02-01T06:00Z'), input.timeZone,
    ]);
  });

  it('handles simple reminder toggles without sending new invitations or bumping the generation', async () => {
    const disable = harness();
    await disable.service.update(hr, id, { input: { ...input, reminder: false }, version: 1 }, 'reminder-off');
    expect(disable.matching("reason = 'REMINDER_DISABLED'")[0][1]).toEqual([id, 1, new Date(now)]);
    expect(disable.jobs()).toHaveLength(0);

    const enable = harness({ row: { ...row, reminder: false }, reminded: [ishan] });
    await enable.service.update(hr, id, { input, version: 1 }, 'reminder-on');
    expect(enable.matching("AND reason = 'REMINDER_DISABLED'")[0][1]).toEqual([id, 1, new Date(now)]);
    expect(enable.jobs()).toEqual([expect.objectContaining({ kind: 'reminder', recipient: candidate, generation: 1 })]);
  });

  it('cancels without deleting and positively notifies both current and outstanding former recipients', async () => {
    const { service, matching, jobs } = harness({ audience: [{ recipient: tara, kind: 'invite', payload }] });
    await service.transition(admin, id, 'cancel', { version: 1 }, 'cancel');
    expect(matching('UPDATE recruitment_local.interviews')[0][1]).toEqual([id, 'cancelled', 2, new Date(now), 1]);
    expect(matching('DELETE')).toHaveLength(0);
    expect(matching('generation < $2')[0][1]).toEqual([id, 2, new Date(now), 'CANCELLED']);
    expect(jobs().map(({ kind, recipient, generation }) => [kind, recipient, generation])).toEqual([
      ['cancel', tara, 2], ['cancel', ishan, 2], ['cancel', candidate, 2], ['calendar_cancel', null, 2],
    ]);
    expect(jobs().every((job) => job.status === 'pending' && job.payload.attendees === undefined)).toBe(true);
  });

  it('completes only once the interview has ended and does not send new contact or calendar jobs', async () => {
    const { service, clock, matching, jobs } = harness();
    clock.mockReturnValue(new Date('2027-02-01T05:29:59.999Z'));
    await expect(service.transition(hr, id, 'complete', { version: 1 }, 'complete')).rejects.toMatchObject(conflict);
    expect(matching('UPDATE recruitment_local.interviews')).toHaveLength(0);
    clock.mockReturnValue(new Date(end));
    await service.transition(hr, id, 'complete', { version: 1 }, 'complete');
    expect(matching('UPDATE recruitment_local.interviews')[0][1]).toEqual([id, 'completed', 1, new Date(end), 1]);
    expect(matching("reason = 'COMPLETED'")[0][1]).toEqual([id, new Date(end)]);
    expect(jobs()).toHaveLength(0);
  });

  it.each(['cancelled', 'completed'])('rejects new mutations of a %s interview', async (status) => {
    const { service, matching } = harness({ row: { ...row, status } });
    await expect(service.update(hr, id, { input, version: 1 }, 'edit-terminal')).rejects.toMatchObject(conflict);
    await expect(service.transition(hr, id, 'cancel', { version: 1 }, 'cancel-terminal')).rejects.toMatchObject(conflict);
    expect(matching('UPDATE recruitment_local.interviews')).toHaveLength(0);
  });

  it('replays an update after a later version and rejects reusing its key on another id', async () => {
    const stored = { ...row };
    const { service, matching, clock } = harness({ row: stored });
    const body = { input: { ...input, notes: 'Private revision' }, version: 1 };
    await service.update(hr, id, body, 'stable-edit');
    stored.version = 2;
    stored.notes = body.input.notes;
    clock.mockReturnValue(new Date(end));
    await expect(service.update(hr, id, body, 'stable-edit')).resolves.toMatchObject({ id, version: 2 });
    await expect(service.update(hr, 'f5955e03-3b98-4454-a65d-c8e412a1e586', body, 'stable-edit')).rejects.toMatchObject(conflict);
    expect(matching('UPDATE recruitment_local.interviews')).toHaveLength(1);
    expect(clock).toHaveBeenCalledTimes(1);
  });

  it('does not let a malformed trusted actor id widen a panel read', async () => {
    const { service, query } = harness();
    const invalidActor = { role: 'interviewer' } as DemoAccount;
    await expect(service.get(invalidActor, id)).rejects.toMatchObject(forbidden);
    await expect(service.list(invalidActor)).rejects.toMatchObject(forbidden);
    expect(query).not.toHaveBeenCalled();
  });
});
