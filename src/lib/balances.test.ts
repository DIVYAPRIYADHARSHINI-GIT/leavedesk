import { describe, expect, it } from 'vitest';
import type { LeavePolicy, LeaveRequest } from '../types';
import { computeBalance, daysInYear, type BalanceSources } from './balances';
import { findClashes, peakAbsence } from './clashes';
import { escapeCsvCell, toCsv } from './csv';
import { buildLeaveSummary } from './reports';

const policies: LeavePolicy[] = [
  { type: 'casual', name: 'Casual', description: '', yearlyQuota: 12, carryForward: false, carryForwardCap: 3 },
  { type: 'sick', name: 'Sick', description: '', yearlyQuota: 10, carryForward: false, carryForwardCap: 5 },
  { type: 'earned', name: 'Earned', description: '', yearlyQuota: 18, carryForward: true, carryForwardCap: 15 },
];

let n = 0;
function leave(partial: Partial<LeaveRequest>): LeaveRequest {
  n += 1;
  return {
    id: `LV-${n}`,
    employeeId: 'emp-001',
    type: 'earned',
    from: '2026-03-02',
    to: '2026-03-02',
    halfDay: null,
    workingDates: ['2026-03-02'],
    days: 1,
    reason: 'Trip',
    attachment: null,
    status: 'approved',
    appliedAt: '2026-02-20T10:00:00.000Z',
    approverId: 'emp-002',
    decidedBy: 'emp-002',
    decidedAt: '2026-02-21T10:00:00.000Z',
    decisionComment: null,
    timeline: [],
    ...partial,
  };
}

describe('balances', () => {
  it('derives entitled/used/pending/available', () => {
    const src: BalanceSources = {
      policies,
      carryForward: [{ employeeId: 'emp-001', year: 2026, type: 'earned', days: 6 }],
      adjustments: [{ id: 'a', employeeId: 'emp-001', year: 2026, type: 'earned', delta: 2, note: 'Comp-off', byId: 'hr', at: '2026-05-01T00:00:00Z' }],
      leaves: [
        leave({ days: 4, workingDates: ['2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05'] }),
        leave({ status: 'pending', days: 2, workingDates: ['2026-12-21', '2026-12-22'] }),
        leave({ status: 'rejected', days: 3 }),
        leave({ status: 'cancelled', days: 3 }),
      ],
    };
    const b = computeBalance('earned', 2026, src);
    expect(b).toMatchObject({ quota: 18, carriedForward: 6, adjustment: 2, entitled: 26, used: 4, pending: 2, available: 20 });
  });

  it('projects carry forward for the next year, capped by policy', () => {
    const src: BalanceSources = { policies, carryForward: [{ employeeId: 'emp-001', year: 2026, type: 'earned', days: 6 }], adjustments: [], leaves: [] };
    // 2026: 18 + 6 = 24 unused -> capped at 15 for 2027
    expect(computeBalance('earned', 2027, src).carriedForward).toBe(15);
    // Casual does not carry forward.
    expect(computeBalance('casual', 2027, src).carriedForward).toBe(0);
  });

  it('counts days per year for a request', () => {
    expect(daysInYear(leave({ days: 0.5, workingDates: ['2026-03-02'] }), 2026)).toBe(0.5);
    expect(daysInYear(leave({ days: 2, workingDates: ['2026-12-31', '2027-01-01'] }), 2027)).toBe(1);
  });
});

describe('clashes', () => {
  it('finds teammates off on shared working dates and the peak day', () => {
    const target = leave({ id: 'T', employeeId: 'me', status: 'pending', workingDates: ['2026-12-07', '2026-12-08', '2026-12-09'] });
    const others = [
      leave({ employeeId: 'a', workingDates: ['2026-12-08', '2026-12-09', '2026-12-10'] }),
      leave({ employeeId: 'b', status: 'pending', workingDates: ['2026-12-09'] }),
      leave({ employeeId: 'c', status: 'rejected', workingDates: ['2026-12-08'] }),
      leave({ employeeId: 'me', workingDates: ['2026-12-07'] }),
    ];
    expect(findClashes(target, others).map((c) => c.employeeId)).toEqual(['a']);
    const withPending = findClashes(target, others, { includePending: true });
    expect(withPending.map((c) => c.employeeId)).toEqual(['a', 'b']);
    expect(withPending[0].dates).toEqual(['2026-12-08', '2026-12-09']);
    expect(peakAbsence(withPending)).toEqual({ date: '2026-12-09', count: 2 });
  });
});

describe('csv', () => {
  it('quotes and neutralises formulas', () => {
    expect(escapeCsvCell('plain')).toBe('plain');
    expect(escapeCsvCell('a, b')).toBe('"a, b"');
    expect(escapeCsvCell('say "hi"')).toBe('"say ""hi"""');
    expect(escapeCsvCell('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(escapeCsvCell('line\nbreak')).toBe('"line\nbreak"');
    expect(escapeCsvCell(2.5)).toBe('2.5');
    expect(escapeCsvCell(null)).toBe('');
    expect(toCsv(['a', 'b'], [[1, 'x']])).toBe('a,b\r\n1,x');
  });
});

describe('reports', () => {
  it('splits days across months and counts only approved leave as taken', () => {
    const report = buildLeaveSummary({
      year: 2026,
      employees: [
        { id: 'emp-001', code: 'BL-1', name: 'Priya', email: '', phone: '', designation: '', teamId: 't1', managerId: null, role: 'employee', joinedOn: '2020-01-01', location: '' },
      ],
      teams: [{ id: 't1', name: 'Eng', managerId: null }],
      generatedAt: '2026-12-01T00:00:00Z',
      leaves: [
        leave({ type: 'casual', days: 2, workingDates: ['2026-03-31', '2026-04-01'] }),
        leave({ type: 'sick', days: 0.5, workingDates: ['2026-04-06'], halfDay: 'first' }),
        leave({ type: 'earned', status: 'pending', days: 3, workingDates: ['2026-04-07', '2026-04-08', '2026-04-09'] }),
        leave({ type: 'earned', status: 'rejected', days: 1, workingDates: ['2026-05-04'] }),
      ],
    });
    expect(report.months[2].days.casual).toBe(1);
    expect(report.months[3].days.casual).toBe(1);
    expect(report.months[3].days.sick).toBe(0.5);
    expect(report.months[3].totalDays).toBe(1.5);
    expect(report.kpis.approvedDays).toBe(2.5);
    expect(report.kpis.requests).toBe(4);
    expect(report.kpis.pending).toBe(1);
    expect(report.kpis.approvalRate).toBeCloseTo(2 / 3);
    expect(report.byType.find((t) => t.type === 'casual')?.days).toBe(2);
  });
});
