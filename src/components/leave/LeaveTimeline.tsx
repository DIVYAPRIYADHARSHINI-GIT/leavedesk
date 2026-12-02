import { CircleCheck, CircleDashed, CircleX, Clock, Send } from 'lucide-react';
import type { LeaveRequest, TimelineAction } from '../../types';
import { useDirectory } from '../../context/DirectoryContext';
import { cx } from '../../lib/cx';
import { formatDateTime, formatRelative } from '../../lib/dates';

const ACTIONS: Record<TimelineAction, { label: string; icon: typeof Send; tone: string }> = {
  applied: { label: 'Requested', icon: Send, tone: 'bg-brand-50 text-brand-700 ring-brand-200 dark:bg-brand-400/10 dark:text-brand-200 dark:ring-brand-400/30' },
  approved: { label: 'Approved', icon: CircleCheck, tone: 'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-400/10 dark:text-emerald-300 dark:ring-emerald-400/30' },
  rejected: { label: 'Declined', icon: CircleX, tone: 'bg-red-50 text-red-700 ring-red-200 dark:bg-red-400/10 dark:text-red-300 dark:ring-red-400/30' },
  cancelled: { label: 'Cancelled', icon: CircleDashed, tone: 'bg-slate-100 text-slate-700 ring-slate-200 dark:bg-slate-400/10 dark:text-slate-300 dark:ring-slate-400/30' },
};

/** The approval timeline: every step so far, plus the pending step when a decision is still due. */
export function LeaveTimeline({ request }: { request: LeaveRequest }) {
  const { nameOf } = useDirectory();
  const steps = [...request.timeline].sort((a, b) => a.at.localeCompare(b.at));

  return (
    <ol className="relative" aria-label="Approval timeline" data-testid="approval-timeline">
      {steps.map((event, index) => {
        const meta = ACTIONS[event.action];
        const Icon = meta.icon;
        const last = index === steps.length - 1 && request.status !== 'pending';
        const label =
          event.action === 'cancelled' && event.actorId !== request.employeeId ? 'Cancelled by the system' : meta.label;
        return (
          <li key={event.id} className="relative flex gap-3 pb-6 last:pb-0">
            {!last && <span className="absolute left-[15px] top-8 h-[calc(100%-2rem)] w-px bg-line-strong" aria-hidden="true" />}
            <span className={cx('relative z-10 grid size-8 shrink-0 place-items-center rounded-full ring-1', meta.tone)}>
              <Icon className="size-4" aria-hidden="true" />
            </span>
            <div className="min-w-0 pt-1">
              <p className="text-sm text-ink">
                <span className="font-semibold">{label}</span>
                {event.action !== 'cancelled' || event.actorId === request.employeeId ? (
                  <span className="text-ink-muted"> by {nameOf(event.actorId)}</span>
                ) : null}
              </p>
              <p className="mt-0.5 text-xs text-ink-subtle">
                <time dateTime={event.at} title={formatDateTime(event.at)}>
                  {formatDateTime(event.at)}
                </time>
                <span aria-hidden="true"> · </span>
                {formatRelative(event.at)}
              </p>
              {event.comment && (
                <blockquote className="mt-2 rounded-lg bg-surface-2 px-3 py-2 text-sm text-ink-muted ring-1 ring-line">
                  “{event.comment}”
                </blockquote>
              )}
            </div>
          </li>
        );
      })}
      {request.status === 'pending' && (
        <li className="relative flex gap-3">
          <span className="relative z-10 grid size-8 shrink-0 place-items-center rounded-full bg-amber-50 text-amber-700 ring-1 ring-amber-200 dark:bg-amber-400/10 dark:text-amber-300 dark:ring-amber-400/30">
            <Clock className="size-4" aria-hidden="true" />
          </span>
          <div className="min-w-0 pt-1">
            <p className="text-sm font-semibold text-ink">Waiting for approval</p>
            <p className="mt-0.5 text-xs text-ink-subtle">
              {request.approverId ? `With ${nameOf(request.approverId)}` : 'With HR'}
            </p>
          </div>
        </li>
      )}
    </ol>
  );
}
