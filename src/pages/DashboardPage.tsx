import { useSession } from '../context/AuthContext';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { EmployeeDashboard } from './dashboard/EmployeeDashboard';
import { HrDashboard } from './dashboard/HrDashboard';
import { ManagerDashboard } from './dashboard/ManagerDashboard';

export function DashboardPage() {
  useDocumentTitle('Dashboard');
  const { role } = useSession();
  if (role === 'hr') return <HrDashboard />;
  if (role === 'manager') return <ManagerDashboard />;
  return <EmployeeDashboard />;
}
