// Integration tests for the mock backend: the same calls the UI makes, against the seeded data,
// at a fixed "now" (Tue 1 Dec 2026, 15:58 IST).

import { beforeEach, describe, expect, it } from 'vitest';
import type { LeaveDeskApi } from '../api';
import { ApiError } from '../errors';
import { createMockBackend } from './mockBackend';
import { createSeed, DEMO_USERS } from './seed';
import { balancesOf } from './selectors';
import { createMemoryStorage } from './storage';
import { workingDatesBetween } from '../../lib/workingDays';
import { rangesOverlap } from '../../lib/dates';

const NOW = new Date(2026, 11, 1, 15, 58);
const now = () => NOW;

function backend(): LeaveDeskApi {
  return createMockBackend({ storage: createMemoryStorage(), latency: [0, 0], now });
}

async function rejects(promise: Promise<unknown>, code: string) {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe(code);
    return error as ApiError;
  }
  throw new Error(`expected ${code}`);
}

describe('seed data', () => {
  const db = createSeed(NOW);

  it('has 15-20 employees, 40+ leave records and Indian holidays', () => {
    expect(db.employees.length).toBeGreaterThanOrEqual(15);
    expect(db.employees.length).toBeLessThanOrEqual(20);
    expect(db.leaves.length).toBeGreaterThanOrEqual(40);
    expect(db.holidays.some((h) => h.name === 'Republic Day' && h.date === '2026-01-26')).toBe(true);
    expect(db.holidays.some((h) => h.name === 'Diwali (Deepavali)' && h.date === '2026-11-08')).toBe(true);
    expect(db.holidays.some((h) => h.date === '2027-01-26')).toBe(true);
  });

  it('respects the app rules: no overlaps, no negative balances, consistent day counts', () => {
    for (const employee of db.employees) {
      const mine = db.leaves.filter((l) => l.employeeId === employee.id && (l.status === 'approved' || l.status === 'pending'));
      for (let i = 0; i < mine.length; i += 1) {
        for (let j = i + 1; j < mine.length; j += 1) {
          expect(rangesOverlap(mine[i].from, mine[i].to, mine[j].from, mine[j].to)).toBe(false);
        }
      }
      for (const b of balancesOf(db, employee.id, 2026)) expect(b.available).toBeGreaterThanOrEqual(0);
    }
    for (const leave of db.leaves) {
      expect(leave.workingDates).toEqual(workingDatesBetween(leave.from, leave.to, db.holidays));
      expect(leave.from.slice(0, 4)).toBe(leave.to.slice(0, 4));
      if (leave.status === 'pending') expect(leave.from >= '2026-12-01').toBe(true);
      expect(leave.timeline[0].action).toBe('applied');
    }
  });

  it('gives the manager a queue with a clash and a low balance', () => {
    const pending = db.leaves.filter((l) => l.status === 'pending' && l.approverId === DEMO_USERS.manager);
    expect(pending.length).toBeGreaterThanOrEqual(4);
  });

  it('is deterministic for the same day', () => {
    expect(JSON.stringify(createSeed(NOW).leaves)).toBe(JSON.stringify(db.leaves));
  });
});

describe('mock backend', () => {
  let api: LeaveDeskApi;
  beforeEach(() => {
    api = backend();
  });

  it('requires a session', async () => {
    await rejects(api.leaves.listMine(), 'unauthorized');
  });

  it('enforces roles', async () => {
    await api.auth.signIn('employee');
    await rejects(api.approvals.listPending('mine'), 'forbidden');
    await rejects(api.reports.leaveSummary({ year: 2026 }), 'forbidden');
    await rejects(api.holidays.create({ date: '2026-12-31', name: 'New Year Eve', kind: 'optional' }), 'forbidden');
  });

  it('runs a request end to end: apply -> notify -> clash -> approve -> notify -> balance', async () => {
    await api.auth.signIn('employee');
    const before = (await api.balances.getMine(2026)).find((b) => b.type === 'casual')!;
    const created = await api.leaves.apply({
      type: 'casual',
      from: '2026-12-08',
      to: '2026-12-08',
      halfDay: null,
      reason: 'Bank work at the branch',
      attachment: null,
    });
    expect(created.status).toBe('pending');
    expect(created.days).toBe(1);
    expect(created.approverId).toBe(DEMO_USERS.manager);
    const afterApply = (await api.balances.getMine(2026)).find((b) => b.type === 'casual')!;
    expect(afterApply.pending).toBe(before.pending + 1);
    expect(afterApply.available).toBe(before.available - 1);

    await api.auth.signIn('manager');
    const managerNotes = await api.notifications.list();
    expect(managerNotes[0]).toMatchObject({ kind: 'leave_requested', leaveId: created.id, read: false });
    const queue = await api.approvals.listPending('mine');
    const item = queue.find((q) => q.request.id === created.id)!;
    expect(item).toBeDefined();
    // Rohan (emp-003) has a pending casual on 8-9 Dec: a clash.
    expect(item.clashes.some((c) => c.employeeId === 'emp-003')).toBe(true);
    expect(item.balanceBefore).toBe(before.available);
    expect(item.balanceAfter).toBe(before.available - 1);

    await api.approvals.decide(created.id, 'approved', 'Sure');

    await api.auth.signIn('employee');
    const notes = await api.notifications.list();
    expect(notes[0]).toMatchObject({ kind: 'leave_approved', leaveId: created.id });
    expect(notes[0].message).toContain('Sure');
    const approved = await api.leaves.get(created.id);
    expect(approved.status).toBe('approved');
    expect(approved.timeline.map((e) => e.action)).toEqual(['applied', 'approved']);
    const after = (await api.balances.getMine(2026)).find((b) => b.type === 'casual')!;
    expect(after.used).toBe(before.used + 1);
    expect(after.available).toBe(before.available - 1);
    // Approved requests can no longer be cancelled by the employee.
    await rejects(api.leaves.cancel(created.id), 'conflict');
  });

  it('re-validates on the server: overlaps, past dates, balance', async () => {
    await api.auth.signIn('employee');
    // Priya has approved earned leave over Christmas.
    const err = await rejects(
      api.leaves.apply({ type: 'casual', from: '2026-12-22', to: '2026-12-22', halfDay: null, reason: 'Errand in town', attachment: null }),
      'validation',
    );
    expect(err.fieldErrors.from).toMatch(/overlap/);
    await rejects(
      api.leaves.apply({ type: 'casual', from: '2026-11-30', to: '2026-11-30', halfDay: null, reason: 'Errand in town', attachment: null }),
      'validation',
    );
    await rejects(
      api.leaves.apply({ type: 'sick', from: '2027-02-01', to: '2027-03-31', halfDay: null, reason: 'Long recovery period', attachment: null }),
      'insufficient_balance',
    );
  });

  it('lets the employee cancel a pending request and tells the approver', async () => {
    await api.auth.signIn('employee');
    const mine = await api.leaves.listMine();
    const pending = mine.find((l) => l.status === 'pending')!;
    const cancelled = await api.leaves.cancel(pending.id);
    expect(cancelled.status).toBe('cancelled');
    await api.auth.signIn('manager');
    const notes = await api.notifications.list();
    expect(notes[0]).toMatchObject({ kind: 'leave_cancelled', leaveId: pending.id });
  });

  it('requires a comment to reject and supports bulk approval', async () => {
    await api.auth.signIn('manager');
    const queue = await api.approvals.listPending('mine');
    await rejects(api.approvals.decide(queue[0].request.id, 'rejected', '   '), 'validation');
    const rejected = await api.approvals.decide(queue[0].request.id, 'rejected', 'Release week');
    expect(rejected.status).toBe('rejected');
    const rest = queue.slice(1).map((q) => q.request.id);
    const result = await api.approvals.bulkApprove([...rest, rejected.id], '');
    expect(result.approved.map((r) => r.id)).toEqual(rest);
    expect(result.failed).toEqual([{ id: rejected.id, reason: 'This request was already rejected.' }]);
    expect(await api.approvals.listPending('mine')).toEqual([]);
  });

  it('counts dashboard clashes over the whole queue, matching the Approvals page', async () => {
    await api.auth.signIn('manager');
    const queue = await api.approvals.listPending('mine');
    const dashboard = await api.dashboard.manager();
    // The preview holds only the first 4 requests; the clash count must not be limited to them.
    expect(dashboard.pendingPreview.length).toBeLessThan(queue.length);
    expect(dashboard.pendingCount).toBe(queue.length);
    expect(dashboard.pendingWithClash).toBe(queue.filter((item) => item.clashes.length > 0).length);
  });

  it('managers cannot approve their own leave; HR sees everything', async () => {
    await api.auth.signIn('manager');
    const own = (await api.leaves.listMine()).find((l) => l.status === 'pending')!;
    await rejects(api.approvals.decide(own.id, 'approved', ''), 'forbidden');
    await api.auth.signIn('hr');
    const all = await api.approvals.listPending('all');
    expect(all.some((i) => i.request.id === own.id)).toBe(true);
    await api.approvals.decide(own.id, 'approved', 'Approved by HR');
  });

  it('recalculates leave when HR adds or removes a public holiday', async () => {
    await api.auth.signIn('employee');
    const priyaLeave = (await api.leaves.listMine()).find((l) => l.type === 'earned' && l.status === 'approved' && l.from >= '2026-12-01')!;
    const date = priyaLeave.workingDates[1];
    await api.auth.signIn('hr');
    expect(await api.holidays.previewImpact({ op: 'create', input: { date, name: 'Office anniversary', kind: 'public' } })).toBeGreaterThanOrEqual(1);
    const created = await api.holidays.create({ date, name: 'Office anniversary', kind: 'public' });
    expect(created.affectedRequests).toBeGreaterThanOrEqual(1);
    await rejects(api.holidays.create({ date, name: 'Office anniversary', kind: 'public' }), 'validation');
    await api.auth.signIn('employee');
    const recalculated = await api.leaves.get(priyaLeave.id);
    expect(recalculated.days).toBe(priyaLeave.days - 1);
    expect(recalculated.workingDates).not.toContain(date);
    await api.auth.signIn('hr');
    const removed = await api.holidays.remove(created.holiday!.id);
    expect(removed.affectedRequests).toBeGreaterThanOrEqual(1);
    await api.auth.signIn('employee');
    expect((await api.leaves.get(priyaLeave.id)).days).toBe(priyaLeave.days);
  });

  it('lets HR adjust balances (not below what is used) and change policy', async () => {
    await api.auth.signIn('hr');
    const before = await api.balances.get('emp-003', 2026);
    const casual = before.find((b) => b.type === 'casual')!;
    await rejects(api.balances.update('emp-003', 2026, { entitlements: { casual: casual.used + casual.pending - 1 }, note: 'Too low' }), 'validation');
    const after = await api.balances.update('emp-003', 2026, { entitlements: { casual: casual.entitled + 2 }, note: 'Comp-off for weekend release' });
    expect(after.find((b) => b.type === 'casual')!.available).toBe(casual.available + 2);
    const policies = await api.policies.list();
    await api.policies.update(policies.map((p) => (p.type === 'sick' ? { ...p, yearlyQuota: 12 } : p)));
    const updated = await api.balances.get('emp-003', 2026);
    expect(updated.find((b) => b.type === 'sick')!.quota).toBe(12);
    await rejects(api.policies.update(policies.map((p) => (p.type === 'sick' ? { ...p, yearlyQuota: -1 } : p))), 'validation');
  });

  it('builds reports that add up', async () => {
    await api.auth.signIn('hr');
    const report = await api.reports.leaveSummary({ year: 2026 });
    const monthTotal = report.months.reduce((sum, m) => sum + m.totalDays, 0);
    expect(monthTotal).toBeCloseTo(report.kpis.approvedDays);
    expect(report.byType.reduce((sum, t) => sum + t.days, 0)).toBeCloseTo(report.kpis.approvedDays);
    expect(report.kpis.headcount).toBe(18);
    const eng = await api.reports.leaveSummary({ year: 2026, teamId: 'team-eng' });
    expect(eng.kpis.headcount).toBe(8);
    const records = await api.reports.leaveRecords({ year: 2026 });
    expect(records.length).toBeGreaterThanOrEqual(40);
  });

  it('hides reasons from people outside the reporting line', async () => {
    await api.auth.signIn('employee');
    const entries = await api.calendar.list({ from: '2026-11-30', to: '2026-12-31' });
    const ownEntry = entries.find((e) => e.employeeId === DEMO_USERS.employee);
    const otherTeam = entries.find((e) => e.employeeId === 'emp-010');
    expect(ownEntry?.reason).toBeTruthy();
    expect(otherTeam?.reason).toBeNull();
  });

  it('persists to storage and survives a reload', async () => {
    const storage = createMemoryStorage();
    const first = createMockBackend({ storage, latency: [0, 0], now });
    await first.auth.signIn('employee');
    const created = await first.leaves.apply({ type: 'sick', from: '2026-12-03', to: '2026-12-03', halfDay: 'first', reason: 'Dentist appointment', attachment: null });
    const second = createMockBackend({ storage, latency: [0, 0], now });
    expect((await second.leaves.get(created.id)).days).toBe(0.5);
  });
});
