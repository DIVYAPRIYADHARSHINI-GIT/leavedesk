import type { ReactNode } from 'react';
import { CircleCheck, CircleDashed, CircleX, Clock } from 'lucide-react';
import type { HalfDaySession, LeaveStatus, LeaveTypeId } from '../../types';
import { cx } from '../../lib/cx';
import { STATUS_TONES, TYPE_TONES } from '../../lib/colors';
import { HALF_DAY_META, LEAVE_TYPE_META, STATUS_META } from '../../lib/leaveMeta';

const chipBase = 'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset';

export interface BadgeProps {
  children: ReactNode;
  tone?: 'neutral' | 'brand' | 'warning' | 'success' | 'danger' | 'info';
  className?: string;
  icon?: ReactNode;
}

const tones: Record<NonNullable<BadgeProps['tone']>, string> = {
  neutral: 'bg-surface-2 text-ink-muted ring-line-strong/60',
  brand: 'bg-brand-50 text-brand-800 ring-brand-600/20 dark:bg-brand-400/10 dark:text-brand-200 dark:ring-brand-400/25',
  warning: STATUS_TONES.pending.chip,
  success: STATUS_TONES.approved.chip,
  danger: STATUS_TONES.rejected.chip,
  info: 'bg-sky-50 text-sky-800 ring-sky-600/20 dark:bg-sky-400/10 dark:text-sky-200 dark:ring-sky-400/25',
};

export function Badge({ children, tone = 'neutral', className, icon }: BadgeProps) {
  return (
    <span className={cx(chipBase, tones[tone], className)}>
      {icon}
      {children}
    </span>
  );
}

const STATUS_ICONS: Record<LeaveStatus, typeof Clock> = {
  pending: Clock,
  approved: CircleCheck,
  rejected: CircleX,
  cancelled: CircleDashed,
};

/** Status chip: colour + icon + text, so status never relies on colour alone. */
export function StatusBadge({ status, className }: { status: LeaveStatus; className?: string }) {
  const Icon = STATUS_ICONS[status];
  return (
    <span className={cx(chipBase, STATUS_TONES[status].chip, className)}>
      <Icon className="size-3.5" aria-hidden="true" />
      {STATUS_META[status].label}
    </span>
  );
}

export function TypeBadge({ type, className, short = false }: { type: LeaveTypeId; className?: string; short?: boolean }) {
  return (
    <span className={cx(chipBase, TYPE_TONES[type].chip, className)}>
      <span className={cx('size-1.5 rounded-full', TYPE_TONES[type].dot)} aria-hidden="true" />
      {short ? LEAVE_TYPE_META[type].short : LEAVE_TYPE_META[type].label}
    </span>
  );
}

export function HalfDayBadge({ session }: { session: HalfDaySession }) {
  return (
    <Badge tone="neutral" className="text-[11px]">
      {HALF_DAY_META[session].label}
    </Badge>
  );
}

export function TypeDot({ type, className }: { type: LeaveTypeId; className?: string }) {
  return <span className={cx('inline-block size-2.5 shrink-0 rounded-full', TYPE_TONES[type].dot, className)} aria-hidden="true" />;
}
