// Team clash detection: which teammates are already off on the dates a request asks for.

import type { ISODate, LeaveRequest, LeaveStatus, LeaveTypeId } from '../types';

export interface Clash {
  employeeId: string;
  leaveId: string;
  type: LeaveTypeId;
  status: LeaveStatus;
  /** Working dates both requests share. */
  dates: ISODate[];
}

export interface ClashOptions {
  /** Count pending requests too (approved ones always count). */
  includePending?: boolean;
}

export function findClashes(
  target: Pick<LeaveRequest, 'id' | 'employeeId' | 'workingDates'>,
  candidates: readonly LeaveRequest[],
  options: ClashOptions = {},
): Clash[] {
  const wanted = new Set(target.workingDates);
  const clashes: Clash[] = [];
  for (const leave of candidates) {
    if (leave.id === target.id || leave.employeeId === target.employeeId) continue;
    const counts = leave.status === 'approved' || (options.includePending && leave.status === 'pending');
    if (!counts) continue;
    const dates = leave.workingDates.filter((date) => wanted.has(date));
    if (dates.length > 0) {
      clashes.push({ employeeId: leave.employeeId, leaveId: leave.id, type: leave.type, status: leave.status, dates });
    }
  }
  return clashes.sort((a, b) => a.dates[0].localeCompare(b.dates[0]));
}

/** The date with the most teammates off, counting each person once per date. */
export function peakAbsence(
  clashes: readonly { employeeId: string; dates: readonly ISODate[] }[],
): { date: ISODate; count: number } | null {
  const perDate = new Map<ISODate, Set<string>>();
  for (const clash of clashes) {
    for (const date of clash.dates) {
      const people = perDate.get(date) ?? new Set<string>();
      people.add(clash.employeeId);
      perDate.set(date, people);
    }
  }
  let best: { date: ISODate; count: number } | null = null;
  for (const [date, people] of perDate) {
    if (!best || people.size > best.count || (people.size === best.count && date < best.date)) {
      best = { date, count: people.size };
    }
  }
  return best;
}
