import { describe, expect, it } from 'vitest';
import type { Holiday } from '../types';
import { addWorkingDays, chargeableDays, describeRange, nextWorkingDay, publicHolidaySet, workingDatesBetween } from './workingDays';
import { eachDateISO, formatDateRange, formatShortRange, isValidISODate, monthGridDates, weekRange } from './dates';

const holidays: Holiday[] = [
  { id: 'h1', date: '2026-12-25', name: 'Christmas Day', kind: 'public' },
  { id: 'h2', date: '2026-12-24', name: 'Christmas Eve', kind: 'optional' },
  { id: 'h3', date: '2026-11-08', name: 'Diwali', kind: 'public' }, // a Sunday
];

describe('working days', () => {
  it('skips weekends and public holidays but not optional holidays', () => {
    // Mon 21 Dec 2026 .. Mon 28 Dec 2026: 21,22,23,24 (optional = working), 25 (public), 28
    expect(workingDatesBetween('2026-12-21', '2026-12-28', holidays)).toEqual([
      '2026-12-21',
      '2026-12-22',
      '2026-12-23',
      '2026-12-24',
      '2026-12-28',
    ]);
  });

  it('returns nothing for a weekend-only range', () => {
    expect(workingDatesBetween('2026-12-05', '2026-12-06', holidays)).toEqual([]);
  });

  it('a public holiday on a weekend is just a weekend', () => {
    const info = describeRange('2026-11-07', '2026-11-09', holidays);
    expect(info.map((d) => d.kind)).toEqual(['weekend', 'weekend', 'working']);
    expect(info[1].holidays[0]?.name).toBe('Diwali');
  });

  it('charges half a day only for a single-day half-day request', () => {
    expect(chargeableDays(['2026-12-21'], 'first')).toBe(0.5);
    expect(chargeableDays(['2026-12-21', '2026-12-22'], 'first')).toBe(2);
    expect(chargeableDays([], 'first')).toBe(0);
    expect(chargeableDays(['2026-12-21'], null)).toBe(1);
  });

  it('moves by working days across weekends and holidays', () => {
    const set = publicHolidaySet(holidays);
    expect(addWorkingDays('2026-12-24', 1, set)).toBe('2026-12-28'); // skips Fri holiday + weekend
    expect(addWorkingDays('2026-12-28', -1, set)).toBe('2026-12-24');
    expect(nextWorkingDay('2026-12-26', set)).toBe('2026-12-28');
    expect(addWorkingDays('2026-12-05', 0, set)).toBe('2026-12-07');
  });
});

describe('dates', () => {
  it('validates real calendar dates only', () => {
    expect(isValidISODate('2026-02-28')).toBe(true);
    expect(isValidISODate('2026-02-30')).toBe(false);
    expect(isValidISODate('2026-2-3')).toBe(false);
    expect(isValidISODate('')).toBe(false);
  });

  it('builds a Monday-first month grid', () => {
    const grid = monthGridDates('2026-12-15');
    expect(grid[0]).toBe('2026-11-30'); // Monday
    expect(grid[grid.length - 1]).toBe('2027-01-03'); // Sunday
    expect(grid.length % 7).toBe(0);
    expect(weekRange('2026-12-03')).toEqual({ from: '2026-11-30', to: '2026-12-06' });
  });

  it('lists inclusive date ranges and formats them compactly', () => {
    expect(eachDateISO('2026-12-30', '2027-01-02')).toHaveLength(4);
    expect(eachDateISO('2026-12-02', '2026-12-01')).toEqual([]);
    expect(formatDateRange('2026-12-03', '2026-12-05')).toBe('3–5 Dec 2026');
    expect(formatDateRange('2026-11-30', '2026-12-02')).toBe('30 Nov – 2 Dec 2026');
    expect(formatDateRange('2026-12-28', '2027-01-01')).toBe('28 Dec 2026 – 1 Jan 2027');
    expect(formatShortRange('2026-12-09', '2026-12-09')).toBe('9 Dec');
  });
});
