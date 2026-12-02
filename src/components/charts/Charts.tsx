// Recharts wrappers that share one look. Every chart has a text alternative (a visually hidden
// table of the same numbers), because a chart alone is not accessible.

import { Bar, BarChart, CartesianGrid, Legend, Pie, PieChart, Tooltip, XAxis, YAxis } from 'recharts';
import type { LeaveTypeId, MonthlySummaryRow } from '../../types';
import { LEAVE_TYPES } from '../../types';
import { formatNumber } from '../../lib/format';
import { LEAVE_TYPE_META } from '../../lib/leaveMeta';
import { useChartTheme, type ChartTheme } from './ChartTheme';

function tooltipStyle(theme: ChartTheme) {
  return {
    contentStyle: {
      background: theme.tooltipBg,
      border: `1px solid ${theme.tooltipBorder}`,
      borderRadius: 12,
      color: theme.tooltipText,
      fontSize: 13,
      boxShadow: '0 10px 30px -12px rgb(15 23 42 / 0.35)',
      padding: '8px 12px',
    },
    labelStyle: { color: theme.tooltipText, fontWeight: 600, marginBottom: 4 },
    itemStyle: { color: theme.tooltipText, padding: '1px 0' },
    cursor: { fill: theme.cursor },
  };
}

export function MonthlyLeaveChart({
  months,
  height = 280,
  title,
}: {
  months: MonthlySummaryRow[];
  height?: number;
  title: string;
}) {
  const theme = useChartTheme();
  const data = months.map((m) => ({ label: m.label, ...m.days }));
  return (
    <figure className="relative m-0 min-w-0">
      <div style={{ height }} className="w-full" data-testid="chart-monthly">
        <BarChart data={data} responsive style={{ width: '100%', height: '100%' }} margin={{ top: 8, right: 8, bottom: 0, left: -18 }}>
          <CartesianGrid vertical={false} stroke={theme.grid} strokeDasharray="3 3" />
          <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: theme.axis, fontSize: 12 }} interval={0} />
          <YAxis tickLine={false} axisLine={false} tick={{ fill: theme.axis, fontSize: 12 }} allowDecimals={false} width={44} />
          <Tooltip {...tooltipStyle(theme)} formatter={(value, name) => [`${formatNumber(Number(value))} days`, String(name)]} />
          <Legend
            iconType="circle"
            iconSize={8}
            wrapperStyle={{ fontSize: 12, color: theme.axis, paddingTop: 8 }}
            formatter={(value) => <span style={{ color: theme.axis }}>{value}</span>}
          />
          {LEAVE_TYPES.map((type, index) => (
            <Bar
              key={type}
              dataKey={type}
              name={LEAVE_TYPE_META[type].short}
              stackId="days"
              fill={theme.typeColor(type)}
              radius={index === LEAVE_TYPES.length - 1 ? [5, 5, 0, 0] : [0, 0, 0, 0]}
              maxBarSize={34}
              {...theme.animation}
            />
          ))}
        </BarChart>
      </div>
      <figcaption className="sr-only">
        <table>
          <caption>{title}</caption>
          <thead>
            <tr>
              <th scope="col">Month</th>
              {LEAVE_TYPES.map((type) => (
                <th scope="col" key={type}>
                  {LEAVE_TYPE_META[type].label} days
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {months.map((m) => (
              <tr key={m.month}>
                <th scope="row">{m.label}</th>
                {LEAVE_TYPES.map((type) => (
                  <td key={type}>{formatNumber(m.days[type])}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </figcaption>
    </figure>
  );
}

export function LeaveTypeDonut({
  byType,
  height = 220,
  title,
}: {
  byType: { type: LeaveTypeId; days: number; requests: number }[];
  height?: number;
  title: string;
}) {
  const theme = useChartTheme();
  const total = byType.reduce((sum, row) => sum + row.days, 0);
  const data = byType.map((row) => ({
    name: LEAVE_TYPE_META[row.type].short,
    value: row.days,
    fill: theme.typeColor(row.type),
    type: row.type,
  }));
  return (
    <figure className="relative m-0 min-w-0">
      <div className="relative w-full" style={{ height }} data-testid="chart-by-type">
        <PieChart responsive style={{ width: '100%', height: '100%' }}>
          <Tooltip {...tooltipStyle(theme)} formatter={(value, name) => [`${formatNumber(Number(value))} days`, String(name)]} />
          <Pie
            data={total > 0 ? data : [{ name: 'None', value: 1, fill: theme.grid, type: 'casual' }]}
            dataKey="value"
            nameKey="name"
            innerRadius="62%"
            outerRadius="92%"
            paddingAngle={total > 0 ? 2 : 0}
            stroke="none"
            {...theme.animation}
          />
        </PieChart>
        <div className="pointer-events-none absolute inset-0 grid place-items-center text-center" aria-hidden="true">
          <span>
            <span className="block text-2xl font-semibold tracking-tight text-ink tabular">{formatNumber(total)}</span>
            <span className="block text-xs text-ink-muted">days taken</span>
          </span>
        </div>
      </div>
      <figcaption className="sr-only">
        <table>
          <caption>{title}</caption>
          <tbody>
            {byType.map((row) => (
              <tr key={row.type}>
                <th scope="row">{LEAVE_TYPE_META[row.type].label}</th>
                <td>{formatNumber(row.days)} days</td>
              </tr>
            ))}
          </tbody>
        </table>
      </figcaption>
    </figure>
  );
}

export function TeamBarChart({
  rows,
  height = 240,
  title,
}: {
  rows: { name: string; days: number; headcount: number }[];
  height?: number;
  title: string;
}) {
  const theme = useChartTheme();
  const data = rows.map((row) => ({
    name: row.name,
    perPerson: row.headcount ? Math.round((row.days / row.headcount) * 10) / 10 : 0,
    days: row.days,
  }));
  return (
    <figure className="relative m-0 min-w-0">
      <div className="w-full" style={{ height }} data-testid="chart-by-team">
        <BarChart data={data} layout="vertical" responsive style={{ width: '100%', height: '100%' }} margin={{ top: 4, right: 16, bottom: 4, left: 8 }}>
          <CartesianGrid horizontal={false} stroke={theme.grid} strokeDasharray="3 3" />
          <XAxis type="number" tickLine={false} axisLine={false} tick={{ fill: theme.axis, fontSize: 12 }} allowDecimals={false} />
          <YAxis type="category" dataKey="name" tickLine={false} axisLine={false} tick={{ fill: theme.axis, fontSize: 12 }} width={128} />
          <Tooltip
            {...tooltipStyle(theme)}
            formatter={(value, name) => [`${formatNumber(Number(value))} days`, name === 'perPerson' ? 'Per person' : String(name)]}
          />
          <Bar dataKey="perPerson" name="Per person" fill={theme.brand} radius={[0, 5, 5, 0]} maxBarSize={22} {...theme.animation} />
        </BarChart>
      </div>
      <figcaption className="sr-only">
        <table>
          <caption>{title}</caption>
          <tbody>
            {data.map((row) => (
              <tr key={row.name}>
                <th scope="row">{row.name}</th>
                <td>{formatNumber(row.perPerson)} days per person</td>
                <td>{formatNumber(row.days)} days in total</td>
              </tr>
            ))}
          </tbody>
        </table>
      </figcaption>
    </figure>
  );
}

export function TypeLegend({ byType }: { byType: { type: LeaveTypeId; days: number }[] }) {
  const total = byType.reduce((sum, row) => sum + row.days, 0);
  return (
    <ul className="space-y-2.5" aria-hidden="true">
      {byType.map((row) => (
        <li key={row.type} className="flex items-center justify-between gap-3 text-sm">
          <span className="flex items-center gap-2 text-ink">
            <span className={`size-2.5 rounded-full ${row.type === 'casual' ? 'bg-sky-500' : row.type === 'sick' ? 'bg-rose-500' : 'bg-violet-500'}`} />
            {LEAVE_TYPE_META[row.type].label}
          </span>
          <span className="text-ink-muted tabular">
            <span className="font-semibold text-ink">{formatNumber(row.days)}</span> days
            {total > 0 && <span className="ml-1.5 text-xs">({Math.round((row.days / total) * 100)}%)</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}
