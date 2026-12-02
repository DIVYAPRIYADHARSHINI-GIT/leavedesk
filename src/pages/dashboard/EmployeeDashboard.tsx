import { useState } from 'react';
import { CalendarClock, CalendarPlus, History, PartyPopper, Plane, Users } from 'lucide-react';
import type { LeaveRequest } from '../../types';
import { api } from '../../services';
import { useApi } from '../../hooks/useApi';
import { useSession } from '../../context/AuthContext';
import { formatDate, greetingFor, relativeDayLabel } from '../../lib/dates';
import { firstName, formatDays } from '../../lib/format';
import { BalanceCard } from '../../components/leave/BalanceCard';
import { LeaveDetailsDrawer } from '../../components/leave/LeaveDetailsDrawer';
import { LeaveListItem } from '../../components/leave/LeaveListItem';
import { PeopleOffList } from '../../components/leave/PeopleOff';
import { ButtonLink } from '../../components/ui/Button';
import { Card, CardHeader } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import { ErrorState } from '../../components/ui/ErrorState';
import { PageHeader } from '../../components/ui/PageHeader';
import { CardSkeleton, LoadingRegion, Skeleton } from '../../components/ui/Skeleton';
import { HOLIDAY_TONE } from '../../lib/colors';
import { cx } from '../../lib/cx';

export function DashboardSkeleton() {
  return (
    <LoadingRegion label="Loading dashboard">
      <Skeleton className="mb-2 h-8 w-64" />
      <Skeleton className="mb-8 h-4 w-80 max-w-full" />
      <div className="grid gap-4 md:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex items-center gap-5 rounded-2xl border border-line bg-surface p-5 shadow-card">
            <Skeleton className="size-24 rounded-full" />
            <div className="flex-1 space-y-3">
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-10 w-full" />
            </div>
          </div>
        ))}
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <CardSkeleton lines={4} />
        <CardSkeleton lines={4} />
      </div>
    </LoadingRegion>
  );
}

export function EmployeeDashboard() {
  const { user } = useSession();
  const dashboard = useApi(() => api.dashboard.employee(), [user.id]);
  const [open, setOpen] = useState<LeaveRequest | null>(null);

  if (dashboard.initialLoading) return <DashboardSkeleton />;
  if (!dashboard.data) return <ErrorState error={dashboard.error} onRetry={dashboard.reload} />;
  const data = dashboard.data;
  const nextLeave = data.upcoming.find((leave) => leave.status === 'approved' && leave.from >= data.today);

  return (
    <div className="animate-fade-in">
      <PageHeader
        eyebrow={formatDate(data.today, 'EEEE, d MMMM')}
        title={`${greetingFor()}, ${firstName(user.name)}`}
        description={
          nextLeave
            ? `Your next leave starts ${relativeDayLabel(nextLeave.from, data.today).toLowerCase()} (${formatDate(nextLeave.from, 'd MMM')}).`
            : 'Here is your leave at a glance.'
        }
        actions={
          <ButtonLink to="/apply" size="lg" icon={<CalendarPlus className="size-4" aria-hidden="true" />} data-testid="dashboard-apply">
            Apply leave
          </ButtonLink>
        }
      />

      <section aria-labelledby="balances-heading">
        <h2 id="balances-heading" className="sr-only">
          Leave balances for {data.year}
        </h2>
        <div className="grid gap-4 md:grid-cols-3">
          {data.balances.map((balance) => (
            <BalanceCard key={balance.type} balance={balance} />
          ))}
        </div>
      </section>

      <div className="mt-6 grid gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-3" aria-labelledby="upcoming-heading">
          <CardHeader
            id="upcoming-heading"
            title="Upcoming leaves"
            description="Approved and waiting for approval"
            icon={<Plane className="size-4" aria-hidden="true" />}
            action={
              <ButtonLink to="/my-leaves" variant="ghost" size="sm">
                View all
              </ButtonLink>
            }
          />
          {data.upcoming.length === 0 ? (
            <EmptyState
              compact
              icon={<CalendarClock className="size-6" aria-hidden="true" />}
              title="Nothing planned yet"
              description="Time to plan a break? Your approved and pending leave will show here."
              action={
                <ButtonLink to="/apply" variant="secondary" size="sm">
                  Apply leave
                </ButtonLink>
              }
            />
          ) : (
            <div className="-mx-3 -my-1 space-y-0.5">
              {data.upcoming.map((leave) => (
                <LeaveListItem key={leave.id} request={leave} onOpen={setOpen} today={data.today} showRelative />
              ))}
            </div>
          )}
        </Card>

        <Card className="lg:col-span-2" aria-labelledby="holidays-heading">
          <CardHeader
            id="holidays-heading"
            title="Next public holidays"
            icon={<PartyPopper className="size-4" aria-hidden="true" />}
            action={
              <ButtonLink to="/holidays" variant="ghost" size="sm">
                All holidays
              </ButtonLink>
            }
          />
          {data.nextHolidays.length === 0 ? (
            <p className="text-sm text-ink-muted">No more public holidays on the calendar.</p>
          ) : (
            <ul className="space-y-2.5">
              {data.nextHolidays.map((holiday) => (
                <li key={holiday.id} className="flex items-center gap-3">
                  <span className={cx('grid size-11 shrink-0 place-items-center rounded-xl text-center', HOLIDAY_TONE.public.tile)}>
                    <span className="leading-none">
                      <span className="block text-[10px] font-semibold uppercase">{formatDate(holiday.date, 'MMM')}</span>
                      <span className="block text-base font-bold tabular">{formatDate(holiday.date, 'd')}</span>
                    </span>
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-ink">{holiday.name}</p>
                    <p className="text-xs text-ink-muted">
                      {formatDate(holiday.date, 'EEEE')} · {relativeDayLabel(holiday.date, data.today)}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-3" aria-labelledby="recent-heading">
          <CardHeader
            id="recent-heading"
            title="Recent requests"
            icon={<History className="size-4" aria-hidden="true" />}
            action={
              <ButtonLink to="/my-leaves" variant="ghost" size="sm">
                My leaves
              </ButtonLink>
            }
          />
          {data.recent.length === 0 ? (
            <EmptyState compact title="No requests yet" description="Requests you make will appear here with their status." />
          ) : (
            <div className="-mx-3 -my-1 space-y-0.5">
              {data.recent.map((leave) => (
                <LeaveListItem key={leave.id} request={leave} onOpen={setOpen} today={data.today} />
              ))}
            </div>
          )}
        </Card>

        <Card className="lg:col-span-2" aria-labelledby="team-off-heading">
          <CardHeader
            id="team-off-heading"
            title={data.focusDay === data.today ? 'Teammates off today' : `Teammates off ${formatDate(data.focusDay, 'EEE d MMM')}`}
            description={data.team?.name}
            icon={<Users className="size-4" aria-hidden="true" />}
          />
          {data.teamOff.length === 0 ? (
            <p className="text-sm text-ink-muted">Everyone on your team is in.</p>
          ) : (
            <PeopleOffList people={data.teamOff} showTeam={false} />
          )}
          {data.approver && (
            <p className="mt-5 border-t border-line pt-4 text-xs text-ink-muted">
              Your requests go to <span className="font-medium text-ink">{data.approver.name}</span> for approval.
              {data.balances.some((b) => b.pending > 0) &&
                ` ${formatDays(data.balances.reduce((s, b) => s + b.pending, 0))} waiting right now.`}
            </p>
          )}
        </Card>
      </div>

      <LeaveDetailsDrawer request={open} open={open !== null} onClose={() => setOpen(null)} />
    </div>
  );
}
