// Reporting-line helpers shared by the mock backend and the seed data.

import type { Employee } from '../types';

/** Who approves this person's leave: their manager, or HR when they have no manager (e.g. the CEO). */
export function approverIdFor(employee: Employee, employees: readonly Employee[]): string | null {
  if (employee.managerId) return employee.managerId;
  const hr = employees.find((candidate) => candidate.role === 'hr' && candidate.id !== employee.id);
  return hr?.id ?? null;
}

export function directReports(managerId: string, employees: readonly Employee[]): Employee[] {
  return employees.filter((employee) => employee.managerId === managerId);
}

export function teammatesOf(employee: Employee, employees: readonly Employee[]): Employee[] {
  return employees.filter((candidate) => candidate.teamId === employee.teamId && candidate.id !== employee.id);
}
