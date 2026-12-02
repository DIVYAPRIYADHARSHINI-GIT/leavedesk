import { CalendarPlus, CalendarRange, Inbox, SquareCheckBig, TriangleExclamationPoint, UserCheck, Users } from 'lucide-react';
import { Link } from 'react-router';
import { api } from '../../services';
import { useApi } from '../../hooks/useApi';
import { useSession } from '../../context/AuthContext';
import { formatDate, formatShortRange, greetingFor } from '../../lib/dates';
import { firstName, formatNumber, pluralize } from '../../lib/format';
import { describeDays } from '../../lib/leaveRules';
import { Avatar } from '../../components/ui/Avatar';
import { Badge, TypeBadge } from '../../components/ui/Badge';
import { ButtonLink } from '../../components/ui/Button';
import { Card, CardHeader } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import { ErrorState } from '../../components/ui/ErrorState';
import { PageHeader } from '../../components/ui/PageHeader';
import { StatCard } from '../../components/ui/StatCard';
import { PeopleOffList } from '../../components/leave/PeopleOff';
import { WeekStrip } from '../../components/leave/WeekStrip';
import { DashboardSkeleton } from './EmployeeDashboard';

export function ManagerDashboard() {
  const { user } = useSession();
  const dashboard = useApi(() => api.dashboard.manager(), [user.id]);

  if (dashboard.initialLoading) return <DashboardSkeleton />;
  if (!dashboard.data) return <ErrorState error={dashboard.error} onRetry={dashboard.reload} />;
  const data = dashboard.data;
  const isToday = data.focusDay === data.today;
  const offApproved = data.onLeaveToday.filter((p) => p.entry.status === 'approved');
  const inToday = data.team.length - offApproved.length;
  const weekPeople = new Set(data.weekEntries.filter((e) => e.status === 'approved').map((e) => e.employeeId)).size;
  const clashCount = data.pendingWithClash;

  return (
    <div className="animate-fade-in">
      <PageHeader
        eyebrow={formatDate(data.today, 'EEEE, d MMMM')}
        title={`${greetingFor()}, ${firstName(user.name)}`}
        description={
          data.pendingCount > 0
            ? `${pluralize(data.pendingCount, 'request')} ${data.pendingCount === 1 ? 'is' : 'are'} waiting for your decision.`
            : 'Your approval queue is clear.'
        }
        actions={
          <>
            <ButtonLink to="/apply" variant="secondary" icon={<CalendarPlus className="size-4" aria-hidden="true" />}>
              Apply leave
            </ButtonLink>
            <ButtonLink to="/approvals" icon={<SquareCheckBig className="size-4" aria-hidden="true" />}>
              Review approvals
            </ButtonLink>
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <StatCard
          label="Pending approvals"
          value={data.pendingCount}
          hint={clashCount > 0 ? `${pluralize(clashCount, 'request')} with a team clash` : 'No clashes in the queue'}
          icon={<Inbox className="size-5" aria-hidden="true" />}
          iconClass="bg-amber-50 text-amber-800 dark:bg-amber-400/10 dark:text-amber-300"
          to="/approvals"
          testId="stat-pending"
        />
        <StatCard
          label={isToday ? 'On leave today' : `On leave ${formatDate(data.focusDay, 'EEE d MMM')}`}
          value={offApproved.length}
          hint={`${inToday} of ${data.team.length} in the office`}
          icon={<UserCheck className="size-5" aria-hidden="true" />}
          iconClass="bg-sky-50 text-sky-800 dark:bg-sky-400/10 dark:text-sky-300"
          testId="stat-off-today"
        />
        <StatCard
          label="Absences this week"
          value={formatNumber(data.weekPersonDays)}
          hint={`${data.weekPersonDays === 1 ? 'person-day' : 'person-days'} · ${pluralize(weekPeople, 'person', 'people')} off`}
          icon={<CalendarRange className="size-5" aria-hidden="true" />}
          iconClass="bg-violet-50 text-violet-800 dark:bg-violet-400/10 dark:text-violet-300"
          to="/calendar?view=week"
          testId="stat-week"
        />
        <StatCard
          label="Team size"
          value={data.team.length}
          hint="direct reports"
          icon={<Users className="size-5" aria-hidden="true" />}
          testId="stat-team"
        />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-3" aria-labelledby="queue-heading">
          <CardHeader
            id="queue-heading"
            title="Waiting for you"
            description="Oldest dates first"
            icon={<Inbox className="size-4" aria-hidden="true" />}
            action={
              <ButtonLink to="/approvals" variant="ghost" size="sm">
                Open queue
              </ButtonLink>
            }
          />
          {data.pendingPreview.length === 0 ? (
            <EmptyState compact icon={<SquareCheckBig className="size-6" aria-hidden="true" />} title="All caught up" description="New requests from your team will show up here." />
          ) : (
            <ul className="-mx-2 space-y-1">
              {data.pendingPreview.map((item) => (
                <li key={item.request.id}>
                  <Link
                    to={`/approvals?focus=${item.request.id}`}
                    className="flex items-center gap-3 rounded-xl px-2 py-2.5 transition-colors hover:bg-surface-2"
                  >
                    <Avatar name={item.employee.name} id={item.employee.id} size="md" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-ink">{item.employee.name}</p>
                      <p className="truncate text-xs text-ink-muted">
                        {formatShortRange(item.request.from, item.request.to)} · {describeDays(item.request.days)}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-center sm:gap-2">
                      {item.clashes.length > 0 && (
                        <Badge tone="warning" icon={<TriangleExclamationPoint className="size-3" aria-hidden="true" />}>
                          Clash
                        </Badge>
                      )}
                      <TypeBadge type={item.request.type} short />
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="lg:col-span-2" aria-labelledby="off-heading">
          <CardHeader
            id="off-heading"
            title={isToday ? 'Team on leave today' : `Team on leave ${formatDate(data.focusDay, 'EEE d MMM')}`}
            description={isToday ? undefined : 'Today is not a working day, so this shows the next one.'}
            icon={<UserCheck className="size-4" aria-hidden="true" />}
          />
          {data.onLeaveToday.length === 0 ? (
            <p className="text-sm text-ink-muted">The whole team is in.</p>
          ) : (
            <PeopleOffList people={data.onLeaveToday} showTeam={false} />
          )}
        </Card>
      </div>

      <Card className="mt-6" aria-labelledby="week-heading">
        <CardHeader
          id="week-heading"
          title="This week's absences"
          description={`${formatDate(data.week.from, 'd MMM')} – ${formatDate(data.week.to, 'd MMM yyyy')} · dashed = awaiting approval`}
          icon={<CalendarRange className="size-4" aria-hidden="true" />}
          action={
            <ButtonLink to="/calendar?view=week" variant="ghost" size="sm">
              Team calendar
            </ButtonLink>
          }
        />
        {data.weekEntries.length === 0 ? (
          <EmptyState compact title="No absences this week" description="Nobody on your team has leave booked this week." />
        ) : (
          <WeekStrip week={data.week} entries={data.weekEntries} people={data.team} holidays={data.weekHolidays} today={data.today} />
        )}
      </Card>

      {data.myUpcoming.length > 0 && (
        <p className="mt-6 text-sm text-ink-muted">
          Your own next leave:{' '}
          <Link to="/my-leaves" className="font-medium text-brand-700 underline-offset-2 hover:underline dark:text-brand-300">
            {formatShortRange(data.myUpcoming[0].from, data.myUpcoming[0].to)} ({data.myUpcoming[0].status})
          </Link>
        </p>
      )}
    </div>
  );
}
