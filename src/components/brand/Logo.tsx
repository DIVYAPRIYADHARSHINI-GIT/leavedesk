import { cx } from '../../lib/cx';

export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={cx('size-8 shrink-0', className)} fill="none" aria-hidden="true">
      <rect width="32" height="32" rx="9" className="fill-brand-600 dark:fill-brand-500" />
      <rect x="7" y="9" width="18" height="16" rx="3" stroke="#fff" strokeWidth="2" />
      <path d="M7 14h18" stroke="#fff" strokeWidth="2" />
      <path d="M12 6.5v4M20 6.5v4" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
      <path d="m12.5 19.5 2.4 2.3 4.6-4.6" stroke="#a5f3fc" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function Logo({ className, collapsed = false }: { className?: string; collapsed?: boolean }) {
  return (
    <span className={cx('flex items-center gap-2.5', className)}>
      <LogoMark />
      {!collapsed && (
        <span className="text-[17px] font-semibold tracking-tight text-ink">
          Leave<span className="text-brand-600 dark:text-brand-300">Desk</span>
        </span>
      )}
    </span>
  );
}
