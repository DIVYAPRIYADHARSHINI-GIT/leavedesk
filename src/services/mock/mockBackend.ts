// The mock backend: a complete implementation of `LeaveDeskApi` over a JSON document kept in
// localStorage. It behaves like a small server: it checks permissions, re-validates every write with
// the same rules the UI uses, keeps an audit timeline, sends notifications and simulates latency.

import type {
  ApplyLeaveInput,
  AppNotification,
  BalanceAdjustment,
  BalanceUpdateInput,
  BulkDecisionResult,
  DecisionKind,
  DemoAccount,
  Employee,
  EmployeeBalances,
  Holiday,
  HolidayInput,
  ISODate,
  LeaveBalance,
  LeavePolicy,
  LeaveRequest,
  LeaveSummaryReport,
  NotificationKind,
  ReportQuery,
  Role,
  Session,
  TimelineEvent,
} from '../../types';
import { LEAVE_TYPES } from '../../types';
import { now as clockNow } from '../../lib/clock';
import { addDaysISO, isValidISODate, rangesOverlap, toISODate, weekRange, yearOf } from '../../lib/dates';
import { evaluateLeaveRequest, REASON_MAX } from '../../lib/leaveRules';
import { approverIdFor } from '../../lib/org';
import { buildLeaveSummary } from '../../lib/reports';
import { chargeableDays, nextWorkingDay, publicHolidaySet, workingDatesBetween } from '../../lib/workingDays';
import type {
  ApprovalItem,
  ApprovalScope,
  CalendarEntry,
  CalendarQuery,
  EmployeeDashboard,
  HolidayChange,
  HolidayChangeResult,
  HrDashboard,
  LeaveDeskApi,
  LeaveRecordRow,
  ManagerDashboard,
} from '../api';
import { ApiError } from '../errors';
import {
  activeLeavesBetween,
  balancesOf,
  buildApprovalItem,
  canSeeReason,
  directReportIds,
  findEmployee,
  findTeam,
  peopleOnLeave,
  toCalendarEntry,
} from './selectors';
import { adjustedText, autoCancelledText, cancelledText, decisionText, recalculatedText, requestedText, type NotificationText } from './notify';
import { createSeed, DEMO_USERS, type MockDb } from './seed';
import { createMemoryStorage, type MockStorage, type PersistedSession } from './storage';

export interface MockBackendOptions {
  storage?: MockStorage;
  /** Simulated network latency in ms, [min, max]. Use [0, 0] in tests. */
  latency?: readonly [number, number];
  now?: () => Date;
}

const COMMENT_MAX = 500;
const HOLIDAY_NAME_MAX = 80;

function clone<T>(value: T): T {
  return structuredClone(value);
}

export function createMockBackend(options: MockBackendOptions = {}): LeaveDeskApi {
  const storage = options.storage ?? createMemoryStorage();
  const latency = options.latency ?? [180, 420];
  const getNow = options.now ?? clockNow;

  let db: MockDb = storage.loadDb() ?? persistFresh();
  const listeners = new Set<() => void>();

  function persistFresh(): MockDb {
    const fresh = createSeed(getNow());
    storage.saveDb(fresh);
    return fresh;
  }

  function commit(): void {
    storage.saveDb(db);
  }

  storage.onExternalChange(() => {
    db = storage.loadDb() ?? persistFresh();
    for (const listener of listeners) listener();
  });

  async function delay(): Promise<void> {
    const [min, max] = latency;
    if (max <= 0) return;
    const ms = min + Math.random() * (max - min);
    await new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function respond<T>(work: () => T): Promise<T> {
    await delay();
    return clone(work());
  }

  const today = () => toISODate(getNow());
  const nowIso = () => getNow().toISOString();
  const currentYear = () => yearOf(today());
  const focusDay = () => nextWorkingDay(today(), publicHolidaySet(db.holidays));

  // ---- Sessions and permissions ----

  function session(): PersistedSession | null {
    const stored = storage.loadSession();
    if (!stored || !findEmployee(db, stored.userId)) return null;
    return stored;
  }

  function requireUser(): Employee {
    const current = session();
    const user = current ? findEmployee(db, current.userId) : undefined;
    if (!user) throw new ApiError('unauthorized', 'Your session has ended. Please sign in again.');
    return user;
  }

  /** The role the user is acting as (from the role switcher), which can't exceed their real access. */
  function actingRole(): Role {
    return session()?.role ?? 'employee';
  }

  function requireRole(...roles: Role[]): Employee {
    const user = requireUser();
    if (!roles.includes(actingRole())) {
      throw new ApiError('forbidden', "You don't have access to this. Switch to a role that does.");
    }
    return user;
  }

  function isHr(): boolean {
    return actingRole() === 'hr';
  }

  function canDecide(user: Employee, leave: LeaveRequest): boolean {
    if (leave.employeeId === user.id) return false;
    return leave.approverId === user.id || isHr();
  }

  // ---- Ids, notifications, timelines ----

  function nextLeaveId(): string {
    db.counters.leave += 1;
    return `LV-${db.counters.leave}`;
  }

  function nextEventId(): string {
    db.counters.event += 1;
    return `evt-${db.counters.event}`;
  }

  function addEvent(leave: LeaveRequest, actorId: string, action: TimelineEvent['action'], comment: string | null): void {
    leave.timeline.push({ id: nextEventId(), at: nowIso(), actorId, action, comment });
  }

  function notify(
    recipientId: string | null,
    kind: NotificationKind,
    text: NotificationText,
    leaveId: string | null,
    actorId: string | null,
  ): void {
    if (!recipientId) return;
    db.counters.notification += 1;
    const subjectId = leaveId ? (db.leaves.find((leave) => leave.id === leaveId)?.employeeId ?? null) : recipientId;
    db.notifications.push({
      id: `ntf-${db.counters.notification}`,
      recipientId,
      kind,
      title: text.title,
      message: text.message,
      leaveId,
      actorId,
      subjectId,
      createdAt: nowIso(),
      read: false,
    });
  }

  function nameOf(id: string | null): string {
    return (id && findEmployee(db, id)?.name) || 'Someone';
  }

  function findLeave(id: string): LeaveRequest {
    const leave = db.leaves.find((item) => item.id === id);
    if (!leave) throw new ApiError('not_found', `Leave request ${id} was not found.`);
    return leave;
  }

  function cleanComment(comment: string | undefined | null): string | null {
    const text = (comment ?? '').trim();
    if (text.length > COMMENT_MAX) {
      throw new ApiError('validation', `Keep the comment under ${COMMENT_MAX} characters.`, {
        fieldErrors: { comment: `Keep the comment under ${COMMENT_MAX} characters.` },
      });
    }
    return text || null;
  }

  // ---- Leave decisions (shared by single and bulk approval) ----

  function applyDecision(user: Employee, leave: LeaveRequest, decision: DecisionKind, comment: string | null): void {
    if (!canDecide(user, leave)) {
      throw new ApiError(
        'forbidden',
        leave.employeeId === user.id ? "You can't approve your own leave." : 'This request is waiting on someone else.',
      );
    }
    if (leave.status !== 'pending') {
      throw new ApiError('conflict', `This request was already ${leave.status}.`);
    }
    if (decision === 'rejected' && !comment) {
      throw new ApiError('validation', 'Add a short note so they know why.', {
        fieldErrors: { comment: 'Add a short note so they know why.' },
      });
    }
    if (decision === 'approved') {
      const balance = balancesOf(db, leave.employeeId, yearOf(leave.from)).find((b) => b.type === leave.type);
      // `available` already counts this request as pending, so it only goes negative if HR lowered the balance since.
      if (balance && balance.available < 0) {
        throw new ApiError(
          'insufficient_balance',
          `${nameOf(leave.employeeId)} no longer has enough balance for this. Ask HR to review it, or decline.`,
        );
      }
    }
    leave.status = decision;
    leave.decidedBy = user.id;
    leave.decidedAt = nowIso();
    leave.decisionComment = comment;
    addEvent(leave, user.id, decision, comment);
    notify(
      leave.employeeId,
      decision === 'approved' ? 'leave_approved' : 'leave_rejected',
      decisionText(decision, user.name, leave, comment),
      leave.id,
      user.id,
    );
  }

  // ---- Holiday edits recalculate active requests ----

  /** Active requests whose charged days would change if the holiday list were `holidays`. */
  function requestsChangedBy(holidays: readonly Holiday[], dates: readonly ISODate[]) {
    const changed: { leave: LeaveRequest; workingDates: ISODate[]; days: number }[] = [];
    for (const leave of db.leaves) {
      if (leave.status !== 'pending' && leave.status !== 'approved') continue;
      if (!dates.some((date) => date >= leave.from && date <= leave.to)) continue;
      const workingDates = workingDatesBetween(leave.from, leave.to, holidays);
      const days = chargeableDays(workingDates, leave.from === leave.to ? leave.halfDay : null);
      if (days === leave.days && workingDates.length === leave.workingDates.length) continue;
      changed.push({ leave, workingDates, days });
    }
    return changed;
  }

  function recalculateRequests(dates: readonly ISODate[], actor: Employee, holidayName: string): number {
    const changed = requestsChangedBy(db.holidays, dates);
    for (const { leave, workingDates, days } of changed) {
      const previousDays = leave.days;
      leave.workingDates = workingDates;
      leave.days = days;
      if (workingDates.length === 0) {
        const wasApproved = leave.status === 'approved';
        leave.status = 'cancelled';
        addEvent(leave, actor.id, 'cancelled', `Cancelled automatically: ${holidayName} was declared a public holiday.`);
        notify(leave.employeeId, 'leave_cancelled', autoCancelledText(leave, holidayName), leave.id, actor.id);
        if (wasApproved && leave.approverId) {
          notify(leave.approverId, 'leave_cancelled', cancelledText(nameOf(leave.employeeId), leave, true), leave.id, actor.id);
        }
      } else {
        notify(leave.employeeId, 'balance_adjusted', recalculatedText(leave, previousDays), leave.id, actor.id);
      }
    }
    return changed.length;
  }

  /** Simulate a holiday change against a copy of the list and count the requests it would recalculate. */
  function impactOf(change: HolidayChange): number {
    if (change.op === 'create') {
      if (!isValidISODate(change.input.date) || change.input.kind !== 'public') return 0;
      const next = [...db.holidays, { id: '__preview__', ...change.input }];
      return requestsChangedBy(next, [change.input.date]).length;
    }
    const existing = db.holidays.find((h) => h.id === change.id);
    if (!existing) return 0;
    if (change.op === 'delete') {
      if (existing.kind !== 'public') return 0;
      return requestsChangedBy(
        db.holidays.filter((h) => h.id !== change.id),
        [existing.date],
      ).length;
    }
    if (!isValidISODate(change.input.date)) return 0;
    if (existing.kind !== 'public' && change.input.kind !== 'public') return 0;
    const next = db.holidays.map((h) => (h.id === change.id ? { ...h, ...change.input } : h));
    return requestsChangedBy(next, [...new Set([existing.date, change.input.date])]).length;
  }

  function validateHoliday(input: HolidayInput, ignoreId?: string): HolidayInput {
    const name = input.name.trim();
    const fieldErrors: Record<string, string> = {};
    if (!isValidISODate(input.date)) fieldErrors.date = 'Pick a valid date.';
    if (name.length < 2) fieldErrors.name = 'Enter the holiday name.';
    else if (name.length > HOLIDAY_NAME_MAX) fieldErrors.name = `Keep the name under ${HOLIDAY_NAME_MAX} characters.`;
    if (input.kind !== 'public' && input.kind !== 'optional') fieldErrors.kind = 'Choose a holiday type.';
    if (!fieldErrors.date && !fieldErrors.name) {
      const duplicate = db.holidays.find(
        (h) => h.id !== ignoreId && h.date === input.date && h.name.trim().toLowerCase() === name.toLowerCase(),
      );
      if (duplicate) fieldErrors.name = 'This holiday is already on the list for that date.';
    }
    if (Object.keys(fieldErrors).length > 0) {
      throw new ApiError('validation', Object.values(fieldErrors)[0], { fieldErrors });
    }
    return { date: input.date, name, kind: input.kind };
  }

  function sortHolidays(): void {
    db.holidays.sort((a, b) => a.date.localeCompare(b.date) || a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));
  }

  // ---- Reports ----

  function summary(query: ReportQuery): LeaveSummaryReport {
    return buildLeaveSummary({
      year: query.year,
      leaves: db.leaves,
      employees: db.employees,
      teams: db.teams,
      teamId: query.teamId,
      type: query.type,
      generatedAt: nowIso(),
    });
  }

  // ---- The API ----

  const api: LeaveDeskApi = {
    mode: 'mock',
    get persistent() {
      return storage.persistent;
    },
    // Each browser has its own copy; the shared demo server reports shared data via the HTTP backend.
    shared: false,

    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    auth: {
      listDemoAccounts: () =>
        respond((): DemoAccount[] => [
          {
            role: 'employee',
            employee: findEmployee(db, DEMO_USERS.employee) as Employee,
            headline: 'Apply for and track your own leave',
            description: 'Balances, applying for leave, request history and the team calendar.',
          },
          {
            role: 'manager',
            employee: findEmployee(db, DEMO_USERS.manager) as Employee,
            headline: 'Approve leave and plan team cover',
            description: 'Everything an employee has, plus approvals with clash warnings.',
          },
          {
            role: 'hr',
            employee: findEmployee(db, DEMO_USERS.hr) as Employee,
            headline: 'Run leave for the whole company',
            description: 'Company stats, balances, policies, holidays and reports.',
          },
        ]),

      getSession: () =>
        respond((): Session | null => {
          const current = session();
          if (!current) return null;
          return { ...current, user: findEmployee(db, current.userId) as Employee };
        }),

      async signIn(role) {
        await delay();
        const userId = DEMO_USERS[role];
        const user = findEmployee(db, userId);
        if (!user) throw new ApiError('not_found', 'That demo account no longer exists. Reset the demo data.');
        const persisted: PersistedSession = { userId, role, signedInAt: nowIso() };
        storage.saveSession(persisted);
        return clone({ ...persisted, user });
      },

      async signOut() {
        await delay();
        storage.saveSession(null);
      },
    },

    directory: {
      listEmployees: () =>
        respond(() => {
          requireUser();
          return [...db.employees].sort((a, b) => a.name.localeCompare(b.name));
        }),
      listTeams: () =>
        respond(() => {
          requireUser();
          return db.teams;
        }),
    },

    leaves: {
      listMine: () =>
        respond(() => {
          const user = requireUser();
          return db.leaves
            .filter((leave) => leave.employeeId === user.id)
            .sort((a, b) => b.from.localeCompare(a.from) || b.appliedAt.localeCompare(a.appliedAt));
        }),

      get: (id) =>
        respond(() => {
          const user = requireUser();
          const leave = findLeave(id);
          if (!canSeeReason(db, user, leave) && !isHr()) {
            throw new ApiError('forbidden', "You can't view this request.");
          }
          return leave;
        }),

      apply: (input: ApplyLeaveInput) =>
        respond(() => {
          const user = requireUser();
          const year = yearOf(isValidISODate(input.from) ? input.from : today());
          const own = db.leaves.filter((leave) => leave.employeeId === user.id);
          const result = evaluateLeaveRequest(
            {
              type: input.type,
              from: input.from,
              to: input.to,
              halfDay: input.halfDay,
              reason: input.reason,
              attachment: input.attachment,
            },
            {
              today: today(),
              holidays: db.holidays,
              existing: own,
              balancesByYear: { [year]: balancesOf(db, user.id, year) },
            },
          );
          if (result.errors.length > 0) {
            const fieldErrors: Record<string, string> = {};
            for (const issue of result.errors) fieldErrors[issue.field] ??= issue.message;
            const first = result.errors[0];
            throw new ApiError(first.code === 'insufficient_balance' ? 'insufficient_balance' : 'validation', first.message, {
              fieldErrors,
              details: result.errors,
            });
          }
          const approverId = approverIdFor(user, db.employees);
          const leave: LeaveRequest = {
            id: nextLeaveId(),
            employeeId: user.id,
            type: input.type,
            from: input.from,
            to: input.to,
            halfDay: input.from === input.to ? input.halfDay : null,
            workingDates: result.preview.workingDates,
            days: result.preview.days,
            reason: input.reason.trim().slice(0, REASON_MAX),
            attachment: input.attachment ? { ...input.attachment } : null,
            status: 'pending',
            appliedAt: nowIso(),
            approverId,
            decidedBy: null,
            decidedAt: null,
            decisionComment: null,
            timeline: [],
          };
          addEvent(leave, user.id, 'applied', null);
          db.leaves.push(leave);
          notify(approverId, 'leave_requested', requestedText(user.name, leave), leave.id, user.id);
          commit();
          return leave;
        }),

      cancel: (id, comment) =>
        respond(() => {
          const user = requireUser();
          const leave = findLeave(id);
          if (leave.employeeId !== user.id) throw new ApiError('forbidden', 'You can only cancel your own requests.');
          if (leave.status !== 'pending') {
            throw new ApiError(
              'conflict',
              leave.status === 'approved'
                ? 'This request is already approved. Ask your manager to cancel it.'
                : `This request is already ${leave.status}.`,
            );
          }
          const note = cleanComment(comment);
          leave.status = 'cancelled';
          addEvent(leave, user.id, 'cancelled', note);
          notify(leave.approverId, 'leave_cancelled', cancelledText(user.name, leave, false), leave.id, user.id);
          commit();
          return leave;
        }),
    },

    approvals: {
      listPending: (scope: ApprovalScope) =>
        respond((): ApprovalItem[] => {
          const user = requireRole('manager', 'hr');
          if (scope === 'all' && !isHr()) throw new ApiError('forbidden', 'Only HR can see every pending request.');
          return db.leaves
            .filter(
              (leave) =>
                leave.status === 'pending' &&
                leave.employeeId !== user.id &&
                (scope === 'all' || leave.approverId === user.id),
            )
            .sort((a, b) => a.from.localeCompare(b.from) || a.appliedAt.localeCompare(b.appliedAt))
            .map((leave) => buildApprovalItem(db, leave));
        }),

      listHistory: (scope: ApprovalScope) =>
        respond(() => {
          const user = requireRole('manager', 'hr');
          if (scope === 'all' && !isHr()) throw new ApiError('forbidden', 'Only HR can see every decision.');
          return db.leaves
            .filter(
              (leave) =>
                leave.decidedAt !== null &&
                (scope === 'all' ? true : leave.decidedBy === user.id || leave.approverId === user.id) &&
                leave.employeeId !== user.id,
            )
            .sort((a, b) => (b.decidedAt ?? '').localeCompare(a.decidedAt ?? ''))
            .slice(0, 60);
        }),

      decide: (id, decision, comment) =>
        respond(() => {
          const user = requireRole('manager', 'hr');
          const leave = findLeave(id);
          applyDecision(user, leave, decision, cleanComment(comment));
          commit();
          return leave;
        }),

      bulkApprove: (ids, comment) =>
        respond((): BulkDecisionResult => {
          const user = requireRole('manager', 'hr');
          const note = cleanComment(comment);
          const approved: LeaveRequest[] = [];
          const failed: { id: string; reason: string }[] = [];
          for (const id of ids) {
            try {
              const leave = findLeave(id);
              applyDecision(user, leave, 'approved', note);
              approved.push(leave);
            } catch (error) {
              failed.push({ id, reason: error instanceof Error ? error.message : 'Could not approve.' });
            }
          }
          if (approved.length > 0) commit();
          return { approved, failed };
        }),
    },

    calendar: {
      list: ({ from, to, teamId }: CalendarQuery) =>
        respond((): CalendarEntry[] => {
          const user = requireUser();
          if (!isValidISODate(from) || !isValidISODate(to) || to < from) {
            throw new ApiError('validation', 'Choose a valid date range.');
          }
          const ids = teamId ? new Set(db.employees.filter((e) => e.teamId === teamId).map((e) => e.id)) : undefined;
          return activeLeavesBetween(db, from, to, ids)
            .map((leave) => toCalendarEntry(db, user, leave))
            .sort((a, b) => a.from.localeCompare(b.from) || a.employeeId.localeCompare(b.employeeId));
        }),
    },

    balances: {
      getMine: (year) =>
        respond(() => {
          const user = requireUser();
          return balancesOf(db, user.id, year);
        }),

      get: (employeeId, year) =>
        respond(() => {
          const user = requireUser();
          const allowed = employeeId === user.id || isHr() || findEmployee(db, employeeId)?.managerId === user.id;
          if (!allowed) throw new ApiError('forbidden', "You can't view this person's balance.");
          if (!findEmployee(db, employeeId)) throw new ApiError('not_found', 'Employee not found.');
          return balancesOf(db, employeeId, year);
        }),

      listAll: (year) =>
        respond((): EmployeeBalances[] => {
          requireRole('hr');
          return db.employees.map((employee) => ({
            employeeId: employee.id,
            year,
            balances: balancesOf(db, employee.id, year),
          }));
        }),

      update: (employeeId, year, input: BalanceUpdateInput) =>
        respond((): LeaveBalance[] => {
          const user = requireRole('hr');
          const employee = findEmployee(db, employeeId);
          if (!employee) throw new ApiError('not_found', 'Employee not found.');
          const note = input.note.trim();
          const fieldErrors: Record<string, string> = {};
          if (note.length < 3) fieldErrors.note = 'Add a short note explaining the change.';
          if (note.length > 200) fieldErrors.note = 'Keep the note under 200 characters.';
          const current = balancesOf(db, employeeId, year);
          const changes: { type: (typeof LEAVE_TYPES)[number]; delta: number }[] = [];
          for (const type of LEAVE_TYPES) {
            const target = input.entitlements[type];
            if (target === undefined) continue;
            const balance = current.find((b) => b.type === type) as LeaveBalance;
            if (!Number.isFinite(target) || target < 0 || target > 365 || Math.round(target * 2) !== target * 2) {
              fieldErrors[type] = 'Enter a number of days from 0 to 365, in half days.';
              continue;
            }
            if (target < balance.used + balance.pending) {
              fieldErrors[type] = `Can't go below ${balance.used + balance.pending} (already approved or pending).`;
              continue;
            }
            const delta = target - balance.entitled;
            if (delta !== 0) changes.push({ type, delta });
          }
          if (Object.keys(fieldErrors).length > 0) {
            throw new ApiError('validation', Object.values(fieldErrors)[0], { fieldErrors });
          }
          if (changes.length === 0) throw new ApiError('validation', 'Nothing changed.');
          for (const change of changes) {
            db.counters.adjustment += 1;
            const adjustment: BalanceAdjustment = {
              id: `adj-${db.counters.adjustment}`,
              employeeId,
              year,
              type: change.type,
              delta: change.delta,
              note,
              byId: user.id,
              at: nowIso(),
            };
            db.adjustments.push(adjustment);
            if (employeeId !== user.id) {
              notify(employeeId, 'balance_adjusted', adjustedText(change.delta, change.type, note), null, user.id);
            }
          }
          commit();
          return balancesOf(db, employeeId, year);
        }),

      listAdjustments: (employeeId) =>
        respond(() => {
          const user = requireUser();
          if (employeeId !== user.id && !isHr()) throw new ApiError('forbidden', "You can't view these adjustments.");
          return db.adjustments.filter((a) => a.employeeId === employeeId).sort((a, b) => b.at.localeCompare(a.at));
        }),
    },

    policies: {
      list: () =>
        respond(() => {
          requireUser();
          return db.policies;
        }),

      update: (policies: LeavePolicy[]) =>
        respond(() => {
          requireRole('hr');
          const fieldErrors: Record<string, string> = {};
          for (const type of LEAVE_TYPES) {
            const policy = policies.find((p) => p.type === type);
            if (!policy) {
              fieldErrors[type] = 'Missing policy.';
              continue;
            }
            if (!Number.isInteger(policy.yearlyQuota) || policy.yearlyQuota < 0 || policy.yearlyQuota > 60) {
              fieldErrors[`${type}.yearlyQuota`] = 'Enter a whole number of days from 0 to 60.';
            }
            if (!Number.isInteger(policy.carryForwardCap) || policy.carryForwardCap < 0 || policy.carryForwardCap > 60) {
              fieldErrors[`${type}.carryForwardCap`] = 'Enter a whole number of days from 0 to 60.';
            }
          }
          if (Object.keys(fieldErrors).length > 0) {
            throw new ApiError('validation', Object.values(fieldErrors)[0], { fieldErrors });
          }
          db.policies = db.policies.map((existing) => {
            const next = policies.find((p) => p.type === existing.type) as LeavePolicy;
            return {
              ...existing,
              yearlyQuota: next.yearlyQuota,
              carryForward: next.carryForward,
              carryForwardCap: next.carryForwardCap,
            };
          });
          commit();
          return db.policies;
        }),
    },

    holidays: {
      list: (year) =>
        respond(() => {
          requireUser();
          return db.holidays.filter((holiday) => year === undefined || yearOf(holiday.date) === year);
        }),

      create: (input) =>
        respond((): HolidayChangeResult => {
          const user = requireRole('hr');
          const clean = validateHoliday(input);
          db.counters.holiday += 1;
          const holiday: Holiday = { id: `hol-${db.counters.holiday}-${Date.now().toString(36)}`, ...clean };
          db.holidays.push(holiday);
          sortHolidays();
          const affectedRequests = clean.kind === 'public' ? recalculateRequests([clean.date], user, clean.name) : 0;
          commit();
          return { holiday, affectedRequests };
        }),

      update: (id, input) =>
        respond((): HolidayChangeResult => {
          const user = requireRole('hr');
          const holiday = db.holidays.find((h) => h.id === id);
          if (!holiday) throw new ApiError('not_found', 'That holiday no longer exists.');
          const clean = validateHoliday(input, id);
          const touched = [...new Set([holiday.date, clean.date])];
          const wasPublic = holiday.kind === 'public';
          Object.assign(holiday, clean);
          sortHolidays();
          const affectedRequests =
            wasPublic || clean.kind === 'public' ? recalculateRequests(touched, user, clean.name) : 0;
          commit();
          return { holiday, affectedRequests };
        }),

      remove: (id) =>
        respond((): HolidayChangeResult => {
          const user = requireRole('hr');
          const holiday = db.holidays.find((h) => h.id === id);
          if (!holiday) throw new ApiError('not_found', 'That holiday no longer exists.');
          db.holidays = db.holidays.filter((h) => h.id !== id);
          const affectedRequests = holiday.kind === 'public' ? recalculateRequests([holiday.date], user, holiday.name) : 0;
          commit();
          return { holiday: null, affectedRequests };
        }),

      previewImpact: (change) =>
        respond(() => {
          requireRole('hr');
          return impactOf(change);
        }),
    },

    notifications: {
      list: () =>
        respond((): AppNotification[] => {
          const user = requireUser();
          return db.notifications
            .filter((notification) => notification.recipientId === user.id)
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
            .slice(0, 50);
        }),

      markRead: (id) =>
        respond(() => {
          const user = requireUser();
          const notification = db.notifications.find((n) => n.id === id && n.recipientId === user.id);
          if (notification && !notification.read) {
            notification.read = true;
            commit();
          }
        }),

      markAllRead: () =>
        respond(() => {
          const user = requireUser();
          let changed = false;
          for (const notification of db.notifications) {
            if (notification.recipientId === user.id && !notification.read) {
              notification.read = true;
              changed = true;
            }
          }
          if (changed) commit();
        }),
    },

    dashboard: {
      employee: () =>
        respond((): EmployeeDashboard => {
          const user = requireUser();
          const day = today();
          const focus = focusDay();
          const year = yearOf(day);
          const mine = db.leaves.filter((leave) => leave.employeeId === user.id);
          const approverId = approverIdFor(user, db.employees);
          const teammateIds = new Set(
            db.employees.filter((e) => e.teamId === user.teamId && e.id !== user.id).map((e) => e.id),
          );
          return {
            today: day,
            focusDay: focus,
            year,
            approver: approverId ? (findEmployee(db, approverId) ?? null) : null,
            team: findTeam(db, user.teamId) ?? null,
            balances: balancesOf(db, user.id, year),
            upcoming: mine
              .filter((leave) => (leave.status === 'approved' || leave.status === 'pending') && leave.to >= day)
              .sort((a, b) => a.from.localeCompare(b.from))
              .slice(0, 4),
            recent: [...mine].sort((a, b) => b.appliedAt.localeCompare(a.appliedAt)).slice(0, 5),
            nextHolidays: db.holidays.filter((h) => h.kind === 'public' && h.date >= day).slice(0, 4),
            teamOff: peopleOnLeave(db, user, focus, teammateIds).filter((p) => p.entry.status === 'approved'),
          };
        }),

      manager: () =>
        respond((): ManagerDashboard => {
          const user = requireRole('manager', 'hr');
          const day = today();
          const focus = focusDay();
          const week = weekRange(focus);
          const reportIds = directReportIds(db, user.id);
          const team = db.employees.filter((employee) => reportIds.has(employee.id));
          const pending = db.leaves
            .filter((leave) => leave.status === 'pending' && leave.approverId === user.id)
            .sort((a, b) => a.from.localeCompare(b.from));
          const weekLeaves = activeLeavesBetween(db, week.from, week.to, reportIds);
          const weekPersonDays = weekLeaves
            .filter((leave) => leave.status === 'approved')
            .reduce((sum, leave) => {
              const inWeek = leave.workingDates.filter((d) => d >= week.from && d <= week.to).length;
              return sum + (leave.workingDates.length ? (inWeek * leave.days) / leave.workingDates.length : 0);
            }, 0);
          const pendingItems = pending.map((leave) => buildApprovalItem(db, leave));
          return {
            today: day,
            focusDay: focus,
            week,
            team,
            pendingCount: pending.length,
            // Counted over the whole queue, so it matches the Approvals page (the preview shows only 4).
            pendingWithClash: pendingItems.filter((item) => item.clashes.length > 0).length,
            pendingPreview: pendingItems.slice(0, 4),
            onLeaveToday: peopleOnLeave(db, user, focus, reportIds),
            weekEntries: weekLeaves.map((leave) => toCalendarEntry(db, user, leave)),
            weekPersonDays,
            weekHolidays: db.holidays.filter((h) => h.date >= week.from && h.date <= week.to),
            myBalances: balancesOf(db, user.id, yearOf(day)),
            myUpcoming: db.leaves
              .filter(
                (leave) =>
                  leave.employeeId === user.id &&
                  (leave.status === 'approved' || leave.status === 'pending') &&
                  leave.to >= day,
              )
              .sort((a, b) => a.from.localeCompare(b.from))
              .slice(0, 3),
          };
        }),

      hr: () =>
        respond((): HrDashboard => {
          const user = requireRole('hr');
          const day = today();
          const focus = focusDay();
          const year = yearOf(day);
          return {
            today: day,
            focusDay: focus,
            year,
            headcount: db.employees.length,
            teams: db.teams,
            onLeaveToday: peopleOnLeave(db, user, focus).filter((p) => p.entry.status === 'approved'),
            pendingCount: db.leaves.filter((leave) => leave.status === 'pending').length,
            upcomingHolidays: db.holidays.filter((h) => h.date >= day).slice(0, 5),
            summary: summary({ year }),
          };
        }),
    },

    reports: {
      leaveSummary: (query) =>
        respond(() => {
          requireRole('hr');
          return summary(query);
        }),

      leaveRecords: (query) =>
        respond((): LeaveRecordRow[] => {
          requireRole('hr');
          const { from, to } = { from: `${query.year}-01-01`, to: `${query.year}-12-31` };
          return db.leaves
            .filter((leave) => rangesOverlap(leave.from, leave.to, from, to))
            .filter((leave) => !query.type || leave.type === query.type)
            .filter((leave) => !query.teamId || findEmployee(db, leave.employeeId)?.teamId === query.teamId)
            .sort((a, b) => a.from.localeCompare(b.from) || a.id.localeCompare(b.id))
            .map((leave) => {
              const employee = findEmployee(db, leave.employeeId);
              return {
                request: leave,
                employeeName: employee?.name ?? 'Unknown',
                teamName: (employee && findTeam(db, employee.teamId)?.name) || '—',
                approverName: leave.approverId ? nameOf(leave.approverId) : null,
                decidedByName: leave.decidedBy ? nameOf(leave.decidedBy) : null,
              };
            });
        }),
    },

    demo: {
      async reset() {
        await delay();
        db = createSeed(getNow());
        commit();
      },
    },
  };

  // Keep "today" meaningful: a long-unopened demo gets fresh data instead of a stale, empty-looking year.
  if (db.seededOn && (yearOf(db.seededOn) !== currentYear() || addDaysISO(db.seededOn, 120) < today())) {
    db = persistFresh();
  }

  return api;
}
