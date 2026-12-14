import { useEffect, useRef, useState } from 'react';
import { Outlet, useLocation } from 'react-router';
import { BriefcaseBusiness, CloudOff } from 'lucide-react';
import { useSession } from '../../context/AuthContext';
import { DirectoryProvider } from '../../context/DirectoryContext';
import { useApi } from '../../hooks/useApi';
import { api } from '../../services';
import { preferences } from '../../services/preferences';
import { NotificationBell } from './NotificationBell';
import { ProfileMenu } from './ProfileMenu';
import { RoleSwitcher } from './RoleSwitcher';
import { Sidebar } from './Sidebar';
import { MobileNav } from './MobileNav';
import { ThemeToggle } from './ThemeToggle';
import { Logo } from '../brand/Logo';
import { ProfileDrawer } from './ProfileDrawer';
import { navFor } from './navigation';
import { SharedDemoBanner } from './SharedDemoNotice';

function usePendingApprovals(role: string): number {
  const enabled = role === 'manager' || role === 'hr';
  const pending = useApi(() => api.approvals.listPending('mine'), [role], { enabled, pollMs: 30_000 });
  return enabled ? (pending.data?.length ?? 0) : 0;
}

export function AppLayout() {
  const { role } = useSession();
  const [collapsed, setCollapsed] = useState(() => preferences.sidebarCollapsed());
  const [profileOpen, setProfileOpen] = useState(false);
  const pendingApprovals = usePendingApprovals(role);
  const location = useLocation();
  const mainRef = useRef<HTMLElement>(null);
  const firstRender = useRef(true);

  // Move focus to the page on navigation so screen readers announce the new page, and scroll to top.
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    window.scrollTo({ top: 0 });
    mainRef.current?.focus({ preventScroll: true });
  }, [location.pathname]);

  const current = navFor(role).find((item) => location.pathname.startsWith(item.to));

  return (
    <DirectoryProvider>
      <a
        href="#main"
        className="sr-only z-[70] rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white focus:not-sr-only focus:fixed focus:left-3 focus:top-3"
      >
        Skip to content
      </a>
      <div className="flex min-h-dvh">
        <Sidebar
          role={role}
          collapsed={collapsed}
          pendingApprovals={pendingApprovals}
          onToggle={() => {
            setCollapsed((value) => {
              preferences.setSidebarCollapsed(!value);
              return !value;
            });
          }}
        />
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 flex h-16 items-center gap-2 border-b border-line bg-surface/90 px-3 backdrop-blur sm:px-5 lg:px-8">
            <div className="flex min-w-0 items-center gap-2 md:hidden">
              <Logo collapsed />
              <span className="truncate text-base font-semibold text-ink">{current?.label ?? 'LeaveDesk'}</span>
            </div>
            <p className="hidden min-w-0 truncate text-sm text-ink-muted md:block">
              <span className="font-medium text-ink">Brightline Technologies</span>
              <span className="mx-2 text-line-strong" aria-hidden="true">
                /
              </span>
              {current?.label ?? 'LeaveDesk'}
            </p>
            <div className="ml-auto flex items-center gap-1 sm:gap-1.5">
              {!api.persistent && (
                <span
                  className="mr-1 hidden items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-900 ring-1 ring-amber-600/25 sm:inline-flex dark:bg-amber-400/10 dark:text-amber-200"
                  title="This browser is blocking storage, so changes last until you close the tab."
                >
                  <CloudOff className="size-3.5" aria-hidden="true" />
                  Not saved
                </span>
              )}
              {import.meta.env.DEV && import.meta.env.MODE === 'recruitment-local' && (
                <a
                  href="/recruitment.html"
                  className="inline-flex h-10 items-center justify-center gap-2 rounded-lg px-2 text-sm font-medium text-ink-muted hover:bg-surface-2 hover:text-ink sm:px-3"
                  aria-label="Open the HR / Recruitment sandbox (separate sign-in)"
                >
                  <BriefcaseBusiness className="size-4" aria-hidden="true" />
                  <span className="hidden lg:inline">Recruitment</span>
                </a>
              )}
              <RoleSwitcher />
              <ThemeToggle className="hidden sm:grid" />
              <NotificationBell role={role} />
              <ProfileMenu onOpenProfile={() => setProfileOpen(true)} />
            </div>
          </header>
          <SharedDemoBanner />
          <main
            id="main"
            ref={mainRef}
            tabIndex={-1}
            className="mx-auto w-full max-w-[90rem] flex-1 px-3 pb-28 pt-5 outline-none sm:px-5 sm:pt-7 md:pb-12 lg:px-8"
          >
            <Outlet />
          </main>
        </div>
      </div>
      <MobileNav role={role} pendingApprovals={pendingApprovals} />
      <ProfileDrawer open={profileOpen} onClose={() => setProfileOpen(false)} />
    </DirectoryProvider>
  );
}
