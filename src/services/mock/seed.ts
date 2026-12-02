// Realistic sample data for the mock backend, generated relative to "today" so the demo always has
// people on leave now, requests waiting for approval and a year of history behind it.
//
// The three demo accounts get hand-written scenarios (balances that tell a story, a clash for the
// manager to notice, a low balance). Everyone else gets seeded-random history that respects the same
// rules the app enforces: no overlapping requests, never more leave than the balance allows, no
// request across a year boundary, and pending requests only for today or later.

import type {
  AppNotification,
  BalanceAdjustment,
  Employee,
  HalfDaySession,
  Holiday,
  ISODate,
  LeaveAttachment,
  LeavePolicy,
  LeaveRequest,
  LeaveStatus,
  LeaveTypeId,
  NotificationKind,
  Role,
  Team,
  TimelineEvent,
} from '../../types';
import { LEAVE_TYPES } from '../../types';
import type { CarryForwardRecord } from '../../lib/balances';
import { addDaysISO, eachDateISO, monthOf, parseISODate, rangesOverlap, toISODate, yearOf } from '../../lib/dates';
import { LEAVE_TYPE_META } from '../../lib/leaveMeta';
import { approverIdFor } from '../../lib/org';
import { createRandom, pick, randomInt, weightedPick, type Random } from '../../lib/random';
import { addWorkingDays, chargeableDays, isWorkingDay, nextWorkingDay, publicHolidaySet, workingDatesBetween } from '../../lib/workingDays';
import { buildHolidays } from './holidayData';
import { adjustedText, cancelledText, decisionText, requestedText, type NotificationText } from './notify';

/** Bump when the stored shape changes; older stored data is replaced with a fresh seed. */
export const SCHEMA_VERSION = 2;

export const COMPANY = {
  name: 'Brightline Technologies',
  legalName: 'Brightline Technologies Pvt. Ltd.',
  city: 'Bengaluru',
  emailDomain: 'brightline.example',
} as const;

/** The employee each demo role signs in as. */
export const DEMO_USERS: Readonly<Record<Role, string>> = {
  employee: 'emp-001',
  manager: 'emp-002',
  hr: 'emp-016',
};

export interface MockDb {
  schemaVersion: number;
  seededOn: ISODate;
  teams: Team[];
  employees: Employee[];
  holidays: Holiday[];
  policies: LeavePolicy[];
  leaves: LeaveRequest[];
  carryForward: CarryForwardRecord[];
  adjustments: BalanceAdjustment[];
  notifications: AppNotification[];
  counters: { leave: number; event: number; notification: number; holiday: number; adjustment: number };
}

export const DEFAULT_POLICIES: readonly LeavePolicy[] = [
  {
    type: 'casual',
    name: 'Casual leave',
    description: LEAVE_TYPE_META.casual.description,
    yearlyQuota: 12,
    carryForward: false,
    carryForwardCap: 3,
  },
  {
    type: 'sick',
    name: 'Sick leave',
    description: LEAVE_TYPE_META.sick.description,
    yearlyQuota: 10,
    carryForward: false,
    carryForwardCap: 5,
  },
  {
    type: 'earned',
    name: 'Earned leave',
    description: LEAVE_TYPE_META.earned.description,
    yearlyQuota: 18,
    carryForward: true,
    carryForwardCap: 15,
  },
];

const TEAMS: readonly Team[] = [
  { id: 'team-eng', name: 'Engineering', managerId: 'emp-002' },
  { id: 'team-design', name: 'Design', managerId: 'emp-009' },
  { id: 'team-sales', name: 'Sales & Marketing', managerId: 'emp-012' },
  { id: 'team-people', name: 'People & Operations', managerId: 'emp-016' },
  { id: 'team-leadership', name: 'Leadership', managerId: 'emp-018' },
];

type PersonRow = readonly [
  id: string,
  name: string,
  designation: string,
  teamId: string,
  managerId: string | null,
  role: Role,
  joinedOn: ISODate,
  location: string,
];

const PEOPLE: readonly PersonRow[] = [
  ['emp-001', 'Priya Sharma', 'Senior Software Engineer', 'team-eng', 'emp-002', 'employee', '2021-07-12', 'Bengaluru'],
  ['emp-002', 'Arjun Mehta', 'Engineering Manager', 'team-eng', 'emp-018', 'manager', '2019-03-04', 'Bengaluru'],
  ['emp-003', 'Rohan Iyer', 'Software Engineer', 'team-eng', 'emp-002', 'employee', '2023-01-16', 'Bengaluru'],
  ['emp-004', 'Sneha Reddy', 'QA Engineer', 'team-eng', 'emp-002', 'employee', '2022-06-01', 'Hyderabad'],
  ['emp-005', 'Aditya Kulkarni', 'DevOps Engineer', 'team-eng', 'emp-002', 'employee', '2020-11-23', 'Pune'],
  ['emp-006', 'Fatima Sheikh', 'Frontend Engineer', 'team-eng', 'emp-002', 'employee', '2022-09-19', 'Bengaluru'],
  ['emp-007', 'Karthik Subramanian', 'Backend Engineer', 'team-eng', 'emp-002', 'employee', '2021-02-08', 'Chennai'],
  ['emp-008', 'Neha Gupta', 'Data Engineer', 'team-eng', 'emp-002', 'employee', '2024-04-15', 'Bengaluru'],
  ['emp-009', 'Meera Pillai', 'Design Lead', 'team-design', 'emp-018', 'manager', '2020-05-11', 'Bengaluru'],
  ['emp-010', 'Ishaan Banerjee', 'Product Designer', 'team-design', 'emp-009', 'employee', '2022-02-14', 'Kolkata'],
  ['emp-011', 'Ananya Das', 'UX Researcher', 'team-design', 'emp-009', 'employee', '2023-08-21', 'Bengaluru'],
  ['emp-012', 'Rahul Verma', 'Head of Sales', 'team-sales', 'emp-018', 'manager', '2019-09-02', 'Mumbai'],
  ['emp-013', 'Pooja Joshi', 'Account Executive', 'team-sales', 'emp-012', 'employee', '2022-12-05', 'Mumbai'],
  ['emp-014', 'Mohammed Irfan', 'Marketing Specialist', 'team-sales', 'emp-012', 'employee', '2023-03-27', 'Bengaluru'],
  ['emp-015', 'Divya Menon', 'Customer Success Manager', 'team-sales', 'emp-012', 'employee', '2021-10-18', 'Kochi'],
  ['emp-016', 'Kavya Nair', 'HR Manager', 'team-people', 'emp-018', 'hr', '2020-01-06', 'Bengaluru'],
  ['emp-017', 'Siddharth Bose', 'Office Administrator', 'team-people', 'emp-016', 'employee', '2023-06-12', 'Bengaluru'],
  ['emp-018', 'Vikram Rao', 'CEO & Co-founder', 'team-leadership', null, 'manager', '2018-04-02', 'Bengaluru'],
];

const REASONS: Readonly<Record<LeaveTypeId, readonly string[]>> = {
  casual: [
    'Personal errand',
    'Family function at home',
    'Bank and documentation work',
    'Shifting to a new flat',
    "Attending a friend's wedding",
    'Parent-teacher meeting at school',
    'Vehicle service and RTO work',
    'Visiting grandparents',
    'Plumbing and electrical work at home',
    'Puja at home',
    'Passport renewal appointment',
    'Festival at home with family',
  ],
  sick: [
    'Fever and body ache',
    'Viral infection',
    'Migraine',
    'Dental procedure',
    'Food poisoning',
    'Seasonal flu',
    'Back pain, doctor advised rest',
    'Eye infection',
    'Recovering after a minor procedure',
    'Throat infection',
  ],
  earned: [
    'Family vacation',
    'Trip to the hills',
    'Visiting my hometown',
    "Sister's wedding",
    'Annual family trip',
    'Pilgrimage with parents',
    'Travelling abroad',
    'Festival break at home',
    'Rest and recharge',
    'Long weekend trip with friends',
  ],
};

const APPROVAL_COMMENTS: Readonly<Record<LeaveTypeId, readonly string[]>> = {
  casual: ['Approved.', 'Sure, no problem.', 'Approved. Please update the team channel.'],
  sick: ['Take care and get well soon.', 'Get well soon!', 'Rest well.'],
  earned: ['Have a great trip!', 'Enjoy the break.', 'Approved. Please hand over your open items.'],
};

const REJECTION_COMMENTS: readonly string[] = [
  'Release week. Could you move this by a few days?',
  'Two others are already off that week. Can you pick different dates?',
  'Quarter-end close. Please reschedule.',
  'Client demo is scheduled that day. Let us find another date.',
];

const CANCEL_COMMENTS: readonly string[] = [
  'Plans changed.',
  'Work got rescheduled, not needed any more.',
  'Managed it over the weekend.',
  'Trip postponed.',
];

/** Relative likelihood of each leave type starting in a given month (Jan..Dec). */
const MONTH_WEIGHTS: Readonly<Record<LeaveTypeId, readonly number[]>> = {
  casual: [1, 0.9, 1.2, 1, 1, 0.9, 0.9, 1, 1, 1.2, 1.2, 1.1],
  sick: [1.3, 1.1, 0.9, 0.8, 0.8, 1, 1.4, 1.5, 1.2, 0.9, 0.9, 1.1],
  earned: [0.9, 0.7, 0.8, 1.1, 1.6, 1.3, 0.8, 0.8, 0.9, 1.5, 1.4, 1.6],
};
const MAX_MONTH_WEIGHT = 1.6;

interface Draft {
  employeeId: string;
  type: LeaveTypeId;
  from: ISODate;
  to: ISODate;
  halfDay: HalfDaySession | null;
  workingDates: ISODate[];
  days: number;
  status: LeaveStatus;
  reason: string;
  attachment: LeaveAttachment | null;
  appliedAt: Date;
  decidedAt: Date | null;
  decisionComment: string | null;
  cancelledAt: Date | null;
  cancelComment: string | null;
  approvedBeforeCancel: boolean;
}

type AppliedTiming = { leadDays: number; hour?: number } | { agoH: number };
type DecidedTiming = { afterH: number } | { agoH: number };

interface Script {
  emp: string;
  type: LeaveTypeId;
  /** Working-day offset of the start from the focus day (0 = today, or the next working day). */
  at: number;
  /** Working days. Ignored for half days. */
  n?: number;
  half?: HalfDaySession;
  status: LeaveStatus;
  reason: string;
  applied: AppliedTiming;
  decided?: DecidedTiming;
  comment?: string;
  cancel?: { afterH: number; comment: string; afterApproval?: boolean };
  attachment?: LeaveAttachment;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

function slug(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z\s]/g, '')
    .trim()
    .split(/\s+/)
    .join('.');
}

function buildEmployees(rng: Random): Employee[] {
  return PEOPLE.map(([id, name, designation, teamId, managerId, role, joinedOn, location], index) => ({
    id,
    code: `BL-${1001 + index}`,
    name,
    email: `${slug(name)}@${COMPANY.emailDomain}`,
    phone: `+91 9${randomInt(rng, 6, 9)}${randomInt(rng, 100, 999)} ${randomInt(rng, 10000, 99999)}`,
    designation,
    teamId,
    managerId,
    role,
    joinedOn,
    location,
  }));
}

export function createSeed(nowDate: Date): MockDb {
  const now = nowDate.getTime();
  const today = toISODate(nowDate);
  const year = yearOf(today);
  const rng = createRandom(0x1eafde5c);

  const holidays = buildHolidays([year - 1, year, year + 1]);
  const publicDates = publicHolidaySet(holidays);
  const focus = nextWorkingDay(today, publicDates);
  const W = (offset: number): ISODate => addWorkingDays(focus, offset, publicDates);

  const employees = buildEmployees(rng);
  const employeeById = new Map(employees.map((employee) => [employee.id, employee]));
  const policies = DEFAULT_POLICIES.map((policy) => ({ ...policy }));
  const demoIds = new Set(Object.values(DEMO_USERS));

  // ---- Opening balances for this year (the recorded year-end carry forward) ----
  const fixedCarry: Record<string, number> = { 'emp-001': 6, 'emp-002': 4, 'emp-007': 0, 'emp-016': 5 };
  const carryForward: CarryForwardRecord[] = [];
  for (const employee of employees) {
    for (const type of LEAVE_TYPES) {
      const days = type === 'earned' ? (fixedCarry[employee.id] ?? randomInt(rng, 0, 9)) : 0;
      carryForward.push({ employeeId: employee.id, year, type, days });
    }
  }

  // ---- HR adjustments (comp-offs) ----
  const adjustmentRows: BalanceAdjustment[] = [
    {
      id: 'adj-1',
      employeeId: 'emp-007',
      year,
      type: 'earned',
      delta: 2,
      note: 'Comp-off for the weekend production deployment',
      byId: DEMO_USERS.hr,
      at: new Date(now - 70 * 24 * HOUR).toISOString(),
    },
    {
      id: 'adj-2',
      employeeId: 'emp-015',
      year,
      type: 'casual',
      delta: 1,
      note: 'Comp-off for a client visit on a Saturday',
      byId: DEMO_USERS.hr,
      at: new Date(now - 30 * 24 * HOUR).toISOString(),
    },
  ];
  // An adjustment belongs to the year it was made in; early in January the older ones fall away.
  const adjustments = adjustmentRows.filter((adjustment) => Date.parse(adjustment.at) >= new Date(year, 0, 1).getTime());

  const entitled = (employeeId: string, y: number, type: LeaveTypeId): number => {
    const quota = policies.find((policy) => policy.type === type)?.yearlyQuota ?? 0;
    const carry = carryForward.find((c) => c.employeeId === employeeId && c.year === y && c.type === type)?.days ?? 0;
    const adjusted = adjustments
      .filter((a) => a.employeeId === employeeId && a.year === y && a.type === type)
      .reduce((sum, a) => sum + a.delta, 0);
    return quota + carry + adjusted;
  };

  // ---- Drafting with the same guarantees the app enforces ----
  const drafts: Draft[] = [];
  const usage = new Map<string, number>();
  const usageKey = (d: Pick<Draft, 'employeeId' | 'from' | 'type'>) => `${d.employeeId}|${yearOf(d.from)}|${d.type}`;

  function rangeFor(start: ISODate, workingDays: number): { from: ISODate; to: ISODate } {
    let from = nextWorkingDay(start, publicDates);
    let to = addWorkingDays(from, Math.max(0, workingDays - 1), publicDates);
    if (yearOf(from) !== yearOf(to)) {
      from = nextWorkingDay(`${yearOf(to)}-01-01`, publicDates);
      to = addWorkingDays(from, Math.max(0, workingDays - 1), publicDates);
    }
    return { from, to };
  }

  function tryAdd(draft: Draft): boolean {
    if (draft.workingDates.length === 0 || yearOf(draft.from) !== yearOf(draft.to)) return false;
    if (draft.status === 'pending' && draft.from < today) return false;
    const clashes = drafts.some((o) => o.employeeId === draft.employeeId && rangesOverlap(o.from, o.to, draft.from, draft.to));
    if (clashes) return false;
    const active = draft.status === 'approved' || draft.status === 'pending';
    if (active) {
      const used = usage.get(usageKey(draft)) ?? 0;
      if (used + draft.days > entitled(draft.employeeId, yearOf(draft.from), draft.type)) return false;
      usage.set(usageKey(draft), used + draft.days);
    }
    drafts.push(draft);
    return true;
  }

  function clampApplied(at: number): Date {
    return new Date(Math.min(at, now - 10 * MINUTE));
  }

  function clampDecided(at: number, applied: Date): Date {
    const min = applied.getTime() + 15 * MINUTE;
    const max = now - 2 * MINUTE;
    return new Date(Math.max(Math.min(at, max), Math.min(min, max), applied.getTime() + MINUTE));
  }

  function at(date: ISODate, hour: number, minute: number): number {
    const d = parseISODate(date);
    d.setHours(hour, minute, 0, 0);
    return d.getTime();
  }

  function makeDraft(
    employeeId: string,
    type: LeaveTypeId,
    range: { from: ISODate; to: ISODate },
    half: HalfDaySession | null,
    status: LeaveStatus,
    reason: string,
    attachment: LeaveAttachment | null,
  ): Draft {
    const workingDates = workingDatesBetween(range.from, range.to, holidays);
    return {
      employeeId,
      type,
      from: range.from,
      to: range.to,
      halfDay: half,
      workingDates,
      days: chargeableDays(workingDates, half),
      status,
      reason,
      attachment,
      appliedAt: new Date(now),
      decidedAt: null,
      decisionComment: null,
      cancelledAt: null,
      cancelComment: null,
      approvedBeforeCancel: false,
    };
  }

  function certificate(): LeaveAttachment {
    return { name: 'medical-certificate.pdf', size: randomInt(rng, 160_000, 420_000), mimeType: 'application/pdf' };
  }

  // ---- Hand-written scenarios for the demo accounts and the manager's queue ----
  const scripts: Script[] = [
    // Priya Sharma (Employee demo)
    { emp: 'emp-001', type: 'casual', at: -160, n: 1, status: 'approved', reason: "Cousin's wedding in Jaipur", applied: { leadDays: 9 }, decided: { afterH: 5 }, comment: 'Enjoy the wedding!' },
    { emp: 'emp-001', type: 'sick', at: -120, n: 2, status: 'approved', reason: 'Viral fever, doctor advised two days of rest', applied: { leadDays: 0, hour: 8 }, decided: { afterH: 2 }, comment: 'Take care and get well soon.', attachment: { name: 'medical-certificate.pdf', size: 248_312, mimeType: 'application/pdf' } },
    { emp: 'emp-001', type: 'earned', at: -75, n: 4, status: 'approved', reason: 'Family trip to Coorg', applied: { leadDays: 21 }, decided: { afterH: 20 }, comment: 'Have a great trip!' },
    { emp: 'emp-001', type: 'casual', at: -40, n: 1, status: 'rejected', reason: 'Personal errand', applied: { leadDays: 3 }, decided: { afterH: 6 }, comment: 'Sprint demo is that day. Could you pick another date?' },
    { emp: 'emp-001', type: 'casual', at: -25, n: 1, status: 'cancelled', reason: 'Bank and documentation work', applied: { leadDays: 4 }, decided: { afterH: 3 }, cancel: { afterH: 30, comment: 'Got it done over the weekend.', afterApproval: true } },
    { emp: 'emp-001', type: 'casual', at: -12, half: 'first', status: 'approved', reason: 'Passport appointment at the PSK', applied: { leadDays: 5 }, decided: { afterH: 2 }, comment: 'Approved.' },
    { emp: 'emp-001', type: 'casual', at: 6, n: 1, status: 'pending', reason: "Attending a friend's housewarming in Mysuru", applied: { agoH: 22 } },
    { emp: 'emp-001', type: 'earned', at: 14, n: 5, status: 'approved', reason: 'Year-end trip home to Lucknow', applied: { agoH: 74 }, decided: { agoH: 19 }, comment: 'Have a great trip! Please hand over the on-call rota.' },

    // Arjun Mehta (Manager demo) - approved by the CEO
    { emp: 'emp-002', type: 'earned', at: -130, n: 5, status: 'approved', reason: 'Summer vacation with family', applied: { leadDays: 30 }, decided: { afterH: 26 }, comment: 'Enjoy the break.' },
    { emp: 'emp-002', type: 'sick', at: -60, n: 1, status: 'approved', reason: 'Migraine', applied: { leadDays: 0, hour: 8 }, decided: { afterH: 3 }, comment: 'Get well soon!' },
    { emp: 'emp-002', type: 'casual', at: -20, n: 1, status: 'approved', reason: "Kid's school annual day", applied: { leadDays: 6 }, decided: { afterH: 4 } },
    { emp: 'emp-002', type: 'earned', at: 18, n: 3, status: 'pending', reason: 'Visiting parents in Indore', applied: { agoH: 50 } },

    // Kavya Nair (HR demo) - approved by the CEO
    { emp: 'emp-016', type: 'casual', at: -100, n: 2, status: 'approved', reason: 'Family function in Thrissur', applied: { leadDays: 8 }, decided: { afterH: 6 } },
    { emp: 'emp-016', type: 'earned', at: -45, n: 4, status: 'approved', reason: 'Family visit to Kochi', applied: { leadDays: 18 }, decided: { afterH: 22 }, comment: 'Have a lovely time.' },
    { emp: 'emp-016', type: 'sick', at: -8, n: 1, status: 'approved', reason: 'Throat infection', applied: { leadDays: 0, hour: 8 }, decided: { afterH: 2 } },
    { emp: 'emp-016', type: 'earned', at: 22, n: 2, status: 'approved', reason: 'Long weekend getaway', applied: { agoH: 120 }, decided: { agoH: 98 } },

    // Engineering: the manager's queue, with a clash and a low balance
    { emp: 'emp-005', type: 'casual', at: 0, n: 1, status: 'approved', reason: 'Vehicle registration at the RTO', applied: { agoH: 6 * 24 }, decided: { agoH: 5 * 24 }, comment: 'Approved.' },
    { emp: 'emp-004', type: 'sick', at: 0, n: 1, status: 'pending', reason: 'Down with a stomach bug since last night', applied: { agoH: 2 } },
    { emp: 'emp-006', type: 'earned', at: 4, n: 4, status: 'approved', reason: 'Trip to Goa with family', applied: { agoH: 12 * 24 }, decided: { agoH: 11 * 24 }, comment: 'Have a great trip!' },
    { emp: 'emp-003', type: 'casual', at: 5, n: 2, status: 'pending', reason: "Sister's engagement ceremony in Madurai", applied: { agoH: 26 } },
    { emp: 'emp-008', type: 'casual', at: 2, half: 'second', status: 'pending', reason: "Doctor's appointment in the afternoon", applied: { agoH: 3 } },
    { emp: 'emp-007', type: 'earned', at: -150, n: 6, status: 'approved', reason: 'Trip to Ladakh', applied: { leadDays: 32 }, decided: { afterH: 30 }, comment: 'Enjoy the mountains!' },
    { emp: 'emp-007', type: 'earned', at: -95, n: 5, status: 'approved', reason: 'Visiting my hometown', applied: { leadDays: 15 }, decided: { afterH: 9 } },
    { emp: 'emp-007', type: 'earned', at: -48, n: 2, status: 'approved', reason: 'Festival break at home', applied: { leadDays: 12 }, decided: { afterH: 5 } },
    { emp: 'emp-007', type: 'earned', at: 16, n: 5, status: 'pending', reason: 'Year-end break with family in Chennai', applied: { agoH: 40 } },

    // Elsewhere in the company
    { emp: 'emp-010', type: 'earned', at: -2, n: 5, status: 'approved', reason: 'Family function in Kolkata', applied: { agoH: 20 * 24 }, decided: { agoH: 19 * 24 }, comment: 'Have fun!' },
    { emp: 'emp-013', type: 'casual', at: 0, n: 1, status: 'approved', reason: 'Moving to a new flat', applied: { agoH: 4 * 24 }, decided: { agoH: 3 * 24 } },
    { emp: 'emp-017', type: 'casual', at: 9, n: 1, status: 'pending', reason: 'Personal work at the bank', applied: { agoH: 28 } },
    { emp: 'emp-018', type: 'earned', at: 25, n: 4, status: 'pending', reason: 'Family vacation in Kerala', applied: { agoH: 70 } },
    { emp: 'emp-011', type: 'casual', at: 3, n: 1, status: 'pending', reason: "Attending my cousin's graduation", applied: { agoH: 30 } },
    { emp: 'emp-014', type: 'earned', at: 11, n: 3, status: 'pending', reason: 'Short trip to Pondicherry', applied: { agoH: 54 } },
  ];

  for (const script of scripts) {
    const range = script.half ? rangeFor(W(script.at), 1) : rangeFor(W(script.at), script.n ?? 1);
    const draft = makeDraft(
      script.emp,
      script.type,
      range,
      script.half ?? null,
      script.status,
      script.reason,
      script.attachment ?? null,
    );
    draft.appliedAt = clampApplied(
      'agoH' in script.applied
        ? now - script.applied.agoH * HOUR
        : at(addDaysISO(draft.from, -script.applied.leadDays), script.applied.hour ?? 10, 20),
    );
    if (script.decided && script.status !== 'pending') {
      const decided = 'agoH' in script.decided ? now - script.decided.agoH * HOUR : draft.appliedAt.getTime() + script.decided.afterH * HOUR;
      draft.decidedAt = clampDecided(decided, draft.appliedAt);
      draft.decisionComment = script.status === 'cancelled' ? null : (script.comment ?? null);
    }
    if (script.status === 'cancelled' && script.cancel) {
      draft.approvedBeforeCancel = Boolean(script.cancel.afterApproval);
      const base = draft.decidedAt ?? draft.appliedAt;
      draft.cancelledAt = clampDecided(base.getTime() + script.cancel.afterH * HOUR, base);
      draft.cancelComment = script.cancel.comment;
      if (!draft.approvedBeforeCancel) draft.decidedAt = null;
    }
    tryAdd(draft);
  }

  // ---- Random history for everyone except the demo accounts ----
  const historyFrom = monthOf(today) >= 2 ? `${year}-01-02` : `${year - 1}-03-01`;
  const historyTo = addDaysISO(today, -1);
  const historyDays = historyTo >= historyFrom ? eachDateISO(historyFrom, historyTo).filter((d) => isWorkingDay(d, publicDates)) : [];
  const windowShare = Math.min(1, historyDays.length / 230);

  function weightedStart(type: LeaveTypeId, days: readonly ISODate[]): ISODate {
    for (let i = 0; i < 30; i += 1) {
      const candidate = pick(rng, days);
      if (rng() * MAX_MONTH_WEIGHT < MONTH_WEIGHTS[type][monthOf(candidate)]) return candidate;
    }
    return pick(rng, days);
  }

  function duration(type: LeaveTypeId): { n: number; half: HalfDaySession | null } {
    if (type === 'casual') {
      const roll = rng();
      if (roll < 0.12) return { n: 1, half: rng() < 0.5 ? 'first' : 'second' };
      return { n: roll < 0.78 ? 1 : 2, half: null };
    }
    if (type === 'sick') return { n: weightedPick(rng, [[1, 50], [2, 32], [3, 18]] as const), half: null };
    return { n: randomInt(rng, 3, 7), half: null };
  }

  if (historyDays.length > 0) {
    for (const employee of employees) {
      if (demoIds.has(employee.id)) continue;
      const types: (readonly [LeaveTypeId, number])[] =
        employee.id === 'emp-007' ? [['casual', 60], ['sick', 40]] : [['casual', 45], ['sick', 25], ['earned', 30]];
      const target = Math.max(1, Math.round(randomInt(rng, 4, 6) * windowShare));
      let made = 0;
      for (let attempt = 0; attempt < 120 && made < target; attempt += 1) {
        const type = weightedPick(rng, types);
        const { n, half } = duration(type);
        const range = rangeFor(weightedStart(type, historyDays), n);
        if (range.to > historyTo || range.from < historyFrom) continue;
        const status: LeaveStatus =
          type === 'sick'
            ? weightedPick(rng, [['approved', 92], ['rejected', 3], ['cancelled', 5]] as const)
            : weightedPick(rng, [['approved', 84], ['rejected', 8], ['cancelled', 8]] as const);
        const attachment = type === 'sick' && n >= 2 && rng() < 0.6 ? certificate() : null;
        const draft = makeDraft(employee.id, type, range, half, status, pick(rng, REASONS[type]), attachment);

        const lead = type === 'sick' ? 0 : type === 'earned' ? randomInt(rng, 10, 35) : half ? randomInt(rng, 1, 4) : randomInt(rng, 1, 7);
        draft.appliedAt = clampApplied(
          at(addDaysISO(draft.from, -lead), type === 'sick' ? 8 : randomInt(rng, 9, 17), randomInt(rng, 0, 59)),
        );
        if (status === 'approved' || status === 'rejected' || (status === 'cancelled' && rng() < 0.5)) {
          const delay = type === 'sick' ? randomInt(rng, 1, 6) : randomInt(rng, 2, 28);
          draft.decidedAt = clampDecided(draft.appliedAt.getTime() + delay * HOUR + randomInt(rng, 0, 50) * MINUTE, draft.appliedAt);
          if (status === 'approved' && rng() < 0.45) draft.decisionComment = pick(rng, APPROVAL_COMMENTS[type]);
          if (status === 'rejected') draft.decisionComment = pick(rng, REJECTION_COMMENTS);
        }
        if (status === 'cancelled') {
          draft.approvedBeforeCancel = draft.decidedAt !== null;
          const base = draft.decidedAt ?? draft.appliedAt;
          const latest = Math.max(base.getTime() + 30 * MINUTE, at(draft.from, 8, 0));
          draft.cancelledAt = clampDecided(Math.min(base.getTime() + randomInt(rng, 2, 40) * HOUR, latest), base);
          draft.cancelComment = pick(rng, CANCEL_COMMENTS);
          if (!draft.approvedBeforeCancel) draft.decidedAt = null;
        }
        if (tryAdd(draft)) made += 1;
      }
    }
  }

  // ---- A few planned leaves in the coming weeks ----
  const futureFrom = addDaysISO(today, 1);
  const futureTo = addDaysISO(today, 55);
  const futureDays = eachDateISO(futureFrom, futureTo).filter((d) => isWorkingDay(d, publicDates));
  for (const employee of employees) {
    if (demoIds.has(employee.id) || rng() > 0.55) continue;
    const type = weightedPick(rng, [['casual', 50], ['earned', 50]] as const);
    if (employee.id === 'emp-007' && type === 'earned') continue;
    const { n, half } = duration(type);
    const range = rangeFor(pick(rng, futureDays), Math.min(n, 5));
    // Keep the manager demo's queue to the scripted requests: Engineering plans are already approved.
    const status: LeaveStatus =
      employee.teamId === 'team-eng' ? 'approved' : weightedPick(rng, [['approved', 70], ['pending', 30]] as const);
    const draft = makeDraft(employee.id, type, range, half, status, pick(rng, REASONS[type]), null);
    const appliedAgo = randomInt(rng, 20, 240);
    draft.appliedAt = clampApplied(now - appliedAgo * HOUR);
    if (status === 'approved') {
      draft.decidedAt = clampDecided(now - randomInt(rng, 1, Math.max(2, appliedAgo - 2)) * HOUR, draft.appliedAt);
      if (rng() < 0.4) draft.decisionComment = pick(rng, APPROVAL_COMMENTS[type]);
    }
    tryAdd(draft);
  }

  // ---- Materialise: ids in the order requests were made, timelines, notifications ----
  drafts.sort((a, b) => a.appliedAt.getTime() - b.appliedAt.getTime() || a.employeeId.localeCompare(b.employeeId));

  let eventCounter = 0;
  const nextEvent = () => `evt-${++eventCounter}`;
  const leaves: LeaveRequest[] = drafts.map((draft, index) => {
    const employee = employeeById.get(draft.employeeId) as Employee;
    const approverId = approverIdFor(employee, employees);
    const timeline: TimelineEvent[] = [
      { id: nextEvent(), at: draft.appliedAt.toISOString(), actorId: draft.employeeId, action: 'applied', comment: null },
    ];
    let decidedBy: string | null = null;
    if (draft.decidedAt && approverId) {
      const action = draft.status === 'rejected' ? 'rejected' : 'approved';
      timeline.push({ id: nextEvent(), at: draft.decidedAt.toISOString(), actorId: approverId, action, comment: draft.decisionComment });
      decidedBy = approverId;
    }
    if (draft.status === 'cancelled' && draft.cancelledAt) {
      timeline.push({
        id: nextEvent(),
        at: draft.cancelledAt.toISOString(),
        actorId: draft.employeeId,
        action: 'cancelled',
        comment: draft.cancelComment,
      });
    }
    return {
      id: `LV-${1001 + index}`,
      employeeId: draft.employeeId,
      type: draft.type,
      from: draft.from,
      to: draft.to,
      halfDay: draft.halfDay,
      workingDates: draft.workingDates,
      days: draft.days,
      reason: draft.reason,
      attachment: draft.attachment,
      status: draft.status,
      appliedAt: draft.appliedAt.toISOString(),
      approverId,
      decidedBy,
      decidedAt: draft.decidedAt ? draft.decidedAt.toISOString() : null,
      decisionComment: draft.decidedAt ? draft.decisionComment : null,
      timeline,
    };
  });

  const notifications = buildNotifications(leaves, adjustments, employeeById, now);

  return {
    schemaVersion: SCHEMA_VERSION,
    seededOn: today,
    teams: TEAMS.map((team) => ({ ...team })),
    employees,
    holidays,
    policies,
    leaves,
    carryForward,
    adjustments,
    notifications,
    counters: {
      leave: 1000 + leaves.length,
      event: eventCounter,
      notification: notifications.length,
      holiday: holidays.length,
      adjustment: adjustments.length,
    },
  };
}

/** Notifications for everything that happened in the last 30 days; older ones are read, recent ones not. */
function buildNotifications(
  leaves: readonly LeaveRequest[],
  adjustments: readonly BalanceAdjustment[],
  employeeById: ReadonlyMap<string, Employee>,
  now: number,
): AppNotification[] {
  const since = now - 30 * 24 * HOUR;
  const unreadAfter = now - 3 * 24 * HOUR;
  const items: Omit<AppNotification, 'id'>[] = [];
  const name = (id: string | null) => (id ? (employeeById.get(id)?.name ?? 'Someone') : 'Someone');
  const push = (
    recipientId: string | null,
    kind: NotificationKind,
    text: NotificationText,
    leaveId: string | null,
    actorId: string | null,
    createdAt: string,
    read: boolean,
  ) => {
    if (!recipientId || Date.parse(createdAt) < since) return;
    const subjectId = leaveId ? (leaves.find((leave) => leave.id === leaveId)?.employeeId ?? null) : recipientId;
    items.push({ recipientId, kind, title: text.title, message: text.message, leaveId, actorId, subjectId, createdAt, read });
  };

  for (const leave of leaves) {
    const wasApproved = leave.timeline.some((event) => event.action === 'approved');
    for (const event of leave.timeline) {
      const recent = Date.parse(event.at) >= unreadAfter;
      if (event.action === 'applied') {
        push(
          leave.approverId,
          'leave_requested',
          requestedText(name(leave.employeeId), leave),
          leave.id,
          leave.employeeId,
          event.at,
          leave.status !== 'pending' || !recent,
        );
      } else if (event.action === 'approved' || event.action === 'rejected') {
        push(
          leave.employeeId,
          event.action === 'approved' ? 'leave_approved' : 'leave_rejected',
          decisionText(event.action, name(event.actorId), leave, event.comment),
          leave.id,
          event.actorId,
          event.at,
          !recent,
        );
      } else if (event.action === 'cancelled') {
        push(
          leave.approverId,
          'leave_cancelled',
          cancelledText(name(leave.employeeId), leave, wasApproved),
          leave.id,
          leave.employeeId,
          event.at,
          !recent,
        );
      }
    }
  }

  for (const adjustment of adjustments) {
    push(
      adjustment.employeeId,
      'balance_adjusted',
      adjustedText(adjustment.delta, adjustment.type, adjustment.note),
      null,
      adjustment.byId,
      adjustment.at,
      true,
    );
  }

  items.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  return items.map((item, index) => ({ id: `ntf-${index + 1}`, ...item }));
}
