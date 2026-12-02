import { useMemo, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { CalendarDays, ChevronLeft, ChevronRight, PartyPopper } from 'lucide-react';
import type { Holiday, ISODate } from '../types';
import { LEAVE_TYPES } from '../types';
import { api, type CalendarEntry } from '../services';
import { useApi } from '../hooks/useApi';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useIsDesktop } from '../hooks/useMediaQuery';
import { useSession } from '../context/AuthContext';
import { useDirectory } from '../context/DirectoryContext';
import {
  addDaysISO,
  addMonthsISO,
  eachDateISO,
  formatDate,
  formatDateRange,
  isValidISODate,
  isWeekendISO,
  monthGridDates,
  todayISO,
  weekRange,
} from '../lib/dates';
import { cx } from '../lib/cx';
import { HOLIDAY_TONE, TYPE_TONES } from '../lib/colors';
import { formatNumber, pluralize } from '../lib/format';
import { HALF_DAY_META, HOLIDAY_KIND_META, LEAVE_TYPE_META } from '../lib/leaveMeta';
import { describeDays } from '../lib/leaveRules';
import { holidaysByDate } from '../lib/workingDays';
import { CalendarGrid } from '../components/calendar/CalendarGrid';
import { Avatar } from '../components/ui/Avatar';
import { StatusBadge, TypeBadge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Drawer } from '../components/ui/Dialog';
import { ErrorState } from '../components/ui/ErrorState';
import { SegmentedControl, Select } from '../components/ui/Field';
import { PageHeader } from '../components/ui/PageHeader';
import { LoadingRegion, Skeleton } from '../components/ui/Skeleton';

type View = 'month' | 'week';

interface HoverState {
  entry: CalendarEntry;
  rect: DOMRect;
}

function EntryCard({ entry }: { entry: CalendarEntry }) {
  const { employeeById, teamById } = useDirectory();
  const employee = employeeById.get(entry.employeeId);
  return (
    <div className="w-72">
      <div className="flex items-center gap-3">
        {employee && <Avatar name={employee.name} id={employee.id} size="md" />}
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-ink">{employee?.name ?? 'Unknown'}</p>
          <p className="truncate text-xs text-ink-muted">
            {employee?.designation} · {employee ? teamById.get(employee.teamId)?.name : ''}
          </p>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        <TypeBadge type={entry.type} />
        <StatusBadge status={entry.status} />
      </div>
      <p className="mt-3 text-sm font-medium text-ink">{formatDateRange(entry.from, entry.to, true)}</p>
      <p className="text-xs text-ink-muted">
        {describeDays(entry.days)}
        {entry.halfDay && ` · ${HALF_DAY_META[entry.halfDay].label} (${HALF_DAY_META[entry.halfDay].hours})`}
      </p>
      {entry.reason ? (
        <p className="mt-2 rounded-lg bg-surface-2 px-2.5 py-1.5 text-xs text-ink-muted">“{entry.reason}”</p>
      ) : (
        <p className="mt-2 text-xs italic text-ink-subtle">Reason visible to their manager and HR</p>
      )}
    </div>
  );
}

function HoverCard({ hover }: { hover: HoverState | null }) {
  if (!hover) return null;
  const width = 304;
  const left = Math.min(Math.max(8, hover.rect.left + hover.rect.width / 2 - width / 2), window.innerWidth - width - 8);
  const below = hover.rect.bottom + 8;
  const above = hover.rect.top - 8;
  const placeAbove = below + 220 > window.innerHeight && above > 240;
  return (
    <div
      role="tooltip"
      id="calendar-hovercard"
      className="pointer-events-none fixed z-50 animate-fade-in rounded-xl border border-line bg-surface p-4 shadow-pop"
      style={{ left, top: placeAbove ? undefined : below, bottom: placeAbove ? window.innerHeight - above : undefined }}
      data-testid="hover-card"
    >
      <EntryCard entry={hover.entry} />
    </div>
  );
}

function LeaveChip({
  entry,
  date,
  onHover,
  onLeave,
  onSelect,
  compact,
}: {
  entry: CalendarEntry;
  date: ISODate;
  onHover: (entry: CalendarEntry, el: HTMLElement) => void;
  onLeave: () => void;
  onSelect: (entry: CalendarEntry) => void;
  compact?: boolean;
}) {
  const { employeeById } = useDirectory();
  const name = employeeById.get(entry.employeeId)?.name ?? 'Unknown';
  const first = name.split(' ')[0];
  const startsHere = entry.workingDates[0] === date;
  const endsHere = entry.workingDates[entry.workingDates.length - 1] === date;
  return (
    <button
      type="button"
      tabIndex={-1}
      onMouseEnter={(event) => onHover(entry, event.currentTarget)}
      onMouseLeave={onLeave}
      onClick={(event) => {
        event.stopPropagation();
        onSelect(entry);
      }}
      className={cx(
        'flex w-full min-w-0 items-center gap-1 border px-1.5 py-0.5 text-left text-[11px] font-medium leading-4 transition-shadow hover:shadow-sm',
        TYPE_TONES[entry.type].bar,
        entry.status === 'pending' && 'ld-tentative border-dashed',
        startsHere ? 'rounded-l-md' : 'rounded-l-sm border-l-0',
        endsHere ? 'rounded-r-md' : 'rounded-r-sm',
      )}
      // Starts with exactly what the chip shows ("PM Neha Gupta", or "PM Neha" on phones), so speech-input
      // users can say what they see (WCAG 2.5.3 Label in Name).
      aria-label={`${entry.halfDay ? `${entry.halfDay === 'first' ? 'AM' : 'PM'} ` : ''}${name}, ${LEAVE_TYPE_META[entry.type].label}${entry.halfDay ? `, ${HALF_DAY_META[entry.halfDay].label.toLowerCase()}` : ''}${entry.status === 'pending' ? ', awaiting approval' : ''}`}
      data-testid="calendar-chip"
    >
      {/* The space keeps "PM" and the name separate words in the text ("PM Neha", not "PMNeha");
          flex layout collapses it visually. */}
      {entry.halfDay && <span className="shrink-0 font-bold">{entry.halfDay === 'first' ? 'AM' : 'PM'}</span>}{' '}
      <span className="truncate">{compact ? first : name}</span>
    </button>
  );
}

function Legend() {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-ink-muted" aria-label="Legend">
      {LEAVE_TYPES.map((type) => (
        <span key={type} className="flex items-center gap-1.5">
          <span className={cx('h-3 w-5 rounded border', TYPE_TONES[type].bar)} aria-hidden="true" />
          {LEAVE_TYPE_META[type].short}
        </span>
      ))}
      <span className="flex items-center gap-1.5">
        <span className="ld-tentative h-3 w-5 rounded border border-dashed border-line-strong bg-surface-3" aria-hidden="true" />
        Awaiting approval
      </span>
      <span className="flex items-center gap-1.5">
        <span className="h-3 w-5 rounded bg-amber-100 ring-1 ring-amber-300 dark:bg-amber-400/20 dark:ring-amber-400/40" aria-hidden="true" />
        Public holiday
      </span>
    </div>
  );
}

function DayDetails({
  date,
  entries,
  holidays,
  onClose,
}: {
  date: ISODate | null;
  entries: CalendarEntry[];
  holidays: Holiday[];
  onClose: () => void;
}) {
  return (
    <Drawer open={date !== null} onClose={onClose} title={date ? formatDate(date, 'EEEE, d MMMM yyyy') : ''} description={date ? (entries.length ? `${pluralize(entries.length, 'person', 'people')} away` : 'Nobody is away') : undefined} width="24rem" testId="day-details">
      {holidays.length > 0 && (
        <ul className="mb-5 space-y-2">
          {holidays.map((holiday) => (
            <li key={holiday.id} className={cx('flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm ring-1 ring-inset', HOLIDAY_TONE[holiday.kind].chip)}>
              <PartyPopper className="size-4 shrink-0" aria-hidden="true" />
              <span className="font-medium">{holiday.name}</span>
              <span className="ml-auto text-xs">{HOLIDAY_KIND_META[holiday.kind].label}</span>
            </li>
          ))}
        </ul>
      )}
      {entries.length === 0 ? (
        <p className="text-sm text-ink-muted">{date && isWeekendISO(date) ? 'Weekend.' : 'Everyone is in.'}</p>
      ) : (
        <ul className="space-y-3">
          {entries.map((entry) => (
            <li key={entry.id} className="rounded-xl border border-line p-3.5">
              <EntryCard entry={entry} />
            </li>
          ))}
        </ul>
      )}
    </Drawer>
  );
}

export function CalendarPage() {
  useDocumentTitle('Team calendar');
  const { user, role } = useSession();
  const { teams, employeeById } = useDirectory();
  const isDesktop = useIsDesktop();
  const [params, setParams] = useSearchParams();
  const today = todayISO();

  const view: View = params.get('view') === 'week' ? 'week' : 'month';
  const anchorParam = params.get('date');
  const anchor = anchorParam && isValidISODate(anchorParam) ? anchorParam : today;
  const defaultTeam = role === 'hr' ? 'all' : user.teamId;
  const team = params.get('team') ?? defaultTeam;
  const teamId = team === 'all' ? undefined : team;

  const [activeDate, setActiveDate] = useState<ISODate>(anchor);
  const [hover, setHover] = useState<HoverState | null>(null);
  const [selectedDay, setSelectedDay] = useState<ISODate | null>(null);
  const [selectedEntry, setSelectedEntry] = useState<CalendarEntry | null>(null);
  const hoverTimer = useRef<number | null>(null);

  const range = useMemo(() => {
    if (view === 'week') return weekRange(anchor);
    const grid = monthGridDates(anchor);
    return { from: grid[0], to: grid[grid.length - 1] };
  }, [view, anchor]);

  const entries = useApi(() => api.calendar.list({ from: range.from, to: range.to, teamId }), [range.from, range.to, teamId]);
  const holidays = useApi(() => api.holidays.list(), []);
  const holidayMap = useMemo(() => holidaysByDate(holidays.data ?? []), [holidays.data]);

  const byDate = useMemo(() => {
    const map = new Map<ISODate, CalendarEntry[]>();
    for (const entry of entries.data ?? []) {
      for (const date of entry.workingDates) {
        const list = map.get(date) ?? [];
        list.push(entry);
        map.set(date, list);
      }
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.from.localeCompare(b.from) || a.id.localeCompare(b.id));
    }
    return map;
  }, [entries.data]);

  const setParam = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(patch)) {
      if (value === null) next.delete(key);
      else next.set(key, value);
    }
    setParams(next, { replace: true });
  };

  const go = (direction: -1 | 1) => {
    const next = view === 'week' ? addDaysISO(anchor, 7 * direction) : addMonthsISO(anchor, direction);
    setParam({ date: next });
    setActiveDate(next);
  };

  const showHover = (entry: CalendarEntry, el: HTMLElement) => {
    if (hoverTimer.current) window.clearTimeout(hoverTimer.current);
    hoverTimer.current = window.setTimeout(() => setHover({ entry, rect: el.getBoundingClientRect() }), 120);
  };
  const hideHover = () => {
    if (hoverTimer.current) window.clearTimeout(hoverTimer.current);
    hoverTimer.current = null;
    setHover(null);
  };

  const title =
    view === 'week'
      ? `${formatDate(range.from, 'd MMM')} – ${formatDate(range.to, 'd MMM yyyy')}`
      : formatDate(anchor, 'MMMM yyyy');

  const maxChips = isDesktop ? 3 : 2;
  const peopleInScope = teamId ? [...employeeById.values()].filter((e) => e.teamId === teamId) : [...employeeById.values()];
  const visibleEntries = entries.data ?? [];

  const dayLabel = (date: ISODate) => {
    const list = byDate.get(date) ?? [];
    const hols = holidayMap.get(date) ?? [];
    const parts = [formatDate(date, 'EEEE, d MMMM yyyy')];
    if (date === today) parts.push('today');
    for (const h of hols) parts.push(`${h.name} (${HOLIDAY_KIND_META[h.kind].label.toLowerCase()})`);
    parts.push(list.length ? `${pluralize(list.length, 'person', 'people')} away` : 'nobody away');
    return parts.join(', ');
  };

  const renderMonthDay = (date: ISODate): ReactNode => {
    const list = byDate.get(date) ?? [];
    const hols = holidayMap.get(date) ?? [];
    const shown = list.slice(0, maxChips);
    const extra = list.length - shown.length;
    return (
      <div className="mt-1 space-y-0.5">
        {hols.map((holiday) => (
          <p
            key={holiday.id}
            className={cx(
              'truncate rounded px-1 text-[10.5px] font-semibold leading-4',
              holiday.kind === 'public' ? 'text-amber-900 dark:text-amber-200' : 'text-teal-800 dark:text-teal-200',
            )}
            title={`${holiday.name} · ${HOLIDAY_KIND_META[holiday.kind].label}`}
            // Announced (with its kind) in the cell's screen-reader summary; hidden here so it is not read twice.
            aria-hidden="true"
          >
            {holiday.kind === 'optional' && <span aria-hidden="true">◦ </span>}
            {holiday.name}
          </p>
        ))}
        {shown.map((entry) => (
          <LeaveChip key={entry.id} entry={entry} date={date} onHover={showHover} onLeave={hideHover} onSelect={setSelectedEntry} compact={!isDesktop} />
        ))}
        {extra > 0 && <p className="px-1 text-[11px] font-semibold text-ink-muted">+{extra} more</p>}
      </div>
    );
  };

  const weekDays = eachDateISO(range.from, range.to);
  const weekPeople = peopleInScope
    .filter((person) => visibleEntries.some((entry) => entry.employeeId === person.id))
    .sort((a, b) => a.name.localeCompare(b.name));

  return (
    <div className="animate-fade-in">
      <PageHeader
        title="Team calendar"
        description="Who is away, colour-coded by leave type. Hover or tap a name for details."
      />

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1">
          <Button variant="secondary" size="icon" onClick={() => go(-1)} aria-label={view === 'week' ? 'Previous week' : 'Previous month'} data-testid="cal-prev">
            <ChevronLeft className="size-4" aria-hidden="true" />
          </Button>
          <Button variant="secondary" size="icon" onClick={() => go(1)} aria-label={view === 'week' ? 'Next week' : 'Next month'} data-testid="cal-next">
            <ChevronRight className="size-4" aria-hidden="true" />
          </Button>
          <Button
            variant="secondary"
            onClick={() => {
              setParam({ date: null });
              setActiveDate(today);
            }}
          >
            Today
          </Button>
        </div>
        <h2 className="min-w-0 text-lg font-semibold tracking-tight text-ink" aria-live="polite" data-testid="cal-title">
          {title}
        </h2>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <div className="w-48">
            <label htmlFor="team-filter" className="sr-only">
              Team
            </label>
            <Select id="team-filter" value={team} onChange={(event) => setParam({ team: event.target.value === defaultTeam ? null : event.target.value })} data-testid="team-filter">
              <option value="all">All teams</option>
              {teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </Select>
          </div>
          <SegmentedControl
            label="Calendar view"
            value={view}
            onChange={(value) => setParam({ view: value === 'week' ? 'week' : null })}
            options={[
              { value: 'month', label: 'Month' },
              { value: 'week', label: 'Week' },
            ]}
          />
        </div>
      </div>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <Legend />
        <p className="text-xs text-ink-muted">
          {pluralize(new Set(visibleEntries.map((e) => e.employeeId)).size, 'person', 'people')} away in this {view} ·{' '}
          {/* "1 person-day", "0.5 person-days": only exactly one is singular. */}
          {(() => {
            const personDays = visibleEntries
              .filter((e) => e.status === 'approved')
              .reduce((sum, e) => sum + e.workingDates.filter((d) => d >= range.from && d <= range.to).length * (e.days / Math.max(1, e.workingDates.length)), 0);
            return `${formatNumber(personDays)} ${personDays === 1 ? 'person-day' : 'person-days'} approved`;
          })()}
        </p>
      </div>

      {entries.error && !entries.data ? (
        <ErrorState error={entries.error} onRetry={entries.reload} />
      ) : entries.initialLoading || holidays.initialLoading ? (
        <LoadingRegion label="Loading calendar">
          <Skeleton className="h-[34rem] w-full rounded-2xl" />
        </LoadingRegion>
      ) : view === 'month' ? (
        <div className={cx('overflow-hidden rounded-2xl border border-line bg-surface shadow-card transition-opacity', entries.loading && 'opacity-70')}>
          <CalendarGrid
            month={anchor}
            today={today}
            activeDate={activeDate}
            onActiveDateChange={setActiveDate}
            onMonthChange={(date) => setParam({ date })}
            holidaysByDate={holidayMap}
            renderDay={renderMonthDay}
            dayLabel={dayLabel}
            onDayActivate={(date) => setSelectedDay(date)}
            label={`Team leave, ${formatDate(anchor, 'MMMM yyyy')}`}
            compact={!isDesktop}
          />
        </div>
      ) : (
        <div className={cx('overflow-hidden rounded-2xl border border-line bg-surface shadow-card transition-opacity', entries.loading && 'opacity-70')} data-testid="week-view">
          <div className="ld-scroll overflow-x-auto">
            <table className="w-full min-w-[46rem] border-collapse text-sm">
              <caption className="sr-only">Team leave for the week of {formatDate(range.from, 'd MMMM yyyy')}</caption>
              <thead>
                <tr className="border-b border-line">
                  <th scope="col" className="w-52 px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-ink-muted">
                    Person
                  </th>
                  {weekDays.map((date) => {
                    const hols = holidayMap.get(date) ?? [];
                    const isPublic = hols.some((h) => h.kind === 'public');
                    return (
                      <th
                        key={date}
                        scope="col"
                        className={cx('px-2 py-2.5 text-center align-top', isPublic && HOLIDAY_TONE.public.cell, isWeekendISO(date) && !isPublic && 'bg-surface-2/50')}
                      >
                        <button type="button" onClick={() => setSelectedDay(date)} className="mx-auto block rounded-lg px-1 hover:bg-surface-2">
                          <span className={cx('block text-xs font-semibold uppercase', isWeekendISO(date) ? 'text-ink-subtle' : 'text-ink-muted')}>{formatDate(date, 'EEE')}</span>
                          <span className={cx('mx-auto mt-0.5 grid size-7 place-items-center rounded-full text-sm font-semibold tabular', date === today ? 'bg-brand-600 text-white' : 'text-ink')}>
                            {formatDate(date, 'd')}
                          </span>
                          {/* Visible text first, then the details, so the name contains what is shown. */}
                          <span className="sr-only">{dayLabel(date).replace(formatDate(date, 'EEEE, d MMMM yyyy'), formatDate(date, 'MMMM yyyy'))}. Show who is away.</span>
                        </button>
                        {hols.map((h) => (
                          <span key={h.id} className={cx('mt-1 block truncate text-[10.5px] font-semibold', h.kind === 'public' ? 'text-amber-900 dark:text-amber-200' : 'text-teal-800 dark:text-teal-200')} title={h.name}>
                            {h.name}
                          </span>
                        ))}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {weekPeople.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-14 text-center">
                      <CalendarDays className="mx-auto size-7 text-ink-subtle" aria-hidden="true" />
                      <p className="mt-2 text-sm font-semibold text-ink">Nobody is away this week</p>
                      <p className="mt-1 text-sm text-ink-muted">Try another week or team.</p>
                    </td>
                  </tr>
                ) : (
                  weekPeople.map((person) => (
                    <tr key={person.id} className="border-b border-line last:border-0">
                      <th scope="row" className="px-4 py-2.5 text-left font-normal">
                        <span className="flex items-center gap-2.5">
                          <Avatar name={person.name} id={person.id} size="sm" />
                          <span className="min-w-0">
                            <span className="block truncate text-sm font-medium text-ink">{person.name}</span>
                            <span className="block truncate text-xs text-ink-muted">{person.designation}</span>
                          </span>
                        </span>
                      </th>
                      {weekDays.map((date) => {
                        const entry = visibleEntries.find((e) => e.employeeId === person.id && e.workingDates.includes(date));
                        const isPublic = (holidayMap.get(date) ?? []).some((h) => h.kind === 'public');
                        return (
                          <td key={date} className={cx('px-1 py-2', isPublic && HOLIDAY_TONE.public.cell, isWeekendISO(date) && !isPublic && 'bg-surface-2/50')}>
                            {entry && (
                              <button
                                type="button"
                                onMouseEnter={(event) => showHover(entry, event.currentTarget)}
                                onMouseLeave={hideHover}
                                onFocus={(event) => showHover(entry, event.currentTarget)}
                                onBlur={hideHover}
                                onClick={() => setSelectedEntry(entry)}
                                aria-describedby={hover?.entry.id === entry.id ? 'calendar-hovercard' : undefined}
                                className={cx(
                                  'block w-full rounded-md border px-1.5 py-1.5 text-center text-xs font-semibold',
                                  TYPE_TONES[entry.type].bar,
                                  entry.status === 'pending' && 'ld-tentative border-dashed',
                                )}
                                // The name includes the visible AM/PM text (WCAG 2.5.3 Label in Name). Not in
                                // parentheses: axe, like some screen readers' matching, ignores parenthesised text.
                                aria-label={`${person.name}, ${formatDate(date, 'EEEE d MMMM')}, ${LEAVE_TYPE_META[entry.type].label}${entry.halfDay ? `, ${entry.halfDay === 'first' ? 'AM' : 'PM'}, ${HALF_DAY_META[entry.halfDay].label.toLowerCase()}` : ''}${entry.status === 'pending' ? ', awaiting approval' : ''}`}
                                data-testid="week-chip"
                              >
                                {entry.halfDay ? (entry.halfDay === 'first' ? 'AM' : 'PM') : LEAVE_TYPE_META[entry.type].short}
                              </button>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <p className="mt-3 text-xs text-ink-muted">
        Keyboard: use the arrow keys to move between days, Page Up / Page Down to change month, and Enter to see who is away.
      </p>

      <HoverCard hover={hover} />
      <DayDetails
        date={selectedDay}
        entries={selectedDay ? (byDate.get(selectedDay) ?? []) : []}
        holidays={selectedDay ? (holidayMap.get(selectedDay) ?? []) : []}
        onClose={() => setSelectedDay(null)}
      />
      <Drawer open={selectedEntry !== null} onClose={() => setSelectedEntry(null)} title="Leave details" width="22rem" testId="entry-details">
        {selectedEntry && <EntryCard entry={selectedEntry} />}
      </Drawer>
    </div>
  );
}
