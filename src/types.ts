// Domain types shared by the UI, the pure business rules in src/lib and the services layer.
// These are the DTOs a real backend would send and receive (see README, "Plugging in a backend").

export type Role = 'employee' | 'manager' | 'hr';
export type LeaveTypeId = 'casual' | 'sick' | 'earned';
export type LeaveStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';
export type HalfDaySession = 'first' | 'second';
export type HolidayKind = 'public' | 'optional';

/** A civil calendar date, `yyyy-MM-dd`. Never converted through UTC. */
export type ISODate = string;
/** A full ISO-8601 timestamp. */
export type ISODateTime = string;

export const LEAVE_TYPES: readonly LeaveTypeId[] = ['casual', 'sick', 'earned'];
export const LEAVE_STATUSES: readonly LeaveStatus[] = ['pending', 'approved', 'rejected', 'cancelled'];

export interface Team {
  id: string;
  name: string;
  managerId: string | null;
}

export interface Employee {
  id: string;
  code: string;
  name: string;
  email: string;
  phone: string;
  designation: string;
  teamId: string;
  managerId: string | null;
  role: Role;
  joinedOn: ISODate;
  location: string;
}

export interface Holiday {
  id: string;
  date: ISODate;
  name: string;
  /** `public` closes the office and is skipped when counting leave days; `optional` is a restricted holiday. */
  kind: HolidayKind;
}

export interface HolidayInput {
  date: ISODate;
  name: string;
  kind: HolidayKind;
}

export interface LeavePolicy {
  type: LeaveTypeId;
  name: string;
  description: string;
  yearlyQuota: number;
  carryForward: boolean;
  /** Maximum days that can be carried into the next year when carry forward is on. */
  carryForwardCap: number;
}

export interface LeaveAttachment {
  name: string;
  size: number;
  mimeType: string;
}

export type TimelineAction = 'applied' | 'approved' | 'rejected' | 'cancelled';

export interface TimelineEvent {
  id: string;
  at: ISODateTime;
  actorId: string;
  action: TimelineAction;
  comment: string | null;
}

export interface LeaveRequest {
  id: string;
  employeeId: string;
  type: LeaveTypeId;
  from: ISODate;
  to: ISODate;
  halfDay: HalfDaySession | null;
  /** The working dates this request consumes, fixed when it was applied. */
  workingDates: ISODate[];
  /** Leave days charged: working dates, or 0.5 for a half day. */
  days: number;
  reason: string;
  attachment: LeaveAttachment | null;
  status: LeaveStatus;
  appliedAt: ISODateTime;
  approverId: string | null;
  decidedBy: string | null;
  decidedAt: ISODateTime | null;
  decisionComment: string | null;
  timeline: TimelineEvent[];
}

export interface ApplyLeaveInput {
  type: LeaveTypeId;
  from: ISODate;
  to: ISODate;
  halfDay: HalfDaySession | null;
  reason: string;
  attachment: LeaveAttachment | null;
}

export interface LeaveQuery {
  employeeId?: string;
  /** `mine`: requests waiting on the signed-in approver. `all`: every request (HR only). */
  approverScope?: 'mine' | 'all';
  status?: LeaveStatus[];
  teamId?: string;
  type?: LeaveTypeId;
  /** Only requests overlapping this window. */
  overlapsFrom?: ISODate;
  overlapsTo?: ISODate;
}

export type DecisionKind = 'approved' | 'rejected';

export interface BulkDecisionResult {
  approved: LeaveRequest[];
  failed: { id: string; reason: string }[];
}

export interface LeaveBalance {
  type: LeaveTypeId;
  year: number;
  quota: number;
  carriedForward: number;
  adjustment: number;
  /** quota + carriedForward + adjustment */
  entitled: number;
  /** Approved days (taken or scheduled). */
  used: number;
  /** Days waiting for approval. */
  pending: number;
  /** entitled - used - pending */
  available: number;
}

export interface EmployeeBalances {
  employeeId: string;
  year: number;
  balances: LeaveBalance[];
}

export interface BalanceAdjustment {
  id: string;
  employeeId: string;
  year: number;
  type: LeaveTypeId;
  delta: number;
  note: string;
  byId: string;
  at: ISODateTime;
}

export interface BalanceUpdateInput {
  /** New total entitlement for each type that changes. */
  entitlements: Partial<Record<LeaveTypeId, number>>;
  note: string;
}

export type NotificationKind =
  | 'leave_requested'
  | 'leave_approved'
  | 'leave_rejected'
  | 'leave_cancelled'
  | 'balance_adjusted';

export interface AppNotification {
  id: string;
  recipientId: string;
  kind: NotificationKind;
  title: string;
  message: string;
  leaveId: string | null;
  /** Who caused it (the requester, the approver, HR). */
  actorId: string | null;
  /** Whose leave or balance it is about, so the UI can link to the right place. */
  subjectId: string | null;
  createdAt: ISODateTime;
  read: boolean;
}

export interface Session {
  userId: string;
  role: Role;
  signedInAt: ISODateTime;
  user: Employee;
}

export interface DemoAccount {
  role: Role;
  employee: Employee;
  headline: string;
  description: string;
}

export interface ReportQuery {
  year: number;
  teamId?: string;
  type?: LeaveTypeId;
}

export interface MonthlySummaryRow {
  /** 0-11 */
  month: number;
  label: string;
  days: Record<LeaveTypeId, number>;
  totalDays: number;
  requests: number;
  people: number;
}

export interface EmployeeSummaryRow {
  employeeId: string;
  name: string;
  teamName: string;
  days: Record<LeaveTypeId, number>;
  totalDays: number;
  requests: number;
}

export interface LeaveSummaryReport {
  year: number;
  generatedAt: ISODateTime;
  months: MonthlySummaryRow[];
  byType: { type: LeaveTypeId; days: number; requests: number }[];
  byTeam: { teamId: string; name: string; days: number; headcount: number }[];
  byEmployee: EmployeeSummaryRow[];
  kpis: {
    approvedDays: number;
    requests: number;
    approvalRate: number | null;
    avgDecisionHours: number | null;
    avgDaysPerEmployee: number;
    pending: number;
    headcount: number;
  };
}
