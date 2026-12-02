// Leave balance arithmetic. A balance is derived, never stored:
//   entitled  = yearly quota + carried forward + HR adjustments
//   available = entitled - approved days - pending days
// so cancelling, rejecting or editing anything corrects every balance automatically.

import type { BalanceAdjustment, LeaveBalance, LeavePolicy, LeaveRequest, LeaveStatus, LeaveTypeId } from '../types';
import { LEAVE_TYPES } from '../types';
import { yearOf } from './dates';

/** An opening balance carried into `year` from the year before, as recorded at year end. */
export interface CarryForwardRecord {
  employeeId: string;
  year: number;
  type: LeaveTypeId;
  days: number;
}

export interface BalanceSources {
  policies: readonly LeavePolicy[];
  /** Every request of this employee, any year and status. */
  leaves: readonly LeaveRequest[];
  /** Stored carry-forward records of this employee. */
  carryForward: readonly CarryForwardRecord[];
  /** HR adjustments of this employee. */
  adjustments: readonly BalanceAdjustment[];
}

/** Days of a request that count against `year`. Requests are kept inside one year by the rules. */
export function daysInYear(request: Pick<LeaveRequest, 'workingDates' | 'days'>, year: number): number {
  const total = request.workingDates.length;
  if (total === 0) return 0;
  const inYear = request.workingDates.filter((date) => yearOf(date) === year).length;
  if (inYear === total) return request.days;
  return inYear;
}

function sumDays(leaves: readonly LeaveRequest[], type: LeaveTypeId, year: number, status: LeaveStatus): number {
  let total = 0;
  for (const leave of leaves) {
    if (leave.type === type && leave.status === status) total += daysInYear(leave, year);
  }
  return total;
}

/** How far back a projected carry forward may recurse (current year -> next year -> the one after). */
const MAX_PROJECTION_DEPTH = 3;

function knownFirstYear(src: BalanceSources): number | null {
  let first: number | null = null;
  for (const record of src.carryForward) first = first === null ? record.year : Math.min(first, record.year);
  for (const leave of src.leaves) {
    for (const date of leave.workingDates) {
      const year = yearOf(date);
      first = first === null ? year : Math.min(first, year);
    }
  }
  return first;
}

/**
 * Days carried into `year`. A stored record (the year-end figure) wins; otherwise, when the policy
 * allows carry forward, it is projected from the previous year's unused balance, capped by policy.
 */
export function carriedInto(type: LeaveTypeId, year: number, src: BalanceSources, depth = 0): number {
  const stored = src.carryForward.find((record) => record.year === year && record.type === type);
  if (stored) return stored.days;
  const policy = src.policies.find((p) => p.type === type);
  if (!policy?.carryForward || depth >= MAX_PROJECTION_DEPTH) return 0;
  const first = knownFirstYear(src);
  if (first === null || year - 1 < first) return 0;
  const previous = computeBalance(type, year - 1, src, depth + 1);
  return Math.min(policy.carryForwardCap, Math.max(0, previous.available));
}

/** True when the carry forward for `year` is an estimate rather than a recorded year-end figure. */
export function isCarryProjected(type: LeaveTypeId, year: number, src: BalanceSources): boolean {
  return !src.carryForward.some((record) => record.year === year && record.type === type);
}

export function computeBalance(type: LeaveTypeId, year: number, src: BalanceSources, depth = 0): LeaveBalance {
  const quota = src.policies.find((p) => p.type === type)?.yearlyQuota ?? 0;
  const carriedForward = carriedInto(type, year, src, depth);
  const adjustment = src.adjustments
    .filter((a) => a.type === type && a.year === year)
    .reduce((total, a) => total + a.delta, 0);
  const entitled = quota + carriedForward + adjustment;
  const used = sumDays(src.leaves, type, year, 'approved');
  const pending = sumDays(src.leaves, type, year, 'pending');
  return {
    type,
    year,
    quota,
    carriedForward,
    adjustment,
    entitled,
    used,
    pending,
    available: entitled - used - pending,
  };
}

export function computeBalances(year: number, src: BalanceSources): LeaveBalance[] {
  return LEAVE_TYPES.map((type) => computeBalance(type, year, src));
}

export function balanceFor(balances: readonly LeaveBalance[], type: LeaveTypeId): LeaveBalance | undefined {
  return balances.find((b) => b.type === type);
}

/** Share of the entitlement still available, 0..1, for progress rings. */
export function availableShare(balance: LeaveBalance): number {
  if (balance.entitled <= 0) return 0;
  return Math.min(1, Math.max(0, balance.available / balance.entitled));
}
