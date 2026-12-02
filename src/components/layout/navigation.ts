import {
  CalendarDays,
  CalendarPlus,
  ChartColumn,
  ListChecks,
  LayoutDashboard,
  PartyPopper,
  SquareCheckBig,
  Users,
  type LucideIcon,
} from 'lucide-react';
import type { Role } from '../../types';

export interface NavItem {
  to: string;
  label: string;
  /** Shorter label for the mobile bottom bar. */
  short?: string;
  icon: LucideIcon;
  roles: Role[];
  /** Shown in the mobile bottom bar (max 5 per role). */
  mobile?: boolean;
  badge?: 'approvals';
}

export const NAV_ITEMS: NavItem[] = [
  { to: '/dashboard', label: 'Dashboard', short: 'Home', icon: LayoutDashboard, roles: ['employee', 'manager', 'hr'], mobile: true },
  { to: '/apply', label: 'Apply leave', short: 'Apply', icon: CalendarPlus, roles: ['employee', 'manager', 'hr'], mobile: true },
  { to: '/my-leaves', label: 'My leaves', short: 'Leaves', icon: ListChecks, roles: ['employee', 'manager', 'hr'], mobile: true },
  {
    to: '/approvals',
    label: 'Approvals',
    icon: SquareCheckBig,
    roles: ['manager', 'hr'],
    mobile: true,
    badge: 'approvals',
  },
  { to: '/calendar', label: 'Team calendar', short: 'Calendar', icon: CalendarDays, roles: ['employee', 'manager', 'hr'], mobile: true },
  { to: '/holidays', label: 'Holidays', icon: PartyPopper, roles: ['employee', 'manager', 'hr'] },
  { to: '/employees', label: 'Employees & balances', short: 'People', icon: Users, roles: ['hr'] },
  { to: '/reports', label: 'Reports', icon: ChartColumn, roles: ['hr'] },
];

export function navFor(role: Role): NavItem[] {
  return NAV_ITEMS.filter((item) => item.roles.includes(role));
}

/** Up to five tabs for the mobile bottom bar; the rest live in the "More" sheet. */
export function mobileNavFor(role: Role): { tabs: NavItem[]; more: NavItem[] } {
  const items = navFor(role);
  const preferred = items.filter((item) => item.mobile);
  const tabs = preferred.slice(0, 4);
  const more = items.filter((item) => !tabs.includes(item));
  return { tabs, more };
}
