import { useRef, useState, type KeyboardEvent } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, Clock3, Link2Off } from 'lucide-react';
import { Button } from '../src/components/ui/Button';
import type { InterviewSummary } from '../src/lib/recruitmentTypes';
import { useResource } from './api';
import { byStart, civilDateLabel, istDay, istTime, monthDays, monthLabel, shiftDay, shiftMonth } from './model';
import { ScheduleLink } from './Interviews';
import { DetailLink, Issue, Load, Notice, Status, Title, useNow } from './ui';

const weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export function Calendar() {
  const today = istDay(useNow());
  const [selection, setSelection] = useState(today);
  const month = selection.slice(0, 7);
  const resource = useResource<{ interviews: InterviewSummary[] }>(`/calendar?month=${month}`);
  const grid = useRef<HTMLTableElement>(null);
  const days = monthDays(month);
  const entries = new Map<string, InterviewSummary[]>();
  if (resource.state === 'ready') {
    for (const row of [...resource.data.interviews].sort(byStart)) {
      const key = istDay(row.startsAt);
      entries.set(key, [...(entries.get(key) ?? []), row]);
    }
  }
  const agenda = entries.get(selection) ?? [];

  function focusDay(day: string) {
    setSelection(day);
    requestAnimationFrame(() => grid.current?.querySelector<HTMLButtonElement>(`[data-day="${day}"]`)?.focus());
  }

  function onDayKey(event: KeyboardEvent<HTMLButtonElement>, day: string, index: number) {
    const offsets: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, Home: -(index % 7), End: 6 - (index % 7) };
    let next: string;
    if (event.key === 'PageUp' || event.key === 'PageDown') next = `${shiftMonth(month, event.key === 'PageUp' ? -1 : 1)}-01`;
    else if (Object.hasOwn(offsets, event.key)) next = shiftDay(day, offsets[event.key]);
    else return;
    event.preventDefault();
    focusDay(next);
  }

  return <>
    <Title eyebrow="Recruitment workspace" title="Interview Calendar" actions={<ScheduleLink />}>See interview rounds by date in a shared sandbox schedule.</Title>
    <Notice />
    <section className="r-card r-calendar" aria-labelledby="calendar-month" data-testid="interview-calendar">
      <div className="r-section-head r-cal-top">
        <div><p className="r-eyebrow">Month view</p><h2 id="calendar-month" aria-live="polite" data-testid="calendar-month">{monthLabel(month)}</h2></div>
        <div className="r-actions">
          <Button variant="secondary" size="icon" aria-label="Previous month" data-testid="calendar-prev" onClick={() => setSelection(`${shiftMonth(month, -1)}-01`)}><ChevronLeft size={18} aria-hidden="true" /></Button>
          <Button variant="secondary" data-testid="calendar-today" onClick={() => setSelection(today)}>Today</Button>
          <Button variant="secondary" size="icon" aria-label="Next month" data-testid="calendar-next" onClick={() => setSelection(`${shiftMonth(month, 1)}-01`)}><ChevronRight size={18} aria-hidden="true" /></Button>
        </div>
      </div>
      <div className="r-cal-meta"><span><Clock3 size={15} aria-hidden="true" /> India Standard Time (IST)</span><span data-testid="calendar-connection"><Link2Off size={15} aria-hidden="true" /> Calendar: Not connected</span></div>
      <p id="calendar-hint" className="r-calendar-hint">Choose a date to see its interviews below. Use the arrow keys to move between dates, or Page Up and Page Down to change months.</p>
      <table className="r-cal-table" ref={grid} aria-labelledby="calendar-month" aria-describedby="calendar-hint">
        <thead><tr>{weekdays.map((day) => <th scope="col" key={day}><span className="sr-only">{day}</span><span aria-hidden="true">{day.slice(0, 3)}</span></th>)}</tr></thead>
        <tbody>{Array.from({ length: days.length / 7 }, (_, week) => <tr key={days[week * 7]}>
          {days.slice(week * 7, week * 7 + 7).map((day, column) => {
            const inside = day.startsWith(month);
            const events = entries.get(day) ?? [];
            const selected = day === selection;
            const summary = events.length === 1 ? '1 interview' : `${events.length} interviews`;
            return <td key={day} className={inside ? '' : 'r-outside'}>
              <button type="button" className="r-day" tabIndex={selected ? 0 : -1} data-day={day} data-testid="calendar-day" aria-pressed={selected}
                aria-current={day === today ? 'date' : undefined} aria-label={`${civilDateLabel(day)}${inside && resource.state === 'ready' ? `, ${summary}` : ''}`}
                onClick={() => focusDay(day)} onKeyDown={(e) => onDayKey(e, day, week * 7 + column)}>
                <span className="r-day-num">{Number(day.slice(-2))}</span>
                {events.length > 0 && <><span className="r-day-count" aria-hidden="true">{events.length}</span><span className="r-day-events" aria-hidden="true">
                  {events.slice(0, 2).map((item) => <span key={item.id} className="r-day-event">{istTime(item.startsAt)} · {item.candidateName}</span>)}
                  {events.length > 2 && <span className="r-day-more">+{events.length - 2} more</span>}
                </span></>}
              </button>
            </td>;
          })}
        </tr>)}</tbody>
      </table>
      <section className="r-section-pad r-agenda" aria-labelledby="agenda-title" data-testid="calendar-agenda">
        <h3 id="agenda-title" aria-live="polite"><CalendarDays size={18} aria-hidden="true" /> {civilDateLabel(selection)} <span className="r-pill r-brand">IST</span></h3>
        {resource.state === 'loading' && <Load>Loading interviews for this month…</Load>}
        {resource.state === 'error' && <Issue error={resource.error} retry={resource.reload} />}
        {resource.state === 'ready' && (agenda.length ? <ul role="list" className="r-agenda-list" aria-label="Interviews for selected date">
          {agenda.map((item) => <li key={item.id}><span className="r-agenda-time tabular">{istTime(item.startsAt)}</span><div><strong>{item.candidateName}</strong><p>{item.position} · {item.round}</p></div><Status value={item.status} /><DetailLink id={item.id} name={item.candidateName} context={`${item.round}, ${istTime(item.startsAt)} IST`} testId="calendar-event" /></li>)}
        </ul> : <p className="r-muted" role="status">No interviews on this date.</p>)}
      </section>
    </section>
  </>;
}
