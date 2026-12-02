// Working-day arithmetic. Saturdays, Sundays and public holidays are not working days; optional
// (restricted) holidays are, because the office stays open on them.

import type { HalfDaySession, Holiday, ISODate } from '../types';
import { addDaysISO, eachDateISO, isWeekendISO } from './dates';

export type DayKind = 'working' | 'weekend' | 'holiday';

export interface DayInfo {
  date: ISODate;
  kind: DayKind;
  /** Every holiday on this date, public or optional. */
  holidays: Holiday[];
}

export function publicHolidaySet(holidays: readonly Holiday[]): Set<ISODate> {
  return new Set(holidays.filter((h) => h.kind === 'public').map((h) => h.date));
}

export function holidaysByDate(holidays: readonly Holiday[]): Map<ISODate, Holiday[]> {
  const map = new Map<ISODate, Holiday[]>();
  for (const holiday of holidays) {
    const list = map.get(holiday.date);
    if (list) list.push(holiday);
    else map.set(holiday.date, [holiday]);
  }
  return map;
}

export function classifyDay(date: ISODate, publicDates: ReadonlySet<ISODate>): DayKind {
  if (isWeekendISO(date)) return 'weekend';
  if (publicDates.has(date)) return 'holiday';
  return 'working';
}

export function isWorkingDay(date: ISODate, publicDates: ReadonlySet<ISODate>): boolean {
  return classifyDay(date, publicDates) === 'working';
}

export function describeRange(from: ISODate, to: ISODate, holidays: readonly Holiday[]): DayInfo[] {
  const publicDates = publicHolidaySet(holidays);
  const byDate = holidaysByDate(holidays);
  return eachDateISO(from, to).map((date) => ({
    date,
    kind: classifyDay(date, publicDates),
    holidays: byDate.get(date) ?? [],
  }));
}

export function workingDatesBetween(from: ISODate, to: ISODate, holidays: readonly Holiday[]): ISODate[] {
  const publicDates = publicHolidaySet(holidays);
  return eachDateISO(from, to).filter((date) => isWorkingDay(date, publicDates));
}

/** Leave days a request is charged: its working dates, or half a day for a single-day half-day request. */
export function chargeableDays(workingDates: readonly ISODate[], halfDay: HalfDaySession | null): number {
  if (workingDates.length === 0) return 0;
  if (halfDay && workingDates.length === 1) return 0.5;
  return workingDates.length;
}

/** `date` itself when it is a working day, otherwise the next one. */
export function nextWorkingDay(date: ISODate, publicDates: ReadonlySet<ISODate>): ISODate {
  let current = date;
  for (let i = 0; i < 60; i += 1) {
    if (isWorkingDay(current, publicDates)) return current;
    current = addDaysISO(current, 1);
  }
  return current;
}

/**
 * Move `amount` working days from `date` (negative goes backwards). With `amount` 0 the result is
 * `date` when it is a working day, else the next working day.
 */
export function addWorkingDays(date: ISODate, amount: number, publicDates: ReadonlySet<ISODate>): ISODate {
  if (amount === 0) return nextWorkingDay(date, publicDates);
  const step = amount > 0 ? 1 : -1;
  let remaining = Math.abs(amount);
  let current = date;
  while (remaining > 0) {
    current = addDaysISO(current, step);
    if (isWorkingDay(current, publicDates)) remaining -= 1;
  }
  return current;
}
