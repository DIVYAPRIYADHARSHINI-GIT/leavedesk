import { NavLink } from 'react-router';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import type { Role } from '../../types';
import { cx } from '../../lib/cx';
import { Logo } from '../brand/Logo';
import { navFor } from './navigation';

export function Sidebar({
  role,
  collapsed,
  onToggle,
  pendingApprovals,
}: {
  role: Role;
  collapsed: boolean;
  onToggle: () => void;
  pendingApprovals: number;
}) {
  const items = navFor(role);
  return (
    <aside
      className={cx(
        'hidden shrink-0 border-r border-line bg-surface transition-[width] duration-200 md:block',
        collapsed ? 'w-[4.5rem]' : 'w-64',
      )}
      aria-label="Sidebar"
    >
      <div className="sticky top-0 flex h-dvh flex-col">
      <div className={cx('flex h-16 items-center border-b border-line', collapsed ? 'justify-center px-2' : 'px-5')}>
        <NavLink to="/dashboard" className="rounded-lg" aria-label="LeaveDesk home">
          <Logo collapsed={collapsed} />
        </NavLink>
      </div>
      <nav aria-label="Main" className="ld-scroll flex-1 overflow-y-auto px-3 py-4">
        <ul className="space-y-1">
          {items.map((item) => {
            const Icon = item.icon;
            const count = item.badge === 'approvals' ? pendingApprovals : 0;
            return (
              <li key={item.to}>
                <NavLink
                  to={item.to}
                  title={collapsed ? item.label : undefined}
                  aria-label={collapsed ? (count ? `${item.label}, ${count} pending` : item.label) : undefined}
                  className={({ isActive }) =>
                    cx(
                      'group relative flex h-10 items-center gap-3 rounded-lg text-sm font-medium transition-colors',
                      collapsed ? 'justify-center px-0' : 'px-3',
                      isActive
                        ? 'bg-brand-50 text-brand-800 dark:bg-brand-400/10 dark:text-brand-100'
                        : 'text-ink-muted hover:bg-surface-2 hover:text-ink',
                    )
                  }
                >
                  {({ isActive }) => (
                    <>
                      {isActive && (
                        <span className="absolute inset-y-2 left-0 w-1 rounded-r-full bg-brand-600 dark:bg-brand-400" aria-hidden="true" />
                      )}
                      <Icon className={cx('size-[1.15rem] shrink-0', isActive ? 'text-brand-600 dark:text-brand-300' : '')} aria-hidden="true" />
                      {!collapsed && <span className="truncate">{item.label}</span>}
                      {count > 0 &&
                        (collapsed ? (
                          <span className="absolute right-2.5 top-2 size-2 rounded-full bg-red-500 ring-2 ring-surface" aria-hidden="true" />
                        ) : (
                          <span
                            className="ml-auto rounded-full bg-red-600 px-2 py-0.5 text-[11px] font-semibold text-white tabular"
                            aria-label={`${count} pending`}
                            data-testid="nav-approvals-count"
                          >
                            {count}
                          </span>
                        ))}
                    </>
                  )}
                </NavLink>
              </li>
            );
          })}
        </ul>
      </nav>
      <div className={cx('border-t border-line p-3', collapsed && 'flex justify-center')}>
        <button
          type="button"
          onClick={onToggle}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-expanded={!collapsed}
          className={cx(
            'flex h-9 items-center gap-2 rounded-lg text-sm font-medium text-ink-muted transition-colors hover:bg-surface-2 hover:text-ink',
            collapsed ? 'w-9 justify-center' : 'w-full px-3',
          )}
        >
          {collapsed ? (
            <PanelLeftOpen className="size-4" aria-hidden="true" />
          ) : (
            <>
              <PanelLeftClose className="size-4" aria-hidden="true" />
              Collapse
            </>
          )}
        </button>
      </div>
      </div>
    </aside>
  );
}
