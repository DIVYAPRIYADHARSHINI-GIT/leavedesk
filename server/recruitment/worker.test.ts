import type { Pool } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import type { DeliveryKind, DeliveryStatus, InterviewStatus } from '../../src/lib/recruitmentTypes.ts';
import { createFakeProviders, FakeProviderError } from './fakeProviders.ts';
import type { FakeProviders } from './fakeProviders.ts';
import { LOCK_RECRUITMENT } from './queue.ts';
import { runRecruitmentTick } from './worker.ts';

const now = new Date('2026-12-13T10:00:00Z');
const later = (minutes: number) => new Date(now.getTime() + minutes * 60_000);
const payload = {
  position: 'Design Engineer', round: 'Technical', startsAt: later(60).toISOString(), endsAt: later(90).toISOString(),
  timeZone: 'Asia/Kolkata', durationMinutes: 30, locationType: 'office', location: 'Brightline Studio',
};

function job(id: string, kind: DeliveryKind, overrides: Partial<TestJob> = {}): TestJob {
  return {
    id, kind, payload, interviewId: 'interview-1', generation: 2, currentGeneration: 2,
    interviewStatus: 'scheduled', isCurrentCandidate: false, startsAt: later(60), endsAt: later(90),
    attempts: 0, dueAt: now, readyAt: now, status: 'pending', reason: null,
    recipient: kind === 'calendar_upsert' || kind === 'calendar_cancel' ? null : 'candidate@brightline.example',
    ...overrides,
  };
}

type TestJob = {
  id: string; kind: DeliveryKind; payload: unknown; recipient: string | null;
  interviewId: string | null; generation: number | null; currentGeneration: number | null;
  interviewStatus: InterviewStatus | null; isCurrentCandidate: boolean; startsAt: Date; endsAt: Date;
  dueAt: Date; readyAt: Date; status: DeliveryStatus; reason: string | null; attempts: number;
};

function fakePool(jobs: TestJob[], panelIds: string[] = []) {
  const statements: string[] = [];
  const receipts = new Set<string>();
  let savedReceipts: string[] = [];
  const release = vi.fn();
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    statements.push(sql);
    if (sql.includes('FROM recruitment_local.jobs j')) {
      expect(statements.slice(-3, -1)).toEqual(['BEGIN', LOCK_RECRUITMENT]);
      expect(sql).toContain("j.status = 'pending' AND j.ready_at <= $1 AND j.due_at <= $1");
      expect(sql).toContain('ORDER BY j.ready_at, j.id LIMIT 1 FOR UPDATE OF j');
      const cutoff = params[0] as Date;
      const due = jobs.filter((j) => j.status === 'pending' && j.readyAt <= cutoff && j.dueAt <= cutoff)
        .sort((a, b) => a.readyAt.getTime() - b.readyAt.getTime() || a.id.localeCompare(b.id));
      return { rows: due.slice(0, 1) };
    }
    if (sql.includes('FROM recruitment_local.panel')) {
      return { rows: (params[1] as string[]).filter((id) => panelIds.includes(id)) };
    }
    if (sql.startsWith('UPDATE recruitment_local.jobs')) {
      const [id, status, reason, increment, , retryAt] = params as [string, DeliveryStatus, string | null, number, Date, Date | null];
      const row = jobs.find((j) => j.id === id)!;
      row.status = status;
      row.reason = reason;
      row.attempts += increment;
      row.readyAt = retryAt ?? row.readyAt;
    }
    if (sql === 'SAVEPOINT fake_dispatch') savedReceipts = [...receipts];
    if (sql === 'ROLLBACK TO SAVEPOINT fake_dispatch') {
      receipts.clear();
      for (const receipt of savedReceipts) receipts.add(receipt);
    }
    if (sql.startsWith('SELECT 1 FROM recruitment_local.fake_mail_receipts')) {
      return { rows: receipts.has(params[0] as string) ? [1] : [] };
    }
    if (sql.startsWith('INSERT INTO recruitment_local.fake_mail_receipts')) receipts.add(params[0] as string);
    return { rows: [] };
  });
  const pool = { connect: vi.fn(async () => ({ query, release })) } as unknown as Pool;
  return { pool, statements, receipts, release };
}

function spies() {
  return {
    sendMail: vi.fn<FakeProviders['sendMail']>().mockResolvedValue(undefined),
    applyCalendar: vi.fn<FakeProviders['applyCalendar']>().mockResolvedValue(undefined),
  } satisfies FakeProviders;
}

describe('recruitment tick', () => {
  it('processes only the bounded due/pending work, including independent first login, in locked transactions', async () => {
    const rows = [
      job('b-first-login', 'first_login', { interviewId: null, generation: null, currentGeneration: null, interviewStatus: null }),
      job('a-invite', 'invite'), job('future', 'invite', { dueAt: later(1) }),
      job('terminal', 'invite', { status: 'accepted' }),
    ];
    const { pool, release, statements } = fakePool(rows);
    const providers = spies();
    expect(await runRecruitmentTick(pool, now, providers, 0)).toBe(0);
    expect(await runRecruitmentTick(pool, now, providers, 1)).toBe(1);
    expect(await runRecruitmentTick(pool, now, providers, 5)).toBe(1);
    expect(providers.sendMail.mock.calls.map(([, row]) => row.id)).toEqual(['a-invite', 'b-first-login']);
    expect(rows[1]).toMatchObject({ status: 'accepted', attempts: 1, reason: null });
    expect(rows[2].attempts).toBe(0);
    expect(statements.filter((sql) => sql === 'COMMIT')).toHaveLength(3);
    expect(release).toHaveBeenCalledTimes(3);
  });

  it('suppresses stale, inactive and expired intents without attempting delivery', async () => {
    const rows = [
      job('old-cancel', 'cancel', { generation: 1, interviewStatus: 'cancelled' }),
      job('cancelled-update', 'update', { interviewStatus: 'cancelled' }),
      job('completed-reminder', 'reminder', { interviewStatus: 'completed' }),
      job('at-start', 'reminder', { startsAt: now }),
      job('at-end', 'calendar_upsert', { startsAt: later(-30), endsAt: now }),
      job('wrong-calendar-cancel', 'calendar_cancel'),
    ];
    const { pool } = fakePool(rows);
    const providers = spies();
    expect(await runRecruitmentTick(pool, now, providers)).toBe(rows.length);
    expect(rows.map(({ status, attempts }) => [status, attempts])).toEqual(rows.map(() => ['suppressed', 0]));
    expect(rows.map((row) => row.reason)).toEqual([
      'SUPERSEDED', 'INTERVIEW_INACTIVE', 'INTERVIEW_INACTIVE', 'INTERVIEW_STARTED', 'INTERVIEW_ENDED', 'INTERVIEW_INACTIVE',
    ]);
    expect(providers.sendMail).not.toHaveBeenCalled();
    expect(providers.applyCalendar).not.toHaveBeenCalled();
  });

  it('dispatches current cancellations after expiry and only notifies removed recipients while scheduled', async () => {
    const rows = [
      job('cancelled', 'cancel', { interviewStatus: 'cancelled', startsAt: later(-30), endsAt: now }),
      job('calendar', 'calendar_cancel', { interviewStatus: 'cancelled', startsAt: later(-30), endsAt: now }),
      job('removed', 'cancel', { recipient: 'tara.sen@brightline.example' }),
      job('candidate', 'cancel', { isCurrentCandidate: true }),
      job('panel', 'cancel', { recipient: 'ishan.mehta@brightline.example' }),
    ];
    const { pool } = fakePool(rows, ['panel-ishan']);
    const providers = spies();
    await runRecruitmentTick(pool, now, providers);
    expect(providers.sendMail.mock.calls.map(([, row]) => row.id)).toEqual(['cancelled', 'removed']);
    expect(providers.applyCalendar.mock.calls.map(([, row]) => row.id)).toEqual(['calendar']);
    expect(rows.slice(3).map((row) => row.reason)).toEqual(['RECIPIENT_NOT_REMOVED', 'RECIPIENT_NOT_REMOVED']);
  });

  it('retries known temporary failures with backoff, stops at three attempts, and leaves dueAt alone', async () => {
    const row = job('retry', 'invite');
    const { pool, receipts } = fakePool([row]);
    const providers = createFakeProviders({ fail: () => 'temporary' });
    expect(await runRecruitmentTick(pool, now, providers)).toBe(1);
    expect(row).toMatchObject({ status: 'pending', reason: 'PROVIDER_TEMPORARY', attempts: 1, readyAt: later(1), dueAt: now });
    expect(await runRecruitmentTick(pool, now, providers)).toBe(0);
    await runRecruitmentTick(pool, later(1), providers);
    expect(row).toMatchObject({ status: 'pending', attempts: 2, readyAt: later(3) });
    await runRecruitmentTick(pool, later(3), providers);
    expect(row).toMatchObject({ status: 'failed', reason: 'RETRIES_EXHAUSTED', attempts: 3 });
    expect(await runRecruitmentTick(pool, later(30), providers)).toBe(0);
    expect(receipts.size).toBe(0);
  });

  it('rolls back a receipt written before a failure, then commits the receipt and acceptance together on retry', async () => {
    const row = job('partial', 'invite');
    const { pool, statements, receipts } = fakePool([row]);
    const realFake = createFakeProviders();
    const providers: FakeProviders = {
      ...realFake,
      async sendMail(...args) {
        await realFake.sendMail(...args);
        if (args[2] === now) throw new FakeProviderError('temporary');
      },
    };
    await runRecruitmentTick(pool, now, providers, 1);
    expect(receipts.has(row.id)).toBe(false);
    expect(statements.at(-4)).toBe('ROLLBACK TO SAVEPOINT fake_dispatch');
    expect(statements.at(-1)).toBe('COMMIT');
    expect(row.status).toBe('pending');
    await runRecruitmentTick(pool, later(1), providers, 1);
    expect(receipts.has(row.id)).toBe(true);
    expect(row).toMatchObject({ status: 'accepted', reason: null, attempts: 2 });
  });

  it('rechecks generation and start time on retry rather than sending formerly valid work', async () => {
    const rescheduled = job('rescheduled', 'update');
    const reminder = job('reminder', 'reminder', { startsAt: later(1) });
    const { pool, receipts } = fakePool([rescheduled, reminder]);
    const fail = vi.fn<() => 'temporary'>().mockReturnValue('temporary');
    const providers = createFakeProviders({ fail });
    await runRecruitmentTick(pool, now, providers);
    rescheduled.currentGeneration = 3;
    await runRecruitmentTick(pool, later(1), providers);
    expect(rescheduled).toMatchObject({ status: 'suppressed', reason: 'SUPERSEDED', attempts: 1 });
    expect(reminder).toMatchObject({ status: 'suppressed', reason: 'INTERVIEW_STARTED', attempts: 1 });
    expect(fail).toHaveBeenCalledTimes(2);
    expect(receipts.size).toBe(0);
  });

  it('records only fixed reasons for permanent, invalid-address, or unexpected adapter failures', async () => {
    const rows = [job('permanent', 'invite'), job('invalid', 'invite', { recipient: 'someone@real.test' }), job('unknown', 'invite')];
    const { pool, receipts } = fakePool(rows);
    const providers = createFakeProviders({ fail: (current) => {
      if (current.id === 'unknown') throw new Error('Sensitive provider detail');
      return 'permanent';
    } });
    await runRecruitmentTick(pool, now, providers);
    expect(rows.map(({ status, attempts, reason }) => [status, attempts, reason])).toEqual([
      ['failed', 1, 'PROVIDER_PERMANENT'], ['failed', 1, 'INVALID_SAMPLE_ADDRESS'], ['failed', 1, 'PROVIDER_ERROR'],
    ]);
    expect(receipts.size).toBe(0);
  });
});
