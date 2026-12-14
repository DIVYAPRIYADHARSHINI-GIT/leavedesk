import { useState } from 'react';
import { ArrowUpRight, CalendarCheck2, CalendarDays, CalendarX2, Clock3, MapPin, Plus, Search, Video } from 'lucide-react';
import { buttonClass, Button } from '../src/components/ui/Button';
import type { InterviewStatus, InterviewSummary } from '../src/lib/recruitmentTypes';
import { useResource } from './api';
import { byStart, istDate, istTime, statusLabel } from './model';
import { Avatar, DetailLink, Empty, Issue, Load, Notice, Status, Title, useNow } from './ui';

export function ScheduleLink() {
  return <a href="#interviews/new" className={buttonClass('primary', 'lg')} data-testid="schedule-interview"><Plus size={18} aria-hidden="true" /> Schedule interview</a>;
}

export function Interviews({ manager }: { manager: boolean }) {
  const resource = useResource<{ interviews: InterviewSummary[] }>('/interviews');
  const [period, setPeriod] = useState<'upcoming' | 'past'>('upcoming');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<InterviewStatus | ''>('');
  const now = useNow();
  const rows = resource.state === 'ready' ? resource.data.interviews : [];
  const results = rows.filter((row) => {
    const upcoming = Date.parse(row.startsAt) >= now;
    const matchesPeriod = period === 'upcoming' ? upcoming : !upcoming;
    const matchesQuery = !query.trim() || [row.candidateName, row.position, row.round].some((field) => field.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
    return matchesPeriod && matchesQuery && (!status || row.status === status);
  }).sort(period === 'upcoming' ? byStart : (a, b) => byStart(b, a));
  const metrics = [
    { label: 'Upcoming', value: rows.filter((row) => row.status === 'scheduled' && Date.parse(row.startsAt) >= now).length, note: 'Scheduled from now', icon: CalendarDays, tone: 'brand' },
    { label: 'Completed', value: rows.filter((row) => row.status === 'completed').length, note: 'Across all dates', icon: CalendarCheck2, tone: 'completed' },
    { label: 'Cancelled', value: rows.filter((row) => row.status === 'cancelled').length, note: 'Across all dates', icon: CalendarX2, tone: 'cancelled' },
  ];
  return <>
    <Title eyebrow="Recruitment workspace" title={manager ? 'Interviews' : 'My interviews'} actions={manager && <ScheduleLink />}>
      {manager ? 'Plan interview rounds and keep track of every candidate conversation.' : 'View the interviews you’ve been assigned to. This view is read-only.'}
    </Title>
    <Notice />
    {manager && <dl className="r-metrics" data-testid="interview-metrics" aria-label="Interview totals">
      {metrics.map(({ label, value, note, icon: Icon, tone }) => <div className="r-card r-metric" key={label}>
        <dt>{label}</dt><dd className="tabular">{resource.state === 'ready' ? value : <><span aria-hidden="true">—</span><span className="sr-only">Unavailable</span></>}<span className="r-metric-note">{note}</span></dd>
        <dd className={`r-icon-box r-metric-icon r-${tone}`} aria-hidden="true"><Icon size={19} /></dd>
      </div>)}
    </dl>}
    <section className="r-card r-list-panel" aria-labelledby="list-title" data-testid="interview-list">
      <div className="r-section-head"><div><h2 id="list-title">{manager ? 'Interview schedule' : 'Your schedule'}</h2><p>All dates and times are shown in India Standard Time.</p></div>
        {manager && <a href="#calendar" className="r-text-link" data-testid="open-calendar">View calendar <ArrowUpRight size={15} aria-hidden="true" /></a>}
      </div>
      <div className="r-list-toolbar">
        <div className="r-segment" role="group" aria-label="Interview time period" aria-describedby="period-hint">
          <button type="button" aria-pressed={period === 'upcoming'} onClick={() => setPeriod('upcoming')} data-testid="period-upcoming">Upcoming</button>
          <button type="button" aria-pressed={period === 'past'} onClick={() => setPeriod('past')} data-testid="period-past">Past</button>
        </div>
        <span className="sr-only" id="period-hint">Grouped by start time, regardless of status.</span>
        {manager && <div className="r-filters" role="search" aria-label="Filter interviews">
          <label className="r-search"><Search size={17} aria-hidden="true" /><span className="sr-only">Search by candidate, position or round</span><input className="r-control" type="search" placeholder="Candidate, position or round" value={query} onChange={(e) => setQuery(e.target.value)} data-testid="interview-search" /></label>
          <label><span className="sr-only">Filter by status</span><select className="r-control" value={status} onChange={(e) => setStatus(e.target.value as InterviewStatus | '')} data-testid="status-filter"><option value="">All statuses</option>{Object.entries(statusLabel).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        </div>}
      </div>
      {resource.state === 'loading' && <Load>Loading interviews…</Load>}
      {resource.state === 'error' && <div className="r-section-pad"><Issue error={resource.error} retry={resource.reload} /></div>}
      {resource.state === 'ready' && (results.length ? <>
        <div className="r-table-head r-list-grid" aria-hidden="true"><span>Candidate / Position</span><span>Date &amp; time</span><span>Round / Format</span><span>Status</span><span /></div>
        <ul role="list" aria-label="Interviews" className="r-rows" data-testid="interview-rows">
          {results.map((row) => {
            const Medium = row.locationType === 'online' ? Video : MapPin;
            return <li className="r-list-row r-list-grid" key={row.id} data-testid="interview-row">
              <div className="r-person r-row-person"><Avatar name={row.candidateName} /><div><strong>{row.candidateName}</strong><span>{row.position}</span></div></div>
              <div className="r-row-when"><strong>{istDate(row.startsAt)}</strong><span><Clock3 size={13} aria-hidden="true" /> {istTime(row.startsAt)} IST · {row.durationMinutes} min</span></div>
              <div className="r-row-format"><strong>{row.round}</strong><span><Medium size={14} aria-hidden="true" /> {row.locationType === 'online' ? 'Online' : 'Office'}</span></div>
              <div className="r-row-status"><Status value={row.status} /></div>
              <DetailLink id={row.id} name={row.candidateName} />
            </li>;
          })}
        </ul>
        <p className="r-list-count" role="status">{results.length} {results.length === 1 ? 'interview' : 'interviews'} · {period === 'upcoming' ? 'Upcoming' : 'Past'}</p>
      </> : <Empty title={query.trim() || status ? 'No matching interviews' : `No ${period} interviews`}
        action={(query.trim() || status) && <Button variant="secondary" onClick={() => { setQuery(''); setStatus(''); }} data-testid="clear-filters">Clear filters</Button>}>
        <span role="status">{query.trim() || status ? 'Try a different search or change the status filter.' : period === 'upcoming' ? (manager ? 'New interviews will appear here once scheduled.' : 'New assignments will appear here once scheduled.') : 'Interviews whose start time has passed will appear here.'}</span>
      </Empty>)}
    </section>
  </>;
}
