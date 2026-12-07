import { useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router';
import { ArrowRight, CalendarCheck, ChartColumn, CircleCheck, Info, ShieldCheck, User, Users } from 'lucide-react';
import type { Role } from '../types';
import { useAuth } from '../context/AuthContext';
import { useApi } from '../hooks/useApi';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { api, errorMessage } from '../services';
import { preferences } from '../services/preferences';
import { cx } from '../lib/cx';
import { ROLE_META } from '../lib/leaveMeta';
import { Logo } from '../components/brand/Logo';
import { Avatar } from '../components/ui/Avatar';
import { Badge } from '../components/ui/Badge';
import { Skeleton } from '../components/ui/Skeleton';
import { ThemeToggle } from '../components/layout/ThemeToggle';
import { SharedDemoNotice } from '../components/layout/SharedDemoNotice';
import { EmailVerification } from '../components/auth/EmailVerification';
import { Button } from '../components/ui/Button';
import { ErrorState } from '../components/ui/ErrorState';
import { useToast } from '../components/ui/Toast';

const ROLE_ICON: Record<Role, typeof User> = { employee: User, manager: Users, hr: ShieldCheck };

function HeroArt() {
  // A small product-style illustration: a calendar card with leave bars and a balance ring.
  return (
    <svg viewBox="0 0 420 300" className="h-auto w-full max-w-md" fill="none" aria-hidden="true">
      <rect x="20" y="24" width="300" height="220" rx="18" fill="white" fillOpacity="0.1" stroke="white" strokeOpacity="0.25" />
      <rect x="20" y="24" width="300" height="44" rx="18" fill="white" fillOpacity="0.08" />
      <circle cx="46" cy="46" r="7" fill="#a5f3fc" />
      <rect x="62" y="40" width="90" height="12" rx="6" fill="white" fillOpacity="0.55" />
      {[0, 1, 2, 3, 4].map((row) =>
        [0, 1, 2, 3, 4, 5, 6].map((col) => (
          <rect
            key={`${row}-${col}`}
            x={38 + col * 39}
            y={84 + row * 31}
            width="30"
            height="22"
            rx="6"
            fill="white"
            fillOpacity={col >= 5 ? 0.06 : 0.12}
          />
        )),
      )}
      <rect x="77" y="115" width="108" height="22" rx="6" fill="#38bdf8" fillOpacity="0.9" />
      <rect x="155" y="177" width="147" height="22" rx="6" fill="#a78bfa" fillOpacity="0.9" />
      <rect x="38" y="208" width="30" height="22" rx="6" fill="#fb7185" fillOpacity="0.9" />
      <rect x="233" y="84" width="30" height="22" rx="6" fill="#fbbf24" fillOpacity="0.85" />
      <g transform="translate(300 170)">
        <rect x="-10" y="-10" width="120" height="120" rx="20" fill="white" />
        <circle cx="50" cy="50" r="34" stroke="#e0e7ff" strokeWidth="10" />
        <circle
          cx="50"
          cy="50"
          r="34"
          stroke="#4f46e5"
          strokeWidth="10"
          strokeLinecap="round"
          strokeDasharray="213.6"
          strokeDashoffset="64"
          transform="rotate(-90 50 50)"
        />
        <text x="50" y="57" textAnchor="middle" fontSize="20" fontWeight="700" fill="#1e1b4b" fontFamily="Inter Variable, sans-serif">
          15
        </text>
      </g>
    </svg>
  );
}

/** The three demo role cards. On the shared demo they appear once the work email is confirmed. */
function RoleList({ className }: { className?: string }) {
  const { signIn } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const accounts = useApi(() => api.auth.listDemoAccounts(), []);
  const [busy, setBusy] = useState<Role | null>(null);
  const lastRole = preferences.lastRole();

  const enter = async (role: Role) => {
    setBusy(role);
    try {
      await signIn(role);
      const from = (location.state as { from?: string } | null)?.from;
      navigate(from && from !== '/login' ? from : '/dashboard', { replace: true });
    } catch (error) {
      toast.error("Couldn't sign in", errorMessage(error));
      setBusy(null);
    }
  };

  return (
    <div className={cx('space-y-3', className)} role="list" aria-label="Demo roles">
      {!accounts.initialLoading && !accounts.data ? (
        <div role="listitem">
          <ErrorState error={accounts.error} onRetry={accounts.reload} title="Couldn't load the demo accounts" />
        </div>
      ) : accounts.initialLoading
        ? [0, 1, 2].map((i) => (
            <div key={i} className="flex items-center gap-4 rounded-2xl border border-line bg-surface p-4" role="listitem">
              <Skeleton className="size-12 rounded-full" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-4 w-1/3" />
                <Skeleton className="h-3 w-2/3" />
              </div>
            </div>
          ))
        : (accounts.data ?? []).map((account) => {
            const Icon = ROLE_ICON[account.role];
            return (
              <div role="listitem" key={account.role}>
                <button
                  type="button"
                  onClick={() => enter(account.role)}
                  disabled={busy !== null}
                  className={cx(
                    'group flex w-full items-center gap-4 rounded-2xl border bg-surface p-4 text-left shadow-card transition-all duration-200 hover:-translate-y-0.5 hover:border-brand-400 hover:shadow-card-hover disabled:opacity-70 disabled:hover:translate-y-0',
                    busy === account.role ? 'border-brand-500 ring-3 ring-brand-500/20' : 'border-line',
                  )}
                  data-testid={`login-${account.role}`}
                  aria-describedby={`role-${account.role}-description`}
                >
                  <span className="relative">
                    <Avatar name={account.employee.name} id={account.employee.id} size="lg" />
                    <span className="absolute -bottom-1 -right-1 grid size-6 place-items-center rounded-full bg-surface text-brand-700 shadow ring-1 ring-line dark:text-brand-300">
                      <Icon className="size-3.5" aria-hidden="true" />
                    </span>
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="text-base font-semibold text-ink">{ROLE_META[account.role].label}</span>
                      {lastRole === account.role && <Badge tone="brand">Last used</Badge>}
                    </span>
                    <span className="mt-0.5 block text-sm text-ink-muted">
                      {account.employee.name} · {account.employee.designation}
                    </span>
                    <span id={`role-${account.role}-description`} className="mt-1 block text-[13px] text-ink-subtle">
                      {account.description}
                    </span>
                  </span>
                  <ArrowRight
                    className="size-5 shrink-0 text-ink-subtle transition-transform group-hover:translate-x-1 group-hover:text-brand-600 dark:group-hover:text-brand-300"
                    aria-hidden="true"
                  />
                </button>
              </div>
            );
          })}
    </div>
  );
}

export function LoginPage() {
  useDocumentTitle('Sign in');
  const { status, email, forgetEmail } = useAuth();
  const location = useLocation();

  if (status === 'signedIn') {
    const from = (location.state as { from?: string } | null)?.from;
    return <Navigate to={from && from !== '/login' ? from : '/dashboard'} replace />;
  }

  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
      <section className="relative hidden overflow-hidden bg-brand-700 text-white lg:flex lg:flex-col lg:justify-between lg:p-12 dark:bg-brand-950">
        <div
          className="pointer-events-none absolute inset-0 opacity-60"
          style={{
            backgroundImage:
              'radial-gradient(circle at 15% 20%, rgb(129 140 248 / 0.55), transparent 40%), radial-gradient(circle at 85% 80%, rgb(14 165 233 / 0.35), transparent 45%)',
          }}
          aria-hidden="true"
        />
        <div className="relative flex items-center gap-2.5">
          <svg viewBox="0 0 32 32" className="size-9" fill="none" aria-hidden="true">
            <rect width="32" height="32" rx="9" fill="white" fillOpacity="0.16" />
            <rect x="7" y="9" width="18" height="16" rx="3" stroke="#fff" strokeWidth="2" />
            <path d="M7 14h18" stroke="#fff" strokeWidth="2" />
            <path d="M12 6.5v4M20 6.5v4" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
            <path d="m12.5 19.5 2.4 2.3 4.6-4.6" stroke="#a5f3fc" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span className="text-xl font-semibold tracking-tight">LeaveDesk</span>
        </div>
        <div className="relative">
          <HeroArt />
          <h2 className="mt-10 max-w-md text-3xl font-semibold leading-tight tracking-tight">
            Time off, without the back-and-forth.
          </h2>
          <ul className="mt-6 space-y-3 text-[15px] text-brand-100">
            <li className="flex items-center gap-3">
              <CalendarCheck className="size-5 text-cyan-200" aria-hidden="true" />
              Apply in seconds, with working days counted for you
            </li>
            <li className="flex items-center gap-3">
              <Users className="size-5 text-cyan-200" aria-hidden="true" />
              Approve with clash warnings before the team runs thin
            </li>
            <li className="flex items-center gap-3">
              <ChartColumn className="size-5 text-cyan-200" aria-hidden="true" />
              Balances, holidays and reports in one place
            </li>
          </ul>
        </div>
        <p className="relative text-sm text-brand-100">© Brightline Technologies · Demo workspace</p>
      </section>

      <section className="flex flex-col px-5 py-6 sm:px-10">
        <div className="flex items-center justify-between">
          <Logo className="lg:invisible" />
          <ThemeToggle />
        </div>
        <main id="main" className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center py-10">
          <h1 className="text-3xl font-semibold tracking-tight text-ink">Welcome to LeaveDesk</h1>
          <p className="mt-2 text-[15px] text-ink-muted">
            {email === 'notNeeded'
              ? 'This is a demo. Pick a role to sign in. You can switch roles at any time from the top bar.'
              : 'This is a demo. Confirm your work email, then pick a role. You can switch roles at any time from the top bar.'}
          </p>
          <SharedDemoNotice className="mt-5" />
          {email === 'unverified' ? (
            // The shared demo: the roles are offered (and the server allows them) only after this check.
            <EmailVerification />
          ) : email === 'verified' ? (
            <>
              <div
                className="mt-6 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-emerald-50 px-3.5 py-2.5 text-[13px] text-emerald-900 ring-1 ring-emerald-700/20 dark:bg-emerald-400/10 dark:text-emerald-100 dark:ring-emerald-300/25"
                data-testid="email-confirmed"
              >
                <span className="flex items-center gap-2">
                  <CircleCheck className="size-4 shrink-0 text-emerald-700 dark:text-emerald-300" aria-hidden="true" />
                  Work email confirmed. Now pick a role.
                </span>
                <Button variant="ghost" size="sm" onClick={() => void forgetEmail()} data-testid="forget-email">
                  Use a different email
                </Button>
              </div>
              <RoleList className="mt-4" />
            </>
          ) : (
            <RoleList className="mt-8" />
          )}
          <p className="mt-8 flex items-start gap-2 rounded-xl bg-surface-2 p-3.5 text-[13px] text-ink-muted ring-1 ring-line">
            <Info className="mt-0.5 size-4 shrink-0 text-brand-600 dark:text-brand-300" aria-hidden="true" />
            <span>
              {api.shared
                ? 'The demo data is kept on the server and shared by everyone who signs in. Your sign-in lasts 12 hours in this browser. Open a second tab to sign in as another role and watch requests move between them.'
                : 'Everything runs in your browser and is saved to this device only. Open a second tab to sign in as another role and watch requests move between them.'}
            </span>
          </p>
        </main>
      </section>
    </div>
  );
}
