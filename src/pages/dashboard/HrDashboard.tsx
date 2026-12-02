import { ChartColumn, ChartPie, Clock, PartyPopper, SquareCheckBig, TrendingUp, UserCheck, Users } from 'lucide-react';
import { api } from '../../services';
import { useApi } from '../../hooks/useApi';
import { useSession } from '../../context/AuthContext';
import { formatDate, greetingFor, relativeDayLabel } from '../../lib/dates';
import { firstName, formatHours, formatNumber, formatPercent } from '../../lib/format';
import { cx } from '../../lib/cx';
import { HOLIDAY_TONE } from '../../lib/colors';
import { HOLIDAY_KIND_META } from '../../lib/leaveMeta';
import { ButtonLink } from '../../components/ui/Button';
import { Card, CardHeader } from '../../components/ui/Card';
import { ErrorState } from '../../components/ui/ErrorState';
import { PageHeader } from '../../components/ui/PageHeader';
import { StatCard } from '../../components/ui/StatCard';
import { LeaveTypeDonut, MonthlyLeaveChart, TypeLegend } from '../../components/charts/Charts';
import { PeopleOffList } from '../../components/leave/PeopleOff';
import { DashboardSkeleton } from './EmployeeDashboard';

export function HrDashboard() {
  const { user } = useSession();
  const dashboard = useApi(() => api.dashboard.hr(), [user.id]);

  if (dashboard.initialLoading) return <DashboardSkeleton />;
  if (!dashboard.data) return <ErrorState error={dashboard.error} onRetry={dashboard.reload} />;
  const data = dashboard.data;
  const { kpis } = data.summary;
  const isToday = data.focusDay === data.today;
  const presence = data.headcount ? (data.headcount - data.onLeaveToday.length) / data.headcount : null;

  return (
    <div className="animate-fade-in">
      <PageHeader
        eyebrow={formatDate(data.today, 'EEEE, d MMMM')}
        title={`${greetingFor()}, ${firstName(user.name)}`}
        description={`Company-wide leave for ${data.year} at Brightline Technologies.`}
        actions={
          <>
            <ButtonLink to="/employees" variant="secondary" icon={<Users className="size-4" aria-hidden="true" />}>
              Balances
            </ButtonLink>
            <ButtonLink to="/reports" icon={<ChartColumn className="size-4" aria-hidden="true" />}>
              Reports
            </ButtonLink>
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <StatCard
          label="Employees"
          value={data.headcount}
          hint={`${data.teams.length} teams`}
          icon={<Users className="size-5" aria-hidden="true" />}
          to="/employees"
          testId="stat-headcount"
        />
        <StatCard
          label={isToday ? 'Off today' : `Off ${formatDate(data.focusDay, 'EEE d MMM')}`}
          value={data.onLeaveToday.length}
          hint={presence !== null ? `${formatPercent(presence)} attendance` : undefined}
          icon={<UserCheck className="size-5" aria-hidden="true" />}
          iconClass="bg-sky-50 text-sky-800 dark:bg-sky-400/10 dark:text-sky-300"
          testId="stat-off"
        />
        <StatCard
          label="Pending requests"
          value={data.pendingCount}
          hint="across all teams"
          icon={<SquareCheckBig className="size-5" aria-hidden="true" />}
          iconClass="bg-amber-50 text-amber-800 dark:bg-amber-400/10 dark:text-amber-300"
          to="/approvals?scope=all"
          testId="stat-pending-all"
        />
        <StatCard
          label={`Leave days taken in ${data.year}`}
          value={formatNumber(kpis.approvedDays)}
          hint={`${formatNumber(Math.round(kpis.avgDaysPerEmployee * 10) / 10)} per person · ${formatPercent(kpis.approvalRate)} approved`}
          icon={<TrendingUp className="size-5" aria-hidden="true" />}
          iconClass="bg-violet-50 text-violet-800 dark:bg-violet-400/10 dark:text-violet-300"
          testId="stat-days"
        />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2" aria-labelledby="by-month-heading">
          <CardHeader
            id="by-month-heading"
            title="Leaves by month"
            description={`Approved leave days in ${data.year}, by type`}
            icon={<ChartColumn className="size-4" aria-hidden="true" />}
          />
          <MonthlyLeaveChart months={data.summary.months} title={`Approved leave days per month in ${data.year}`} />
        </Card>
        <Card aria-labelledby="by-type-heading">
          <CardHeader
            id="by-type-heading"
            title="Leaves by type"
            description={`Share of days in ${data.year}`}
            icon={<ChartPie className="size-4" aria-hidden="true" />}
          />
          <LeaveTypeDonut byType={data.summary.byType} title={`Approved leave days by type in ${data.year}`} />
          <div className="mt-4">
            <TypeLegend byType={data.summary.byType} />
          </div>
        </Card>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card aria-labelledby="off-today-heading">
          <CardHeader
            id="off-today-heading"
            title={isToday ? 'Who is off today' : `Who is off ${formatDate(data.focusDay, 'EEE d MMM')}`}
            description={isToday ? `${data.onLeaveToday.length} of ${data.headcount} people` : 'Today is not a working day, so this shows the next one.'}
            icon={<UserCheck className="size-4" aria-hidden="true" />}
            action={
              <ButtonLink to="/calendar" variant="ghost" size="sm">
                Calendar
              </ButtonLink>
            }
          />
          {data.onLeaveToday.length === 0 ? (
            <p className="text-sm text-ink-muted">Everyone is in today.</p>
          ) : (
            <PeopleOffList people={data.onLeaveToday} />
          )}
        </Card>
        <Card aria-labelledby="hr-holidays-heading">
          <CardHeader
            id="hr-holidays-heading"
            title="Coming up"
            description={`Average decision time: ${formatHours(kpis.avgDecisionHours)}`}
            icon={<PartyPopper className="size-4" aria-hidden="true" />}
            action={
              <ButtonLink to="/holidays" variant="ghost" size="sm">
                Manage holidays
              </ButtonLink>
            }
          />
          <ul className="space-y-2.5">
            {data.upcomingHolidays.map((holiday) => (
              <li key={holiday.id} className="flex items-center gap-3">
                <span className={cx('grid size-11 shrink-0 place-items-center rounded-xl', HOLIDAY_TONE[holiday.kind].tile)}>
                  <span className="text-center leading-none">
                    <span className="block text-[10px] font-semibold uppercase">{formatDate(holiday.date, 'MMM')}</span>
                    <span className="block text-base font-bold tabular">{formatDate(holiday.date, 'd')}</span>
                  </span>
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-ink">{holiday.name}</p>
                  <p className="text-xs text-ink-muted">
                    {HOLIDAY_KIND_META[holiday.kind].label} · {formatDate(holiday.date, 'EEEE')}
                  </p>
                </div>
                <span className="flex shrink-0 items-center gap-1 text-xs text-ink-muted">
                  <Clock className="size-3.5" aria-hidden="true" />
                  {relativeDayLabel(holiday.date, data.today)}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}
