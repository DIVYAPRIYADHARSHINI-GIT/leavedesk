import { useState } from 'react';
import { NavLink, useLocation } from 'react-router';
import { Ellipsis } from 'lucide-react';
import type { Role } from '../../types';
import { cx } from '../../lib/cx';
import { Drawer } from '../ui/Dialog';
import { mobileNavFor } from './navigation';

export function MobileNav({ role, pendingApprovals }: { role: Role; pendingApprovals: number }) {
  const { tabs, more } = mobileNavFor(role);
  const [open, setOpen] = useState(false);
  const location = useLocation();
  const moreActive = more.some((item) => location.pathname.startsWith(item.to));

  const tabClass = (active: boolean) =>
    cx(
      'relative flex min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-lg py-1.5 text-[11px] font-medium transition-colors',
      active ? 'text-brand-700 dark:text-brand-200' : 'text-ink-muted hover:text-ink',
    );

  return (
    <>
      <nav
        aria-label="Main"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
      >
        <ul className="mx-auto flex h-16 max-w-lg items-stretch gap-1 px-2">
          {tabs.map((item) => {
            const Icon = item.icon;
            const count = item.badge === 'approvals' ? pendingApprovals : 0;
            return (
              <li key={item.to} className="flex min-w-0 flex-1">
                <NavLink
                  to={item.to}
                  className={({ isActive }) => tabClass(isActive)}
                >
                  {({ isActive }) => (
                    <>
                      <span
                        className={cx(
                          'relative grid h-7 w-12 place-items-center rounded-full transition-colors',
                          isActive && 'bg-brand-50 dark:bg-brand-400/15',
                        )}
                      >
                        <Icon className="size-5" aria-hidden="true" />
                        {count > 0 && (
                          <span
                            className="absolute -right-0.5 -top-1 min-w-4 rounded-full bg-red-600 px-1 text-center text-[10px] font-semibold leading-4 text-white tabular"
                            aria-hidden="true"
                          >
                            {count}
                          </span>
                        )}
                      </span>
                      <span className="truncate">{item.short ?? item.label}</span>
                      {/* Named by its visible text (WCAG 2.5.3); the count badge above is aria-hidden. */}
                      {count > 0 && <span className="sr-only">, {count} pending</span>}
                    </>
                  )}
                </NavLink>
              </li>
            );
          })}
          {more.length > 0 && (
            <li className="flex min-w-0 flex-1">
              <button type="button" className={tabClass(moreActive)} onClick={() => setOpen(true)} aria-haspopup="dialog">
                <span className={cx('grid h-7 w-12 place-items-center rounded-full', moreActive && 'bg-brand-50 dark:bg-brand-400/15')}>
                  <Ellipsis className="size-5" aria-hidden="true" />
                </span>
                <span>More</span>
              </button>
            </li>
          )}
        </ul>
      </nav>
      <Drawer open={open} onClose={() => setOpen(false)} title="More" width="20rem">
        <ul className="-mx-2 space-y-1">
          {more.map((item) => {
            const Icon = item.icon;
            return (
              <li key={item.to}>
                <NavLink
                  to={item.to}
                  onClick={() => setOpen(false)}
                  className={({ isActive }) =>
                    cx(
                      'flex h-11 items-center gap-3 rounded-lg px-3 text-sm font-medium',
                      isActive ? 'bg-brand-50 text-brand-800 dark:bg-brand-400/10 dark:text-brand-100' : 'text-ink hover:bg-surface-2',
                    )
                  }
                >
                  <Icon className="size-5 text-ink-muted" aria-hidden="true" />
                  {item.label}
                </NavLink>
              </li>
            );
          })}
        </ul>
      </Drawer>
    </>
  );
}
