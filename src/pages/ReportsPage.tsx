import { useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { ChartColumn, ChartPie, Clock, Download, FileSpreadsheet, Percent, TrendingUp, Users } from 'lucide-react';
import type { LeaveTypeId } from '../types';
import { LEAVE_TYPES } from '../types';
import { api, errorMessage } from '../services';
import { useApi } from '../hooks/useApi';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useDirectory } from '../context/DirectoryContext';
import { formatDateTime, todayISO, yearOf } from '../lib/dates';
import { downloadCsv, toCsv } from '../lib/csv';
import { formatHours, formatNumber, formatPercent } from '../lib/format';
import { HALF_DAY_META, LEAVE_TYPE_META, STATUS_META } from '../lib/leaveMeta';
import { LeaveTypeDonut, MonthlyLeaveChart, TeamBarChart, TypeLegend } from '../components/charts/Charts';
import { Button } from '../components/ui/Button';
import { Card, CardHeader } from '../components/ui/Card';
import { ErrorState } from '../components/ui/ErrorState';
import { Field, Select } from '../components/ui/Field';
import { PageHeader } from '../components/ui/PageHeader';
import { CardSkeleton, LoadingRegion, Skeleton } from '../components/ui/Skeleton';
import { StatCard } from '../components/ui/StatCard';
import { useToast } from '../components/ui/Toast';

export function ReportsPage() {
  useDocumentTitle('Reports');
  const { teams, teamById } = useDirectory();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const currentYear = yearOf(todayISO());
  const year = Number(params.get('year')) || currentYear;
  const teamId = params.get('team') ?? '';
  const type = (LEAVE_TYPES as string[]).includes(params.get('type') ?? '') ? (params.get('type') as LeaveTypeId) : '';
  const query = { year, teamId: teamId || undefined, type: type || undefined };
  const report = useApi(() => api.reports.leaveSummary(query), [year, teamId, type]);

  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  const scopeLabel = [teamId ? teamById.get(teamId)?.name : 'All teams', type ? LEAVE_TYPE_META[type].label : 'all leave types'].join(', ');
  const fileSuffix = `${year}${teamId ? `_${(teamById.get(teamId)?.name ?? teamId).replace(/[^A-Za-z0-9]+/g, '-')}` : ''}${type ? `_${type}` : ''}`;
  const data = report.data;
  const totals = useMemo(() => {
    if (!data) return null;
    return {
      days: LEAVE_TYPES.reduce<Record<LeaveTypeId, number>>((acc, t) => ({ ...acc, [t]: data.months.reduce((s, m) => s + m.days[t], 0) }), { casual: 0, sick: 0, earned: 0 }),
      total: data.months.reduce((s, m) => s + m.totalDays, 0),
    };
  }, [data]);

  const exportMonthly = () => {
    if (!data || !totals) return;
    const header = ['Month', ...LEAVE_TYPES.map((t) => `${LEAVE_TYPE_META[t].label} (days)`), 'Total days', 'People on leave', 'Requests'];
    const rows = data.months.map((m) => [`${m.label} ${year}`, ...LEAVE_TYPES.map((t) => m.days[t]), m.totalDays, m.people, m.requests]);
    rows.push(['Total', ...LEAVE_TYPES.map((t) => totals.days[t]), totals.total, '', '']);
    downloadCsv(`LeaveDesk_Monthly_Summary_${fileSuffix}.csv`, toCsv(header, rows));
    toast.success('Monthly summary exported', `LeaveDesk_Monthly_Summary_${fileSuffix}.csv`);
  };

  const exportEmployees = () => {
    if (!data) return;
    const header = ['Employee', 'Team', ...LEAVE_TYPES.map((t) => `${LEAVE_TYPE_META[t].label} (days)`), 'Total days', 'Requests'];
    const rows = data.byEmployee.map((row) => [row.name, row.teamName, ...LEAVE_TYPES.map((t) => row.days[t]), row.totalDays, row.requests]);
    downloadCsv(`LeaveDesk_Employee_Summary_${fileSuffix}.csv`, toCsv(header, rows));
    toast.success('Employee summary exported', `LeaveDesk_Employee_Summary_${fileSuffix}.csv`);
  };

  const exportRecords = async () => {
    try {
      const records = await api.reports.leaveRecords(query);
      const header = ['Reference', 'Employee', 'Team', 'Leave type', 'From', 'To', 'Half day', 'Days', 'Status', 'Reason', 'Applied at', 'Approver', 'Decided by', 'Decided at', 'Decision comment'];
      const rows = records.map(({ request, employeeName, teamName, approverName, decidedByName }) => [
        request.id,
        employeeName,
        teamName,
        LEAVE_TYPE_META[request.type].label,
        request.from,
        request.to,
        request.halfDay ? HALF_DAY_META[request.halfDay].label : '',
        request.days,
        STATUS_META[request.status].label,
        request.reason,
        formatDateTime(request.appliedAt),
        approverName ?? '',
        decidedByName ?? '',
        request.decidedAt ? formatDateTime(request.decidedAt) : '',
        request.decisionComment ?? '',
      ]);
      downloadCsv(`LeaveDesk_Leave_Records_${fileSuffix}.csv`, toCsv(header, rows));
      toast.success(`${records.length} leave records exported`, `LeaveDesk_Leave_Records_${fileSuffix}.csv`);
    } catch (error) {
      toast.error("Couldn't export records", errorMessage(error));
    }
  };

  return (
    <div className="animate-fade-in">
      <PageHeader
        title="Reports"
        description="Approved leave, counted in working days and split across months. Export any view as CSV."
        actions={
          <>
            <Button variant="secondary" onClick={exportRecords} icon={<FileSpreadsheet className="size-4" aria-hidden="true" />} data-testid="export-records">
              All records
            </Button>
            <Button onClick={exportMonthly} disabled={!data} icon={<Download className="size-4" aria-hidden="true" />} data-testid="export-monthly">
              Export CSV
            </Button>
          </>
        }
      />

      <div className="mb-6 grid gap-3 rounded-2xl border border-line bg-surface p-4 shadow-card sm:grid-cols-3">
        <Field label="Year">
          <Select value={String(year)} onChange={(event) => setParam('year', event.target.value === String(currentYear) ? '' : event.target.value)} data-testid="report-year">
            {[currentYear - 1, currentYear, currentYear + 1].map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Team">
          <Select value={teamId} onChange={(event) => setParam('team', event.target.value)} data-testid="report-team">
            <option value="">All teams</option>
            {teams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Leave type">
          <Select value={type} onChange={(event) => setParam('type', event.target.value)} data-testid="report-type">
            <option value="">All types</option>
            {LEAVE_TYPES.map((t) => (
              <option key={t} value={t}>
                {LEAVE_TYPE_META[t].label}
              </option>
            ))}
          </Select>
        </Field>
      </div>

      {report.initialLoading ? (
        <LoadingRegion label="Loading report" className="space-y-6">
          <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-36 rounded-2xl" />
            ))}
          </div>
          <CardSkeleton lines={8} />
        </LoadingRegion>
      ) : !data || !totals ? (
        <ErrorState error={report.error} onRetry={report.reload} />
      ) : (
        <div className={report.loading ? 'opacity-70 transition-opacity' : 'transition-opacity'}>
          <p className="sr-only" aria-live="polite">
            Showing {scopeLabel} for {year}.
          </p>
          <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
            <StatCard label="Leave days taken" value={formatNumber(data.kpis.approvedDays)} hint={`${formatNumber(Math.round(data.kpis.avgDaysPerEmployee * 10) / 10)} per person`} icon={<TrendingUp className="size-5" aria-hidden="true" />} testId="kpi-days" />
            <StatCard label="Requests" value={data.kpis.requests} hint={`${data.kpis.pending} still pending`} icon={<FileSpreadsheet className="size-5" aria-hidden="true" />} iconClass="bg-sky-50 text-sky-800 dark:bg-sky-400/10 dark:text-sky-300" />
            <StatCard label="Approval rate" value={formatPercent(data.kpis.approvalRate)} hint="of decided requests" icon={<Percent className="size-5" aria-hidden="true" />} iconClass="bg-emerald-50 text-emerald-800 dark:bg-emerald-400/10 dark:text-emerald-300" />
            <StatCard label="Average decision time" value={formatHours(data.kpis.avgDecisionHours)} hint="from request to decision" icon={<Clock className="size-5" aria-hidden="true" />} iconClass="bg-amber-50 text-amber-800 dark:bg-amber-400/10 dark:text-amber-300" />
          </div>

          <div className="mt-6 grid gap-6 xl:grid-cols-3">
            <Card className="xl:col-span-2" aria-labelledby="report-month-heading">
              <CardHeader id="report-month-heading" title="Leave days by month" description={scopeLabel} icon={<ChartColumn className="size-4" aria-hidden="true" />} />
              <MonthlyLeaveChart months={data.months} title={`Approved leave days per month, ${scopeLabel}, ${year}`} height={300} />
            </Card>
            <Card aria-labelledby="report-type-heading">
              <CardHeader id="report-type-heading" title="By leave type" icon={<ChartPie className="size-4" aria-hidden="true" />} />
              <LeaveTypeDonut byType={data.byType} title={`Approved leave days by type, ${year}`} />
              <div className="mt-4">
                <TypeLegend byType={data.byType} />
              </div>
            </Card>
          </div>

          <Card className="mt-6" padded={false} aria-labelledby="monthly-table-heading">
            <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-5 sm:px-6">
              <div>
                <h2 id="monthly-table-heading" className="text-[15px] font-semibold text-ink">
                  Monthly leave summary
                </h2>
                <p className="text-sm text-ink-muted">
                  {scopeLabel}, {year}. Generated {formatDateTime(data.generatedAt)}.
                </p>
              </div>
              <Button variant="secondary" size="sm" onClick={exportMonthly} icon={<Download className="size-4" aria-hidden="true" />}>
                CSV
              </Button>
            </div>
            {/* Scrolls sideways on phones; focusable so keyboard users can scroll it (WCAG 2.1.1). */}
            <div className="ld-scroll mt-4 overflow-x-auto" tabIndex={0} role="region" aria-label={`Monthly leave summary for ${year}`}>
              <table className="w-full min-w-[40rem] text-sm" data-testid="monthly-table">
                <caption className="sr-only">Monthly leave summary for {year}</caption>
                <thead>
                  <tr className="border-y border-line bg-surface-2/60 text-xs font-semibold uppercase tracking-wide text-ink-muted">
                    <th scope="col" className="px-5 py-3 text-left sm:px-6">
                      Month
                    </th>
                    {LEAVE_TYPES.map((t) => (
                      <th scope="col" key={t} className="px-4 py-3 text-right">
                        {LEAVE_TYPE_META[t].short}
                      </th>
                    ))}
                    <th scope="col" className="px-4 py-3 text-right">
                      Total days
                    </th>
                    <th scope="col" className="px-4 py-3 text-right">
                      People
                    </th>
                    <th scope="col" className="px-5 py-3 text-right sm:px-6">
                      Requests
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.months.map((m) => (
                    <tr key={m.month} className="border-b border-line last:border-0 hover:bg-surface-2/50">
                      <th scope="row" className="px-5 py-2.5 text-left font-medium text-ink sm:px-6">
                        {m.label}
                      </th>
                      {LEAVE_TYPES.map((t) => (
                        <td key={t} className="px-4 py-2.5 text-right text-ink tabular">
                          {m.days[t] ? formatNumber(m.days[t]) : <span className="text-ink-subtle">0</span>}
                        </td>
                      ))}
                      <td className="px-4 py-2.5 text-right font-semibold text-ink tabular">{formatNumber(m.totalDays)}</td>
                      <td className="px-4 py-2.5 text-right text-ink-muted tabular">{m.people}</td>
                      <td className="px-5 py-2.5 text-right text-ink-muted tabular sm:px-6">{m.requests}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-line-strong bg-surface-2/40 font-semibold">
                    <th scope="row" className="px-5 py-3 text-left text-ink sm:px-6">
                      Total
                    </th>
                    {LEAVE_TYPES.map((t) => (
                      <td key={t} className="px-4 py-3 text-right text-ink tabular">
                        {formatNumber(totals.days[t])}
                      </td>
                    ))}
                    <td className="px-4 py-3 text-right text-ink tabular" data-testid="monthly-total">
                      {formatNumber(totals.total)}
                    </td>
                    <td className="px-4 py-3" />
                    <td className="px-5 py-3 sm:px-6" />
                  </tr>
                </tfoot>
              </table>
            </div>
          </Card>

          <div className="mt-6 grid gap-6 xl:grid-cols-2">
            <Card aria-labelledby="team-chart-heading">
              <CardHeader id="team-chart-heading" title="Days per person, by team" description="Approved days divided by team size" icon={<Users className="size-4" aria-hidden="true" />} />
              <TeamBarChart rows={data.byTeam} title={`Approved leave days per person by team, ${year}`} />
            </Card>
            <Card padded={false} aria-labelledby="top-heading">
              <div className="flex items-center justify-between gap-3 px-5 pt-5 sm:px-6">
                <h2 id="top-heading" className="text-[15px] font-semibold text-ink">
                  By employee
                </h2>
                <Button variant="secondary" size="sm" onClick={exportEmployees} icon={<Download className="size-4" aria-hidden="true" />}>
                  CSV
                </Button>
              </div>
              {/* Scrollable, so it must be reachable by keyboard to scroll with the arrow keys (WCAG 2.1.1).
                  Its own name, so it doesn't duplicate the "By employee" section landmark around it. */}
              <div className="ld-scroll mt-3 max-h-80 overflow-auto focus-visible:outline-2 focus-visible:-outline-offset-2" tabIndex={0} role="region" aria-label={`Table of approved leave days by employee, ${year}`}>
                <table className="w-full text-sm">
                  <caption className="sr-only">Approved leave days by employee, {year}</caption>
                  <thead className="sticky top-0 bg-surface">
                    <tr className="border-y border-line text-xs font-semibold uppercase tracking-wide text-ink-muted">
                      <th scope="col" className="px-5 py-2.5 text-left sm:px-6">
                        Employee
                      </th>
                      {LEAVE_TYPES.map((t) => (
                        <th scope="col" key={t} className="px-3 py-2.5 text-right">
                          {LEAVE_TYPE_META[t].short}
                        </th>
                      ))}
                      <th scope="col" className="px-5 py-2.5 text-right sm:px-6">
                        Total
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.byEmployee.map((row) => (
                      <tr key={row.employeeId} className="border-b border-line last:border-0">
                        <th scope="row" className="px-5 py-2 text-left font-normal sm:px-6">
                          <span className="block font-medium text-ink">{row.name}</span>
                          <span className="block text-xs text-ink-muted">{row.teamName}</span>
                        </th>
                        {LEAVE_TYPES.map((t) => (
                          <td key={t} className="px-3 py-2 text-right text-ink tabular">
                            {formatNumber(row.days[t])}
                          </td>
                        ))}
                        <td className="px-5 py-2 text-right font-semibold text-ink tabular sm:px-6">{formatNumber(row.totalDays)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}
