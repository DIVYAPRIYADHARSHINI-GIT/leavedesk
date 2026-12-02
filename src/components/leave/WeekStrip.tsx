// A compact week view for dashboards: one row per person with leave that week, one column per day.

import type { CalendarEntry } from '../../services';
import type { Employee, Holiday, ISODate } from '../../types';
import { eachDateISO, formatDate, isWeekendISO } from '../../lib/dates';
import { cx } from '../../lib/cx';
import { HOLIDAY_TONE, TYPE_TONES } from '../../lib/colors';
import { HALF_DAY_META, LEAVE_TYPE_META } from '../../lib/leaveMeta';
import { Avatar } from '../ui/Avatar';

export function WeekStrip({
  week,
  entries,
  people,
  holidays,
  today,
}: {
  week: { from: ISODate; to: ISODate };
  entries: CalendarEntry[];
  people: Employee[];
  holidays: Holiday[];
  today: ISODate;
}) {
  const days = eachDateISO(week.from, week.to).filter((d) => !isWeekendISO(d));
  const byPerson = new Map<string, CalendarEntry[]>();
  for (const entry of entries) {
    const list = byPerson.get(entry.employeeId) ?? [];
    list.push(entry);
    byPerson.set(entry.employeeId, list);
  }
  const rows = people.filter((person) => byPerson.has(person.id)).sort((a, b) => a.name.localeCompare(b.name));
  const holidayOn = (date: ISODate) => holidays.find((h) => h.date === date && h.kind === 'public');

  return (
    // Scrolls sideways on phones, so it must take keyboard focus to be scrolled with the arrow keys (WCAG 2.1.1).
    <div className="ld-scroll overflow-x-auto" data-testid="week-strip" tabIndex={0} role="region" aria-label="Team absences this week">
      <table className="w-full min-w-[34rem] border-separate border-spacing-0 text-sm">
        <caption className="sr-only">
          Team absences, {formatDate(week.from, 'd MMM')} to {formatDate(week.to, 'd MMM yyyy')}
        </caption>
        <thead>
          <tr>
            <th scope="col" className="w-44 pb-2 text-left text-xs font-semibold text-ink-muted">
              Person
            </th>
            {days.map((day) => {
              const holiday = holidayOn(day);
              return (
                <th
                  scope="col"
                  key={day}
                  className={cx('pb-2 text-center text-xs font-semibold', day === today ? 'text-brand-700 dark:text-brand-300' : 'text-ink-muted')}
                >
                  <span className="block">{formatDate(day, 'EEE')}</span>
                  <span className={cx('mx-auto mt-0.5 grid size-6 place-items-center rounded-full tabular', day === today && 'bg-brand-600 text-white')}>
                    {formatDate(day, 'd')}
                  </span>
                  {holiday && <span className="sr-only">{holiday.name}, public holiday</span>}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((person) => {
            const list = byPerson.get(person.id) ?? [];
            return (
              <tr key={person.id}>
                <th scope="row" className="border-t border-line py-2 pr-3 text-left font-normal">
                  <span className="flex items-center gap-2">
                    <Avatar name={person.name} id={person.id} size="xs" />
                    <span className="truncate text-sm font-medium text-ink">{person.name}</span>
                  </span>
                </th>
                {days.map((day) => {
                  const holiday = holidayOn(day);
                  const entry = list.find((e) => e.workingDates.includes(day));
                  return (
                    <td key={day} className={cx('border-t border-line p-1 text-center', holiday && HOLIDAY_TONE.public.cell)}>
                      {entry ? (
                        <span
                          className={cx(
                            'block rounded-md border px-1 py-1 text-[11px] font-semibold',
                            TYPE_TONES[entry.type].bar,
                            entry.status === 'pending' && 'ld-tentative border-dashed',
                          )}
                          title={`${LEAVE_TYPE_META[entry.type].label}${entry.status === 'pending' ? ' (awaiting approval)' : ''}`}
                        >
                          {entry.halfDay ? (entry.halfDay === 'first' ? 'AM' : 'PM') : LEAVE_TYPE_META[entry.type].short}
                          <span className="sr-only">
                            {entry.halfDay ? ` ${HALF_DAY_META[entry.halfDay].label}` : ''}
                            {entry.status === 'pending' ? ', awaiting approval' : ''}
                          </span>
                        </span>
                      ) : holiday ? (
                        <span className="text-[11px] font-medium text-amber-800 dark:text-amber-300" aria-hidden="true">
                          Holiday
                        </span>
                      ) : (
                        <span className="text-ink-subtle" aria-label="In office">
                          ·
                        </span>
                      )}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
