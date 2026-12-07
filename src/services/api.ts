// The contract between the UI and any backend. The UI only ever talks to an implementation of
// `LeaveDeskApi` (see services/index.ts); the localStorage mock and the HTTP client both implement it.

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
  HalfDaySession,
  Holiday,
  HolidayInput,
  ISODate,
  LeaveBalance,
  LeavePolicy,
  LeaveRequest,
  LeaveSummaryReport,
  LeaveTypeId,
  ReportQuery,
  Role,
  Session,
  Team,
} from '../types';

/** A leave as shown on calendars. `reason` is null when the viewer may only see dates and type. */
export interface CalendarEntry {
  id: string;
  employeeId: string;
  type: LeaveTypeId;
  status: 'approved' | 'pending';
  from: ISODate;
  to: ISODate;
  halfDay: HalfDaySession | null;
  workingDates: ISODate[];
  days: number;
  reason: string | null;
}

export interface CalendarQuery {
  from: ISODate;
  to: ISODate;
  teamId?: string;
}

export interface PersonOnLeave {
  employee: Employee;
  entry: CalendarEntry;
}

export interface ClashInfo {
  employeeId: string;
  employeeName: string;
  leaveId: string;
  type: LeaveTypeId;
  status: 'approved' | 'pending';
  dates: ISODate[];
}

export interface ApprovalItem {
  request: LeaveRequest;
  employee: Employee;
  team: Team | null;
  /** The balance with this request still counted as pending. */
  balance: LeaveBalance;
  /** Available days if this request did not exist. */
  balanceBefore: number;
  /** Available days once this request is approved. */
  balanceAfter: number;
  /** Teammates already off (approved) or asking (pending) on the same working dates. */
  clashes: ClashInfo[];
  /** The date with the most teammates off, if any. */
  peak: { date: ISODate; count: number } | null;
  teamSize: number;
}

export type ApprovalScope = 'mine' | 'all';

export interface EmployeeDashboard {
  today: ISODate;
  /** Today, or the next working day when today is a weekend or holiday. */
  focusDay: ISODate;
  year: number;
  approver: Employee | null;
  team: Team | null;
  balances: LeaveBalance[];
  upcoming: LeaveRequest[];
  recent: LeaveRequest[];
  nextHolidays: Holiday[];
  /** Teammates with approved leave on the focus day. */
  teamOff: PersonOnLeave[];
}

export interface ManagerDashboard {
  today: ISODate;
  /** Today, or the next working day when today is a weekend or holiday. */
  focusDay: ISODate;
  week: { from: ISODate; to: ISODate };
  team: Employee[];
  pendingCount: number;
  /** Pending requests (the whole queue, not only the preview) that overlap a teammate's leave. */
  pendingWithClash: number;
  /** The first few pending requests, oldest dates first. */
  pendingPreview: ApprovalItem[];
  onLeaveToday: PersonOnLeave[];
  /** Leave of direct reports overlapping this week. */
  weekEntries: CalendarEntry[];
  /** Person-days of leave this week (working days only, half days count 0.5). */
  weekPersonDays: number;
  weekHolidays: Holiday[];
  myBalances: LeaveBalance[];
  myUpcoming: LeaveRequest[];
}

export interface HrDashboard {
  today: ISODate;
  focusDay: ISODate;
  year: number;
  headcount: number;
  teams: Team[];
  onLeaveToday: PersonOnLeave[];
  pendingCount: number;
  upcomingHolidays: Holiday[];
  summary: LeaveSummaryReport;
}

export interface HolidayChangeResult {
  holiday: Holiday | null;
  /** Pending or approved requests whose day count was recalculated. */
  affectedRequests: number;
}

export type HolidayChange =
  | { op: 'create'; input: HolidayInput }
  | { op: 'update'; id: string; input: HolidayInput }
  | { op: 'delete'; id: string };

export interface LeaveRecordRow {
  request: LeaveRequest;
  employeeName: string;
  teamName: string;
  approverName: string | null;
  decidedByName: string | null;
}

export interface AuthApi {
  listDemoAccounts(): Promise<DemoAccount[]>;
  getSession(): Promise<Session | null>;
  signIn(role: Role): Promise<Session>;
  signOut(): Promise<void>;
}

/** This browser's work-email confirmation (shared demo only). */
export interface EmailStatus {
  verified: boolean;
  /** When the confirmation runs out (ISO date-time), or null when not confirmed. */
  expiresAt: string | null;
}

export interface CodeSent {
  sent: true;
  /** The code works until this time (ISO date-time). */
  expiresAt: string;
  /** Another code can be requested after this time (ISO date-time). */
  resendAfter: string;
  expiresInSeconds: number;
  resendInSeconds: number;
}

/**
 * The shared demo's work-email check: a 6-digit code is emailed to a work address, and typing it
 * confirms this browser (an HttpOnly cookie set by the server). The browser-only demo doesn't have it.
 */
export interface EmailVerificationApi {
  status(): Promise<EmailStatus>;
  sendCode(email: string): Promise<CodeSent>;
  verify(email: string, code: string): Promise<EmailStatus>;
  /** Forgets this browser's confirmation (and signs out of the demo role). */
  forget(): Promise<void>;
}

export interface DirectoryApi {
  listEmployees(): Promise<Employee[]>;
  listTeams(): Promise<Team[]>;
}

export interface LeavesApi {
  listMine(): Promise<LeaveRequest[]>;
  get(id: string): Promise<LeaveRequest>;
  apply(input: ApplyLeaveInput): Promise<LeaveRequest>;
  cancel(id: string, comment?: string): Promise<LeaveRequest>;
}

export interface ApprovalsApi {
  listPending(scope: ApprovalScope): Promise<ApprovalItem[]>;
  listHistory(scope: ApprovalScope): Promise<LeaveRequest[]>;
  decide(id: string, decision: DecisionKind, comment: string): Promise<LeaveRequest>;
  bulkApprove(ids: string[], comment: string): Promise<BulkDecisionResult>;
}

export interface CalendarApi {
  list(query: CalendarQuery): Promise<CalendarEntry[]>;
}

export interface BalancesApi {
  getMine(year: number): Promise<LeaveBalance[]>;
  get(employeeId: string, year: number): Promise<LeaveBalance[]>;
  listAll(year: number): Promise<EmployeeBalances[]>;
  update(employeeId: string, year: number, input: BalanceUpdateInput): Promise<LeaveBalance[]>;
  listAdjustments(employeeId: string): Promise<BalanceAdjustment[]>;
}

export interface PoliciesApi {
  list(): Promise<LeavePolicy[]>;
  update(policies: LeavePolicy[]): Promise<LeavePolicy[]>;
}

export interface HolidaysApi {
  list(year?: number): Promise<Holiday[]>;
  create(input: HolidayInput): Promise<HolidayChangeResult>;
  update(id: string, input: HolidayInput): Promise<HolidayChangeResult>;
  remove(id: string): Promise<HolidayChangeResult>;
  /** How many pending/approved requests this change would recalculate, without making it. */
  previewImpact(change: HolidayChange): Promise<number>;
}

export interface NotificationsApi {
  list(): Promise<AppNotification[]>;
  markRead(id: string): Promise<void>;
  markAllRead(): Promise<void>;
}

export interface DashboardApi {
  employee(): Promise<EmployeeDashboard>;
  manager(): Promise<ManagerDashboard>;
  hr(): Promise<HrDashboard>;
}

export interface ReportsApi {
  leaveSummary(query: ReportQuery): Promise<LeaveSummaryReport>;
  leaveRecords(query: ReportQuery): Promise<LeaveRecordRow[]>;
}

export interface DemoApi {
  /** Restore the sample data. Only meaningful for the mock backend. */
  reset(): Promise<void>;
}

export interface LeaveDeskApi {
  readonly mode: 'mock' | 'http';
  /** False when the mock backend could not reach localStorage and keeps data in memory only. */
  readonly persistent: boolean;
  /**
   * True when everyone using this site sees and changes the same data (the shared demo on a server).
   * The UI then shows a "shared demo data" notice.
   */
  readonly shared: boolean;
  auth: AuthApi;
  /** Present only where a work email must be confirmed before choosing a role (the shared demo). */
  emailVerification?: EmailVerificationApi;
  directory: DirectoryApi;
  leaves: LeavesApi;
  approvals: ApprovalsApi;
  calendar: CalendarApi;
  balances: BalancesApi;
  policies: PoliciesApi;
  holidays: HolidaysApi;
  notifications: NotificationsApi;
  dashboard: DashboardApi;
  reports: ReportsApi;
  demo: DemoApi;
  /** Called when data changes outside this tab (another tab, or a server push). Returns an unsubscribe. */
  subscribe(listener: () => void): () => void;
}
