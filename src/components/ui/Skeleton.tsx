import { cx } from '../../lib/cx';

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx('ld-skeleton rounded-md', className)} aria-hidden="true" />;
}

/** Wraps skeleton content so assistive tech hears "Loading" once, instead of nothing. */
export function LoadingRegion({ label = 'Loading', children, className }: { label?: string; children: React.ReactNode; className?: string }) {
  return (
    <div role="status" aria-live="polite" aria-busy="true" className={className} data-testid="loading">
      <span className="sr-only">{label}…</span>
      {children}
    </div>
  );
}

export function CardSkeleton({ lines = 3, className }: { lines?: number; className?: string }) {
  return (
    <div className={cx('rounded-2xl border border-line bg-surface p-5 shadow-card sm:p-6', className)}>
      <Skeleton className="h-4 w-1/3" />
      <div className="mt-5 space-y-3">
        {Array.from({ length: lines }, (_, i) => (
          <Skeleton key={i} className={cx('h-3.5', i % 3 === 2 ? 'w-2/3' : 'w-full')} />
        ))}
      </div>
    </div>
  );
}

export function TableSkeleton({ rows = 6, columns = 5 }: { rows?: number; columns?: number }) {
  return (
    <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-card">
      <div className="flex gap-4 border-b border-line bg-surface-2/60 px-4 py-3">
        {Array.from({ length: columns }, (_, i) => (
          <Skeleton key={i} className="h-3 flex-1" />
        ))}
      </div>
      {Array.from({ length: rows }, (_, row) => (
        <div key={row} className="flex items-center gap-4 border-b border-line px-4 py-4 last:border-0">
          <Skeleton className="size-8 rounded-full" />
          {Array.from({ length: columns - 1 }, (_, i) => (
            <Skeleton key={i} className={cx('h-3.5 flex-1', i === 0 && 'max-w-40')} />
          ))}
        </div>
      ))}
    </div>
  );
}
