import { describe, expect, it } from 'vitest';
import type { Holiday, LeaveBalance, LeaveRequest } from '../types';
import { evaluateLeaveRequest, errorsByField, findOverlaps, type LeaveDraft, type RuleContext } from './leaveRules';

const holidays: Holiday[] = [
  { id: 'h1', date: '2026-12-25', name: 'Christmas Day', kind: 'public' },
  { id: 'h2', date: '2026-12-24', name: 'Christmas Eve', kind: 'optional' },
];

function balance(type: LeaveBalance['type'], available: number): LeaveBalance {
  return { type, year: 2026, quota: 12, carriedForward: 0, adjustment: 0, entitled: 12, used: 12 - available, pending: 0, available };
}

function leave(partial: Partial<LeaveRequest>): LeaveRequest {
  return {
    id: 'LV-1',
    employeeId: 'emp-001',
    type: 'casual',
    from: '2026-12-09',
    to: '2026-12-09',
    halfDay: null,
    workingDates: ['2026-12-09'],
    days: 1,
    reason: 'Errand',
    attachment: null,
    status: 'pending',
    appliedAt: '2026-12-01T10:00:00.000Z',
    approverId: 'emp-002',
    decidedBy: null,
    decidedAt: null,
    decisionComment: null,
    timeline: [],
    ...partial,
  };
}

const base: RuleContext = {
  today: '2026-12-01',
  holidays,
  existing: [],
  balancesByYear: { 2026: [balance('casual', 9.5), balance('sick', 8), balance('earned', 2)] },
};

function draft(partial: Partial<LeaveDraft>): LeaveDraft {
  return { type: 'casual', from: '2026-12-21', to: '2026-12-21', halfDay: null, reason: 'Family function', attachment: null, ...partial };
}

const codes = (d: LeaveDraft, ctx: RuleContext = base) => evaluateLeaveRequest(d, ctx).errors.map((e) => e.code);

describe('evaluateLeaveRequest', () => {
  it('accepts a valid request and computes the live summary', () => {
    const result = evaluateLeaveRequest(draft({ from: '2026-12-21', to: '2026-12-28' }), base);
    expect(result.errors).toEqual([]);
    expect(result.preview.calendarDays).toBe(8);
    expect(result.preview.weekendDays).toBe(2);
    expect(result.preview.holidays.map((h) => h.name)).toEqual(['Christmas Day']);
    expect(result.preview.optionalHolidays.map((h) => h.name)).toEqual(['Christmas Eve']);
    expect(result.preview.days).toBe(5);
    expect(result.preview.balanceBefore).toBe(9.5);
    expect(result.preview.balanceAfter).toBe(4.5);
  });

  it('charges 0.5 for a half day', () => {
    const result = evaluateLeaveRequest(draft({ halfDay: 'second' }), base);
    expect(result.errors).toEqual([]);
    expect(result.preview.days).toBe(0.5);
    expect(result.preview.balanceAfter).toBe(9);
  });

  it('rejects a half day over several dates', () => {
    expect(codes(draft({ to: '2026-12-22', halfDay: 'first' }))).toContain('half_day_multi');
  });

  it('rejects past dates', () => {
    expect(codes(draft({ from: '2026-11-30', to: '2026-11-30' }))).toContain('past_date');
    expect(codes(draft({ from: '2026-12-01', to: '2026-12-01' }))).not.toContain('past_date');
  });

  it('rejects a reversed range, invalid dates and missing fields', () => {
    expect(codes(draft({ from: '2026-12-22', to: '2026-12-21' }))).toContain('range_reversed');
    expect(codes(draft({ from: '2026-02-30' }))).toContain('invalid_date');
    expect(codes(draft({ type: '', from: '', to: '', reason: '' }))).toEqual(
      expect.arrayContaining(['type_required', 'from_required', 'to_required', 'reason_short']),
    );
  });

  it('rejects ranges crossing a year boundary and ranges beyond the window', () => {
    expect(codes(draft({ from: '2026-12-30', to: '2027-01-04' }))).toContain('cross_year');
    expect(codes(draft({ from: '2028-01-03', to: '2028-01-03' }))).toContain('too_far');
  });

  it('rejects weekend/holiday-only requests', () => {
    expect(codes(draft({ from: '2026-12-25', to: '2026-12-27' }))).toContain('no_working_days');
  });

  it('rejects requests larger than the balance', () => {
    const result = evaluateLeaveRequest(draft({ type: 'earned', from: '2026-12-21', to: '2026-12-23' }), base);
    expect(result.errors.map((e) => e.code)).toContain('insufficient_balance');
    expect(errorsByField(result.errors).type).toMatch(/needs 3 days but only 2 days are available/);
    expect(result.preview.balanceAfter).toBe(-1);
  });

  it('rejects overlapping requests but allows the other half of the same day', () => {
    const existing = [leave({})];
    const ctx = { ...base, existing };
    expect(codes(draft({ from: '2026-12-08', to: '2026-12-10' }), ctx)).toContain('overlap');
    // Cancelled and rejected requests never block.
    expect(codes(draft({ from: '2026-12-09', to: '2026-12-09' }), { ...base, existing: [leave({ status: 'cancelled' })] })).not.toContain('overlap');
    // First half already taken; second half is free.
    const half = [leave({ halfDay: 'first', days: 0.5 })];
    expect(codes(draft({ from: '2026-12-09', to: '2026-12-09', halfDay: 'second' }), { ...base, existing: half })).not.toContain('overlap');
    expect(codes(draft({ from: '2026-12-09', to: '2026-12-09', halfDay: 'first' }), { ...base, existing: half })).toContain('overlap');
  });

  it('only counts overlap on shared working dates', () => {
    // Existing leave Fri 4 Dec; new request Sat 5 .. Mon 7 Dec shares no working date.
    const existing = [leave({ from: '2026-12-04', to: '2026-12-04', workingDates: ['2026-12-04'] })];
    expect(findOverlaps({ from: '2026-12-05', to: '2026-12-07', halfDay: null, workingDates: ['2026-12-07'] }, existing)).toEqual([]);
  });

  it('validates the reason and attachment', () => {
    expect(codes(draft({ reason: 'ok' }))).toContain('reason_short');
    expect(codes(draft({ reason: 'x'.repeat(501) }))).toContain('reason_long');
    expect(codes(draft({ attachment: { name: 'virus.exe', size: 10, mimeType: 'application/x-msdownload' } }))).toContain('attachment_type');
    expect(codes(draft({ attachment: { name: 'scan.pdf', size: 6 * 1024 * 1024, mimeType: 'application/pdf' } }))).toContain('attachment_size');
    expect(codes(draft({ attachment: { name: 'scan.PDF', size: 1000, mimeType: 'application/pdf' } }))).toEqual([]);
  });

  it('warns (without blocking) about certificates and short notice', () => {
    const sick = evaluateLeaveRequest(draft({ type: 'sick', from: '2026-12-21', to: '2026-12-23' }), base);
    expect(sick.errors).toEqual([]);
    expect(sick.warnings.map((w) => w.code)).toContain('certificate_recommended');
    const earned = evaluateLeaveRequest(draft({ type: 'earned', from: '2026-12-03', to: '2026-12-03' }), base);
    expect(earned.warnings.map((w) => w.code)).toContain('short_notice');
  });
});
