import { ChevronRight } from 'lucide-react';
import type { LeaveRequest } from '../../types';
import { cx } from '../../lib/cx';
import { TYPE_TONES } from '../../lib/colors';
import { formatDate, formatShortRange, relativeDayLabel } from '../../lib/dates';
import { LEAVE_TYPE_META } from '../../lib/leaveMeta';
import { describeDays } from '../../lib/leaveRules';
import { StatusBadge } from '../ui/Badge';
import { TYPE_ICONS } from './BalanceCard';

/** A compact, clickable row for a leave request, used in dashboard lists. */
export function LeaveListItem({
  request,
  onOpen,
  today,
  showRelative = false,
}: {
  request: LeaveRequest;
  onOpen: (request: LeaveRequest) => void;
  today: string;
  showRelative?: boolean;
}) {
  const Icon = TYPE_ICONS[request.type];
  const starts = request.from > today;
  const ongoing = request.from <= today && request.to >= today;
  return (
    <button
      type="button"
      onClick={() => onOpen(request)}
      className="group flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left transition-colors hover:bg-surface-2"
      data-testid="leave-list-item"
    >
      <span className={cx('grid size-10 shrink-0 place-items-center rounded-xl', TYPE_TONES[request.type].tile)}>
        <Icon className="size-5" aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold text-ink">{formatShortRange(request.from, request.to)}</span>
        <span className="block truncate text-xs text-ink-muted">
          {LEAVE_TYPE_META[request.type].label} · {describeDays(request.days)}
          {showRelative && (ongoing ? ' · On now' : starts ? ` · ${relativeDayLabel(request.from, today)}` : '')}
        </span>
      </span>
      <StatusBadge status={request.status} />
      <ChevronRight className="size-4 shrink-0 text-ink-subtle transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
      <span className="sr-only">, applied {formatDate(request.appliedAt.slice(0, 10))}. Open details.</span>
    </button>
  );
}
