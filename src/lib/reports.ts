// Report aggregation. Days are counted per working date, so a leave that spans two months is split
// between them, and a half day counts as 0.5. Only approved leave counts as "days taken"; every status
// counts towards the request totals and approval rate.

import type {
  Employee,
  EmployeeSummaryRow,
  LeaveRequest,
  LeaveSummaryReport,
  LeaveTypeId,
  MonthlySummaryRow,
  Team,
} from '../types';
import { LEAVE_TYPES } from '../types';
import { monthOf, yearOf } from './dates';

export const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
export const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

export interface ReportInput {
  year: number;
  leaves: readonly LeaveRequest[];
  employees: readonly Employee[];
  teams: readonly Team[];
  teamId?: string;
  type?: LeaveTypeId;
  generatedAt: string;
}

export function zeroByType(): Record<LeaveTypeId, number> {
  return { casual: 0, sick: 0, earned: 0 };
}

/** Days charged per working date: 1, or 0.5 for a half day. */
export function perDateWeight(leave: Pick<LeaveRequest, 'days' | 'workingDates'>): number {
  return leave.workingDates.length > 0 ? leave.days / leave.workingDates.length : 0;
}

function touchesYear(leave: LeaveRequest, year: number): boolean {
  return leave.workingDates.some((date) => yearOf(date) === year);
}

export function buildLeaveSummary(input: ReportInput): LeaveSummaryReport {
  const { year } = input;
  const teamById = new Map(input.teams.map((team) => [team.id, team]));
  const scopedEmployees = input.employees.filter((employee) => !input.teamId || employee.teamId === input.teamId);
  const scopedIds = new Set(scopedEmployees.map((employee) => employee.id));
  const leaves = input.leaves.filter(
    (leave) => scopedIds.has(leave.employeeId) && (!input.type || leave.type === input.type) && touchesYear(leave, year),
  );

  const months: MonthlySummaryRow[] = MONTH_LABELS.map((label, month) => ({
    month,
    label,
    days: zeroByType(),
    totalDays: 0,
    requests: 0,
    people: 0,
  }));
  const monthPeople = months.map(() => new Set<string>());
  const monthRequests = months.map(() => new Set<string>());

  const byType = new Map(LEAVE_TYPES.map((type) => [type, { type, days: 0, requests: 0 }]));
  const employeeRows = new Map<string, EmployeeSummaryRow>(
    scopedEmployees.map((employee) => [
      employee.id,
      {
        employeeId: employee.id,
        name: employee.name,
        teamName: teamById.get(employee.teamId)?.name ?? '—',
        days: zeroByType(),
        totalDays: 0,
        requests: 0,
      },
    ]),
  );
  const teamDays = new Map<string, number>();

  let approvedDays = 0;
  for (const leave of leaves) {
    const row = employeeRows.get(leave.employeeId);
    if (row) row.requests += 1;
    if (leave.status !== 'approved') continue;

    const weight = perDateWeight(leave);
    let daysThisYear = 0;
    for (const date of leave.workingDates) {
      if (yearOf(date) !== year) continue;
      const month = monthOf(date);
      months[month].days[leave.type] += weight;
      months[month].totalDays += weight;
      monthPeople[month].add(leave.employeeId);
      monthRequests[month].add(leave.id);
      daysThisYear += weight;
    }
    approvedDays += daysThisYear;

    const typeRow = byType.get(leave.type);
    if (typeRow) {
      typeRow.days += daysThisYear;
      typeRow.requests += 1;
    }
    if (row) {
      row.days[leave.type] += daysThisYear;
      row.totalDays += daysThisYear;
    }
    const employee = input.employees.find((e) => e.id === leave.employeeId);
    if (employee) teamDays.set(employee.teamId, (teamDays.get(employee.teamId) ?? 0) + daysThisYear);
  }

  months.forEach((month, index) => {
    month.people = monthPeople[index].size;
    month.requests = monthRequests[index].size;
  });

  const scopedTeams = input.teams.filter((team) => !input.teamId || team.id === input.teamId);
  const byTeam = scopedTeams.map((team) => ({
    teamId: team.id,
    name: team.name,
    days: teamDays.get(team.id) ?? 0,
    headcount: scopedEmployees.filter((employee) => employee.teamId === team.id).length,
  }));

  const decided = leaves.filter((leave) => leave.status === 'approved' || leave.status === 'rejected');
  const approvedCount = decided.filter((leave) => leave.status === 'approved').length;
  const decisionHours = decided
    .filter((leave) => leave.decidedAt)
    .map((leave) => (Date.parse(leave.decidedAt as string) - Date.parse(leave.appliedAt)) / 3_600_000)
    .filter((hours) => Number.isFinite(hours) && hours >= 0);

  const headcount = scopedEmployees.length;
  return {
    year,
    generatedAt: input.generatedAt,
    months,
    byType: [...byType.values()],
    byTeam,
    byEmployee: [...employeeRows.values()].sort((a, b) => b.totalDays - a.totalDays || a.name.localeCompare(b.name)),
    kpis: {
      approvedDays,
      requests: leaves.length,
      approvalRate: decided.length > 0 ? approvedCount / decided.length : null,
      avgDecisionHours:
        decisionHours.length > 0 ? decisionHours.reduce((sum, hours) => sum + hours, 0) / decisionHours.length : null,
      avgDaysPerEmployee: headcount > 0 ? approvedDays / headcount : 0,
      pending: leaves.filter((leave) => leave.status === 'pending').length,
      headcount,
    },
  };
}
