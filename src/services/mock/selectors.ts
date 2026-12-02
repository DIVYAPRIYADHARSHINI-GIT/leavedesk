// Read-only queries over the mock database. These are what a real backend's service layer would
// compute; keeping them pure makes them easy to unit test.

import type { Employee, ISODate, LeaveBalance, LeaveRequest, Team } from '../../types';
import { computeBalances, type BalanceSources } from '../../lib/balances';
import { findClashes, peakAbsence } from '../../lib/clashes';
import { rangesOverlap, yearOf } from '../../lib/dates';
import type { ApprovalItem, CalendarEntry, ClashInfo, PersonOnLeave } from '../api';
import type { MockDb } from './seed';

export function findEmployee(db: MockDb, id: string): Employee | undefined {
  return db.employees.find((employee) => employee.id === id);
}

export function findTeam(db: MockDb, id: string): Team | undefined {
  return db.teams.find((team) => team.id === id);
}

export function balanceSources(db: MockDb, employeeId: string): BalanceSources {
  return {
    policies: db.policies,
    leaves: db.leaves.filter((leave) => leave.employeeId === employeeId),
    carryForward: db.carryForward.filter((record) => record.employeeId === employeeId),
    adjustments: db.adjustments.filter((adjustment) => adjustment.employeeId === employeeId),
  };
}

export function balancesOf(db: MockDb, employeeId: string, year: number): LeaveBalance[] {
  return computeBalances(year, balanceSources(db, employeeId));
}

/** Whether `viewer` may read the reason of `leave` (it can be medical). */
export function canSeeReason(db: MockDb, viewer: Employee, leave: LeaveRequest): boolean {
  if (viewer.role === 'hr' || viewer.id === leave.employeeId || leave.approverId === viewer.id) return true;
  return findEmployee(db, leave.employeeId)?.managerId === viewer.id;
}

export function toCalendarEntry(db: MockDb, viewer: Employee, leave: LeaveRequest): CalendarEntry {
  return {
    id: leave.id,
    employeeId: leave.employeeId,
    type: leave.type,
    status: leave.status === 'approved' ? 'approved' : 'pending',
    from: leave.from,
    to: leave.to,
    halfDay: leave.halfDay,
    workingDates: [...leave.workingDates],
    days: leave.days,
    reason: canSeeReason(db, viewer, leave) ? leave.reason : null,
  };
}

/** Approved and pending leave overlapping [from, to] for the given people. */
export function activeLeavesBetween(
  db: MockDb,
  from: ISODate,
  to: ISODate,
  employeeIds?: ReadonlySet<string>,
): LeaveRequest[] {
  return db.leaves.filter(
    (leave) =>
      (leave.status === 'approved' || leave.status === 'pending') &&
      (!employeeIds || employeeIds.has(leave.employeeId)) &&
      rangesOverlap(leave.from, leave.to, from, to),
  );
}

/** People with approved or pending leave on a working date, approved first. */
export function peopleOnLeave(
  db: MockDb,
  viewer: Employee,
  date: ISODate,
  employeeIds?: ReadonlySet<string>,
): PersonOnLeave[] {
  const result: PersonOnLeave[] = [];
  for (const leave of activeLeavesBetween(db, date, date, employeeIds)) {
    if (!leave.workingDates.includes(date)) continue;
    const employee = findEmployee(db, leave.employeeId);
    if (employee) result.push({ employee: structuredClone(employee), entry: toCalendarEntry(db, viewer, leave) });
  }
  return result.sort(
    (a, b) =>
      Number(a.entry.status === 'pending') - Number(b.entry.status === 'pending') ||
      a.employee.name.localeCompare(b.employee.name),
  );
}

export function buildApprovalItem(db: MockDb, leave: LeaveRequest): ApprovalItem {
  const employee = findEmployee(db, leave.employeeId) as Employee;
  const team = findTeam(db, employee.teamId) ?? null;
  const year = yearOf(leave.from);
  const balance = balancesOf(db, leave.employeeId, year).find((b) => b.type === leave.type) as LeaveBalance;
  const counted = leave.status === 'pending' ? leave.days : 0;

  const teammateIds = new Set(
    db.employees.filter((e) => e.teamId === employee.teamId && e.id !== employee.id).map((e) => e.id),
  );
  const candidates = activeLeavesBetween(db, leave.from, leave.to, teammateIds);
  const clashes: ClashInfo[] = findClashes(leave, candidates, { includePending: true }).map((clash) => ({
    employeeId: clash.employeeId,
    employeeName: findEmployee(db, clash.employeeId)?.name ?? 'Unknown',
    leaveId: clash.leaveId,
    type: clash.type,
    status: clash.status === 'approved' ? 'approved' : 'pending',
    dates: clash.dates,
  }));

  return {
    request: structuredClone(leave),
    employee: structuredClone(employee),
    team: team ? structuredClone(team) : null,
    balance,
    balanceBefore: balance.available + counted,
    balanceAfter: balance.available + counted - leave.days,
    clashes,
    peak: peakAbsence(clashes),
    teamSize: teammateIds.size + 1,
  };
}

export function directReportIds(db: MockDb, managerId: string): Set<string> {
  return new Set(db.employees.filter((employee) => employee.managerId === managerId).map((employee) => employee.id));
}
