// Civil-date helpers built on date-fns. Leave dates are `yyyy-MM-dd` strings in the office's local
// calendar; they are never round-tripped through UTC, so a date can't shift across midnight.

import {
  addDays,
  addMonths,
  differenceInCalendarDays,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  formatDistanceStrict,
  isValid,
  isWeekend,
  parseISO,
  startOfMonth,
  startOfWeek,
} from 'date-fns';
import type { ISODate, ISODateTime } from '../types';
import { now } from './clock';

/** Indian offices plan the work week Monday to Sunday. */
export const WEEK_STARTS_ON = 1 as const;

export function toISODate(date: Date): ISODate {
  return format(date, 'yyyy-MM-dd');
}

/** Parse a civil date as local midnight. */
export function parseISODate(value: ISODate): Date {
  return parseISO(value);
}

export function isValidISODate(value: unknown): value is ISODate {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = parseISO(value);
  return isValid(parsed) && toISODate(parsed) === value;
}

export function todayISO(): ISODate {
  return toISODate(now());
}

export function nowISO(): ISODateTime {
  return now().toISOString();
}

export function yearOf(value: ISODate): number {
  return Number(value.slice(0, 4));
}

/** 0-11 */
export function monthOf(value: ISODate): number {
  return Number(value.slice(5, 7)) - 1;
}

export function addDaysISO(value: ISODate, amount: number): ISODate {
  return toISODate(addDays(parseISODate(value), amount));
}

export function addMonthsISO(value: ISODate, amount: number): ISODate {
  return toISODate(addMonths(parseISODate(value), amount));
}

/** Every calendar date from `from` to `to`, inclusive. Empty when the range is reversed. */
export function eachDateISO(from: ISODate, to: ISODate): ISODate[] {
  if (to < from) return [];
  return eachDayOfInterval({ start: parseISODate(from), end: parseISODate(to) }).map(toISODate);
}

export function isWeekendISO(value: ISODate): boolean {
  return isWeekend(parseISODate(value));
}

export function daysBetween(from: ISODate, to: ISODate): number {
  return differenceInCalendarDays(parseISODate(to), parseISODate(from));
}

export function rangesOverlap(aFrom: ISODate, aTo: ISODate, bFrom: ISODate, bTo: ISODate): boolean {
  return aFrom <= bTo && bFrom <= aTo;
}

export function weekRange(value: ISODate): { from: ISODate; to: ISODate } {
  const date = parseISODate(value);
  return {
    from: toISODate(startOfWeek(date, { weekStartsOn: WEEK_STARTS_ON })),
    to: toISODate(endOfWeek(date, { weekStartsOn: WEEK_STARTS_ON })),
  };
}

export function monthRange(value: ISODate): { from: ISODate; to: ISODate } {
  const date = parseISODate(value);
  return { from: toISODate(startOfMonth(date)), to: toISODate(endOfMonth(date)) };
}

/** The 6x7 (or 5x7) block of dates a month calendar shows, Monday first. */
export function monthGridDates(value: ISODate): ISODate[] {
  const { from, to } = monthRange(value);
  return eachDateISO(weekRange(from).from, weekRange(to).to);
}

// ---------------------------------------------------------------------------------------------
// Display

export function formatDate(value: ISODate, pattern = 'd MMM yyyy'): string {
  return format(parseISODate(value), pattern);
}

/** "3–5 Dec 2026", "30 Nov – 2 Dec 2026", "28 Dec 2026 – 1 Jan 2027", or one date. */
export function formatDateRange(from: ISODate, to: ISODate, withWeekday = false): string {
  if (from === to) return formatDate(from, withWeekday ? 'EEE, d MMM yyyy' : 'd MMM yyyy');
  const a = parseISODate(from);
  const b = parseISODate(to);
  if (a.getFullYear() !== b.getFullYear()) return `${format(a, 'd MMM yyyy')} – ${format(b, 'd MMM yyyy')}`;
  if (a.getMonth() !== b.getMonth()) return `${format(a, 'd MMM')} – ${format(b, 'd MMM yyyy')}`;
  return `${format(a, 'd')}–${format(b, 'd MMM yyyy')}`;
}

/** Shorter range without the year, for dense lists: "3–5 Dec", "30 Nov – 2 Dec". */
export function formatShortRange(from: ISODate, to: ISODate): string {
  if (from === to) return formatDate(from, 'd MMM');
  const a = parseISODate(from);
  const b = parseISODate(to);
  if (a.getMonth() !== b.getMonth() || a.getFullYear() !== b.getFullYear()) {
    return `${format(a, 'd MMM')} – ${format(b, 'd MMM')}`;
  }
  return `${format(a, 'd')}–${format(b, 'd MMM')}`;
}

export function formatDateTime(value: ISODateTime): string {
  return format(parseISO(value), 'd MMM yyyy, h:mm a');
}

export function formatRelative(value: ISODateTime): string {
  const date = parseISO(value);
  const reference = now();
  if (Math.abs(reference.getTime() - date.getTime()) < 60_000) return 'just now';
  return formatDistanceStrict(date, reference, { addSuffix: true });
}

/** "Today", "Tomorrow", "In 5 days", "3 days ago". */
export function relativeDayLabel(value: ISODate, today: ISODate = todayISO()): string {
  const diff = daysBetween(today, value);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff === -1) return 'Yesterday';
  if (diff > 1) return `In ${diff} days`;
  return `${-diff} days ago`;
}

export function greetingFor(date: Date = now()): string {
  const hour = date.getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}
