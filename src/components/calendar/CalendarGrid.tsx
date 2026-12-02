// The reusable Calendar: a month grid (Monday first) that renders whatever the page puts in each
// day cell. It implements the WAI-ARIA grid pattern: one tab stop, arrow keys move between days,
// Home/End jump within the week and PageUp/PageDown change month.

import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import type { Holiday, ISODate } from '../../types';
import { addDaysISO, addMonthsISO, formatDate, isWeekendISO, monthGridDates, monthOf, weekRange } from '../../lib/dates';
import { cx } from '../../lib/cx';
import { HOLIDAY_TONE } from '../../lib/colors';

export const WEEKDAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
export const WEEKDAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;

export interface CalendarGridProps {
  /** Any date in the month to show. */
  month: ISODate;
  today: ISODate;
  /** The keyboard-focused date (roving tab index). */
  activeDate: ISODate;
  onActiveDateChange: (date: ISODate) => void;
  /** Called when keyboard navigation leaves the visible month. */
  onMonthChange?: (month: ISODate) => void;
  holidaysByDate?: ReadonlyMap<ISODate, Holiday[]>;
  renderDay: (date: ISODate, inMonth: boolean) => ReactNode;
  /**
   * Screen-reader summary read first in each day cell (full date, holidays, how many people are away).
   * The cell is named by its content rather than an aria-label, so the names and "+N more" shown in the
   * cell stay part of its accessible name (WCAG 2.5.3 Label in Name).
   */
  dayLabel?: (date: ISODate) => string;
  onDayActivate?: (date: ISODate) => void;
  label: string;
  className?: string;
  /** Compact cells for small screens or the mini calendar. */
  compact?: boolean;
}

export function CalendarGrid({
  month,
  today,
  activeDate,
  onActiveDateChange,
  onMonthChange,
  holidaysByDate,
  renderDay,
  dayLabel,
  onDayActivate,
  label,
  className,
  compact = false,
}: CalendarGridProps) {
  const dates = monthGridDates(month);
  const visibleMonth = monthOf(month);
  const weeks: ISODate[][] = [];
  for (let i = 0; i < dates.length; i += 7) weeks.push(dates.slice(i, i + 7));
  const gridRef = useRef<HTMLDivElement>(null);
  const shouldFocus = useRef(false);

  useEffect(() => {
    if (!shouldFocus.current) return;
    shouldFocus.current = false;
    gridRef.current?.querySelector<HTMLElement>(`[data-date="${activeDate}"]`)?.focus();
  }, [activeDate, month]);

  const move = (next: ISODate) => {
    shouldFocus.current = true;
    onActiveDateChange(next);
    if (monthOf(next) !== visibleMonth || next.slice(0, 4) !== month.slice(0, 4)) onMonthChange?.(next);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>, date: ISODate) => {
    const week = weekRange(date);
    const handlers: Record<string, () => ISODate> = {
      ArrowRight: () => addDaysISO(date, 1),
      ArrowLeft: () => addDaysISO(date, -1),
      ArrowDown: () => addDaysISO(date, 7),
      ArrowUp: () => addDaysISO(date, -7),
      Home: () => week.from,
      End: () => week.to,
      PageDown: () => addMonthsISO(date, event.shiftKey ? 12 : 1),
      PageUp: () => addMonthsISO(date, event.shiftKey ? -12 : -1),
    };
    const handler = handlers[event.key];
    if (handler) {
      event.preventDefault();
      move(handler());
    } else if ((event.key === 'Enter' || event.key === ' ') && onDayActivate) {
      event.preventDefault();
      onDayActivate(date);
    }
  };

  return (
    <div ref={gridRef} role="grid" aria-label={label} className={cx('select-none', className)} data-testid="calendar-grid">
      <div role="row" className="grid grid-cols-7 border-b border-line">
        {WEEKDAY_LABELS.map((day, index) => (
          <div
            key={day}
            role="columnheader"
            className={cx(
              'py-2 text-center text-[11px] font-semibold uppercase tracking-wide',
              index >= 5 ? 'text-ink-subtle' : 'text-ink-muted',
            )}
          >
            {/* The header's text is the full day name for screen readers; the short form is what is shown. */}
            <span aria-hidden="true">{compact ? day.slice(0, 1) : day}</span>
            <span className="sr-only">{WEEKDAY_NAMES[index]}</span>
          </div>
        ))}
      </div>
      {weeks.map((week) => (
        <div role="row" key={week[0]} className="grid grid-cols-7">
          {week.map((date) => {
            const inMonth = monthOf(date) === visibleMonth;
            const holidays = holidaysByDate?.get(date) ?? [];
            const isPublic = holidays.some((h) => h.kind === 'public');
            const weekend = isWeekendISO(date);
            const isToday = date === today;
            const active = date === activeDate;
            return (
              <div
                key={date}
                role="gridcell"
                tabIndex={active ? 0 : -1}
                data-date={date}
                aria-selected={active}
                aria-current={isToday ? 'date' : undefined}
                onKeyDown={(event) => onKeyDown(event, date)}
                onFocus={() => {
                  if (!active) onActiveDateChange(date);
                }}
                onClick={() => {
                  onActiveDateChange(date);
                  onDayActivate?.(date);
                }}
                className={cx(
                  'relative min-w-0 border-b border-r border-line outline-none transition-colors [&:nth-child(7n)]:border-r-0',
                  'focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500',
                  compact ? 'min-h-16 p-1' : 'min-h-24 p-1.5 sm:min-h-28',
                  !inMonth && 'bg-surface-2/50',
                  inMonth && weekend && !isPublic && 'bg-surface-2/40',
                  isPublic && HOLIDAY_TONE.public.cell,
                  onDayActivate && 'cursor-pointer hover:bg-surface-2/80',
                )}
              >
                <span className="sr-only">{dayLabel ? dayLabel(date) : formatDate(date, 'EEEE, d MMMM yyyy')}.</span>
                <div className="flex items-center justify-between gap-1">
                  <span
                    className={cx(
                      'grid size-6 place-items-center rounded-full text-xs font-semibold tabular',
                      isToday
                        ? 'bg-brand-600 text-white'
                        : inMonth
                          ? weekend
                            ? 'text-ink-subtle'
                            : 'text-ink'
                          : 'text-ink-subtle',
                    )}
                    aria-hidden="true"
                  >
                    {Number(date.slice(8))}
                  </span>
                </div>
                {renderDay(date, inMonth)}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
