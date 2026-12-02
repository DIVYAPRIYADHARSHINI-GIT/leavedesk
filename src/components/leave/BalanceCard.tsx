import { Briefcase, Coffee, Stethoscope } from 'lucide-react';
import type { LeaveBalance, LeaveTypeId } from '../../types';
import { availableShare } from '../../lib/balances';
import { cx } from '../../lib/cx';
import { TYPE_TONES } from '../../lib/colors';
import { formatNumber } from '../../lib/format';
import { LEAVE_TYPE_META } from '../../lib/leaveMeta';
import { ProgressRing } from '../ui/ProgressRing';

export const TYPE_ICONS: Record<LeaveTypeId, typeof Coffee> = { casual: Coffee, sick: Stethoscope, earned: Briefcase };

const ARC: Record<LeaveTypeId, string> = {
  casual: 'stroke-sky-500 dark:stroke-sky-400',
  sick: 'stroke-rose-500 dark:stroke-rose-400',
  earned: 'stroke-violet-500 dark:stroke-violet-400',
};

export function BalanceCard({ balance }: { balance: LeaveBalance }) {
  const meta = LEAVE_TYPE_META[balance.type];
  const Icon = TYPE_ICONS[balance.type];
  const low = balance.available <= Math.max(1, balance.entitled * 0.15);
  return (
    <article
      className="flex items-center gap-5 rounded-2xl border border-line bg-surface p-5 shadow-card transition-shadow duration-200 hover:shadow-card-hover"
      data-testid={`balance-${balance.type}`}
    >
      <ProgressRing
        value={availableShare(balance)}
        arcClass={ARC[balance.type]}
        label={`${meta.label}: ${formatNumber(balance.available)} of ${formatNumber(balance.entitled)} days available`}
      >
        <span>
          <span className="block text-2xl font-semibold leading-none tracking-tight text-ink tabular" data-testid={`balance-${balance.type}-available`}>
            {formatNumber(balance.available)}
          </span>
          <span className="mt-1 block text-[11px] font-medium text-ink-muted">of {formatNumber(balance.entitled)}</span>
        </span>
      </ProgressRing>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className={cx('grid size-7 place-items-center rounded-lg', TYPE_TONES[balance.type].tile)}>
            <Icon className="size-4" aria-hidden="true" />
          </span>
          <h3 className="text-[15px] font-semibold text-ink">{meta.label}</h3>
        </div>
        <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
          <div className="rounded-lg bg-surface-2 px-1.5 py-1.5">
            <dt className="text-[11px] text-ink-muted">Used</dt>
            <dd className="text-sm font-semibold text-ink tabular">{formatNumber(balance.used)}</dd>
          </div>
          <div className="rounded-lg bg-surface-2 px-1.5 py-1.5">
            <dt className="text-[11px] text-ink-muted">Pending</dt>
            <dd className="text-sm font-semibold text-ink tabular">{formatNumber(balance.pending)}</dd>
          </div>
          <div className="rounded-lg bg-surface-2 px-1.5 py-1.5">
            <dt className="text-[11px] text-ink-muted">Carried</dt>
            <dd className="text-sm font-semibold text-ink tabular">{formatNumber(balance.carriedForward)}</dd>
          </div>
        </dl>
        {low && (
          <p className="mt-2 text-xs font-medium text-amber-800 dark:text-amber-300">
            {balance.available <= 0 ? 'No days left this year' : 'Running low'}
          </p>
        )}
      </div>
    </article>
  );
}
