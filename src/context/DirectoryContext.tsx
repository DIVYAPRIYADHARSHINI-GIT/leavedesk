// Employees and teams, loaded once after sign-in and refreshed with every other query. Most screens
// need to turn an employee id into a name, so this saves each page its own lookup request.

import { createContext, useContext, useMemo, type ReactNode } from 'react';
import type { Employee, Team } from '../types';
import { api } from '../services';
import { useApi } from '../hooks/useApi';

interface DirectoryValue {
  employees: Employee[];
  teams: Team[];
  employeeById: Map<string, Employee>;
  teamById: Map<string, Team>;
  ready: boolean;
  nameOf: (id: string | null | undefined) => string;
}

const DirectoryContext = createContext<DirectoryValue | null>(null);

export function DirectoryProvider({ children }: { children: ReactNode }) {
  const people = useApi(() => api.directory.listEmployees(), []);
  const groups = useApi(() => api.directory.listTeams(), []);

  const value = useMemo<DirectoryValue>(() => {
    const employees = people.data ?? [];
    const teams = groups.data ?? [];
    const employeeById = new Map(employees.map((employee) => [employee.id, employee]));
    const teamById = new Map(teams.map((team) => [team.id, team]));
    return {
      employees,
      teams,
      employeeById,
      teamById,
      ready: people.data !== undefined && groups.data !== undefined,
      nameOf: (id) => (id ? (employeeById.get(id)?.name ?? 'Unknown') : '—'),
    };
  }, [people.data, groups.data]);

  return <DirectoryContext.Provider value={value}>{children}</DirectoryContext.Provider>;
}

export function useDirectory(): DirectoryValue {
  const value = useContext(DirectoryContext);
  if (!value) throw new Error('useDirectory must be used inside DirectoryProvider');
  return value;
}
