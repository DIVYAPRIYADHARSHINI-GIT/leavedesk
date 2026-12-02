import { Bell, BellOff, CheckCheck, CircleCheck, CircleDashed, CircleX, Inbox, SlidersHorizontal } from 'lucide-react';
import { useNavigate } from 'react-router';
import type { AppNotification, NotificationKind, Role } from '../../types';
import { api } from '../../services';
import { useSession } from '../../context/AuthContext';
import { useApi, useMutation } from '../../hooks/useApi';
import { cx } from '../../lib/cx';
import { formatRelative } from '../../lib/dates';
import { Popover } from '../ui/Popover';
import { Skeleton } from '../ui/Skeleton';

const KIND_ICON: Record<NotificationKind, { icon: typeof Bell; tone: string }> = {
  leave_requested: { icon: Inbox, tone: 'bg-brand-50 text-brand-700 dark:bg-brand-400/10 dark:text-brand-200' },
  leave_approved: { icon: CircleCheck, tone: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-400/10 dark:text-emerald-300' },
  leave_rejected: { icon: CircleX, tone: 'bg-red-50 text-red-700 dark:bg-red-400/10 dark:text-red-300' },
  leave_cancelled: { icon: CircleDashed, tone: 'bg-slate-100 text-slate-700 dark:bg-slate-400/10 dark:text-slate-300' },
  balance_adjusted: { icon: SlidersHorizontal, tone: 'bg-amber-50 text-amber-800 dark:bg-amber-400/10 dark:text-amber-300' },
};

/** Where a notification takes you: your own leave opens in My leaves; someone else's in Approvals. */
export function targetFor(notification: AppNotification, role: Role, userId: string): string | null {
  const aboutMe = notification.subjectId === userId;
  if (notification.leaveId && aboutMe) return `/my-leaves?open=${notification.leaveId}`;
  if (notification.leaveId && role !== 'employee') {
    return notification.kind === 'leave_requested' ? `/approvals?focus=${notification.leaveId}` : '/approvals?tab=history';
  }
  if (notification.kind === 'balance_adjusted') return '/dashboard';
  return null;
}

export function NotificationBell({ role }: { role: Role }) {
  const navigate = useNavigate();
  const { user } = useSession();
  const list = useApi(() => api.notifications.list(), [], { pollMs: 30_000 });
  const markRead = useMutation((id: string) => api.notifications.markRead(id));
  const markAll = useMutation(() => api.notifications.markAllRead());
  const items = list.data ?? [];
  const unread = items.filter((n) => !n.read).length;

  return (
    <Popover
      panelLabel="Notifications"
      className="w-[min(24rem,calc(100vw-1.5rem))] max-sm:fixed max-sm:inset-x-3 max-sm:top-16 max-sm:w-auto"
      trigger={({ toggle, ref, ...aria }) => (
        <button
          ref={ref}
          type="button"
          onClick={toggle}
          className="relative grid size-10 place-items-center rounded-lg text-ink-muted transition-colors hover:bg-surface-2 hover:text-ink"
          aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
          aria-haspopup="dialog"
          data-testid="notification-bell"
          {...aria}
        >
          <Bell className="size-5" aria-hidden="true" />
          {unread > 0 && (
            <span
              className="absolute right-1.5 top-1.5 grid min-w-[1.1rem] place-items-center rounded-full bg-red-600 px-1 text-[10px] font-bold leading-[1.1rem] text-white ring-2 ring-surface tabular"
              aria-hidden="true"
              data-testid="notification-count"
            >
              {unread > 9 ? '9+' : unread}
            </span>
          )}
        </button>
      )}
    >
      {(close) => (
        <div className="flex max-h-[min(32rem,75dvh)] flex-col">
          <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
            <div>
              <p className="text-sm font-semibold text-ink">Notifications</p>
              <p className="text-xs text-ink-muted">{unread ? `${unread} unread` : 'You are all caught up'}</p>
            </div>
            <button
              type="button"
              onClick={() => markAll.run()}
              disabled={unread === 0 || markAll.pending}
              className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-semibold text-brand-700 hover:bg-brand-50 disabled:opacity-50 dark:text-brand-300 dark:hover:bg-brand-400/10"
            >
              <CheckCheck className="size-4" aria-hidden="true" />
              Mark all read
            </button>
          </div>
          <div className="ld-scroll min-h-0 flex-1 overflow-y-auto">
            {list.initialLoading ? (
              <div className="space-y-4 p-4" role="status" aria-label="Loading notifications">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="flex gap-3">
                    <Skeleton className="size-9 rounded-full" />
                    <div className="flex-1 space-y-2">
                      <Skeleton className="h-3 w-1/2" />
                      <Skeleton className="h-3 w-full" />
                    </div>
                  </div>
                ))}
              </div>
            ) : items.length === 0 ? (
              <div className="flex flex-col items-center px-6 py-10 text-center">
                <BellOff className="size-8 text-ink-subtle" aria-hidden="true" />
                <p className="mt-3 text-sm font-semibold text-ink">No notifications yet</p>
                <p className="mt-1 text-xs text-ink-muted">Approvals, rejections and new requests will show up here.</p>
              </div>
            ) : (
              <ul className="divide-y divide-line" aria-label="Recent notifications">
                {items.map((notification) => {
                  const meta = KIND_ICON[notification.kind];
                  const Icon = meta.icon;
                  const target = targetFor(notification, role, user.id);
                  return (
                    <li key={notification.id}>
                      <button
                        type="button"
                        className={cx(
                          'flex w-full gap-3 px-4 py-3 text-left transition-colors hover:bg-surface-2',
                          !notification.read && 'bg-brand-50/50 dark:bg-brand-400/[0.05]',
                        )}
                        onClick={() => {
                          if (!notification.read) void markRead.run(notification.id);
                          close();
                          if (target) navigate(target);
                        }}
                        data-testid="notification-item"
                      >
                        <span className={cx('grid size-9 shrink-0 place-items-center rounded-full', meta.tone)}>
                          <Icon className="size-4" aria-hidden="true" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-start justify-between gap-2">
                            <span className="text-sm font-semibold text-ink">{notification.title}</span>
                            {!notification.read && (
                              <span className="mt-1.5 size-2 shrink-0 rounded-full bg-brand-600 dark:bg-brand-400">
                                <span className="sr-only">Unread</span>
                              </span>
                            )}
                          </span>
                          <span className="mt-0.5 block text-[13px] leading-snug text-ink-muted">{notification.message}</span>
                          <span className="mt-1 block text-xs text-ink-subtle">{formatRelative(notification.createdAt)}</span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      )}
    </Popover>
  );
}
