import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { ArrowUpRight } from 'lucide-react';
import { cx } from '../../lib/cx';

export interface StatCardProps {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  icon: ReactNode;
  iconClass?: string;
  /** Makes the whole card a link; its accessible name is the card's own visible text. */
  to?: string;
  testId?: string;
}

export function StatCard({ label, value, hint, icon, iconClass, to, testId }: StatCardProps) {
  const body = (
    <>
      <div className="flex items-start justify-between gap-3">
        <span
          className={cx(
            'grid size-10 place-items-center rounded-xl',
            iconClass ?? 'bg-brand-50 text-brand-700 dark:bg-brand-400/10 dark:text-brand-200',
          )}
        >
          {icon}
        </span>
        {to && (
          <ArrowUpRight
            className="size-4 text-ink-subtle transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-ink"
            aria-hidden="true"
          />
        )}
      </div>
      <p className="mt-3 text-[13px] font-medium text-ink-muted sm:mt-4 sm:text-sm">{label}</p>
      <p className="mt-1 text-2xl font-semibold tracking-tight text-ink tabular sm:text-3xl" data-testid={testId ? `${testId}-value` : undefined}>
        {value}
      </p>
      {hint && <p className="mt-1.5 text-xs text-ink-muted">{hint}</p>}
    </>
  );
  const shell = 'group block min-w-0 rounded-2xl border border-line bg-surface p-4 shadow-card transition-shadow duration-200 sm:p-5';
  if (to) {
    return (
      <Link to={to} className={cx(shell, 'hover:shadow-card-hover')} data-testid={testId}>
        {body}
      </Link>
    );
  }
  return (
    <div className={shell} data-testid={testId}>
      {body}
    </div>
  );
}
