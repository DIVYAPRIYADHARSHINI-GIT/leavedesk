import type { HalfDaySession, HolidayKind, LeaveStatus, LeaveTypeId, Role } from '../types';

export const LEAVE_TYPE_META: Record<LeaveTypeId, { label: string; short: string; description: string }> = {
  casual: {
    label: 'Casual leave',
    short: 'Casual',
    description: 'Short, planned time off for personal errands and family events.',
  },
  sick: {
    label: 'Sick leave',
    short: 'Sick',
    description: 'When you or a dependent are unwell. A certificate helps for longer absences.',
  },
  earned: {
    label: 'Earned leave',
    short: 'Earned',
    description: 'Planned vacations. Unused days can be carried into next year.',
  },
};

export const STATUS_META: Record<LeaveStatus, { label: string }> = {
  pending: { label: 'Pending' },
  approved: { label: 'Approved' },
  rejected: { label: 'Rejected' },
  cancelled: { label: 'Cancelled' },
};

export const HALF_DAY_META: Record<HalfDaySession, { label: string; hours: string }> = {
  first: { label: 'First half', hours: '9:30 am – 1:30 pm' },
  second: { label: 'Second half', hours: '2:00 pm – 6:30 pm' },
};

export const HOLIDAY_KIND_META: Record<HolidayKind, { label: string; description: string }> = {
  public: { label: 'Public holiday', description: 'Office closed. Not counted as a leave day.' },
  optional: { label: 'Optional holiday', description: 'Restricted holiday. A normal working day unless you take leave.' },
};

export const ROLE_META: Record<Role, { label: string; short: string }> = {
  employee: { label: 'Employee', short: 'Employee' },
  manager: { label: 'Manager', short: 'Manager' },
  hr: { label: 'HR / Admin', short: 'HR' },
};
