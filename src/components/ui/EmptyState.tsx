import type { ReactNode } from 'react';
import { cx } from '../../lib/cx';

export interface EmptyStateProps {
  icon?: ReactNode;
  /** A small inline illustration instead of an icon. */
  illustration?: ReactNode;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
  compact?: boolean;
}

export function EmptyState({ icon, illustration, title, description, action, className, compact = false }: EmptyStateProps) {
  return (
    <div
      className={cx('flex flex-col items-center justify-center text-center', compact ? 'px-4 py-8' : 'px-6 py-14', className)}
      data-testid="empty-state"
    >
      {illustration ??
        (icon && (
          <span className="mb-4 grid size-12 place-items-center rounded-2xl bg-surface-2 text-ink-subtle ring-1 ring-line">
            {icon}
          </span>
        ))}
      <p className="text-[15px] font-semibold text-ink">{title}</p>
      {description && <p className="mt-1.5 max-w-sm text-sm text-ink-muted">{description}</p>}
      {action && <div className="mt-5 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}

/** A friendly line-art illustration used on the larger empty states. */
export function CalendarIllustration({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 120 96" className={cx('mb-4 h-20 w-auto', className)} fill="none" aria-hidden="true">
      <rect x="14" y="14" width="76" height="66" rx="10" className="fill-surface-2 stroke-line-strong" strokeWidth="2" />
      <path d="M14 34h76" className="stroke-line-strong" strokeWidth="2" />
      <path d="M34 8v12M70 8v12" className="stroke-ink-subtle" strokeWidth="3" strokeLinecap="round" />
      <rect x="26" y="44" width="12" height="10" rx="3" className="fill-brand-200 dark:fill-brand-400/40" />
      <rect x="46" y="44" width="12" height="10" rx="3" className="fill-surface-3" />
      <rect x="66" y="44" width="12" height="10" rx="3" className="fill-surface-3" />
      <rect x="26" y="60" width="12" height="10" rx="3" className="fill-surface-3" />
      <rect x="46" y="60" width="12" height="10" rx="3" className="fill-violet-200 dark:fill-violet-400/40" />
      <circle cx="92" cy="70" r="16" className="fill-surface stroke-brand-400" strokeWidth="2" />
      <path d="m85 70 5 5 9-10" className="stroke-brand-500" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
