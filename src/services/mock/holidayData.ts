// Indian holidays for the seed data.
//
// Public = the compulsory/gazetted holidays for Central Government administrative offices in
// Delhi/New Delhi, from the Department of Personnel and Training (DoPT) office memoranda for 2025,
// 2026 and 2027. Optional = a selection of the restricted holidays from the same lists.
// State governments and private employers publish their own lists, so HR can edit all of these.

import type { Holiday, HolidayKind, ISODate } from '../../types';

type Row = readonly [ISODate, string];

interface YearList {
  public: readonly Row[];
  optional: readonly Row[];
}

export const HOLIDAY_SOURCE = 'DoPT holiday lists for Central Government offices (Delhi/New Delhi), 2025–2027';

export const OFFICIAL_HOLIDAYS: Readonly<Record<number, YearList>> = {
  2025: {
    public: [
      ['2025-01-26', 'Republic Day'],
      ['2025-02-26', 'Maha Shivaratri'],
      ['2025-03-14', 'Holi'],
      ['2025-03-31', 'Id-ul-Fitr'],
      ['2025-04-10', 'Mahavir Jayanti'],
      ['2025-04-18', 'Good Friday'],
      ['2025-05-12', 'Buddha Purnima'],
      ['2025-06-07', 'Id-ul-Zuha (Bakrid)'],
      ['2025-07-06', 'Muharram'],
      ['2025-08-15', 'Independence Day'],
      ['2025-08-16', 'Janmashtami'],
      ['2025-09-05', 'Milad-un-Nabi (Id-e-Milad)'],
      ['2025-10-02', "Mahatma Gandhi's Birthday"],
      ['2025-10-02', 'Dussehra'],
      ['2025-10-20', 'Diwali (Deepavali)'],
      ['2025-11-05', "Guru Nanak's Birthday"],
      ['2025-12-25', 'Christmas Day'],
    ],
    optional: [],
  },
  2026: {
    public: [
      ['2026-01-26', 'Republic Day'],
      ['2026-03-04', 'Holi'],
      ['2026-03-21', 'Id-ul-Fitr'],
      ['2026-03-26', 'Ram Navami'],
      ['2026-03-31', 'Mahavir Jayanti'],
      ['2026-04-03', 'Good Friday'],
      ['2026-05-01', 'Buddha Purnima'],
      ['2026-05-27', 'Id-ul-Zuha (Bakrid)'],
      ['2026-06-26', 'Muharram'],
      ['2026-08-15', 'Independence Day'],
      ['2026-08-26', 'Milad-un-Nabi (Id-e-Milad)'],
      ['2026-09-04', 'Janmashtami'],
      ['2026-10-02', "Mahatma Gandhi's Birthday"],
      ['2026-10-20', 'Dussehra'],
      ['2026-11-08', 'Diwali (Deepavali)'],
      ['2026-11-24', "Guru Nanak's Birthday"],
      ['2026-12-25', 'Christmas Day'],
    ],
    optional: [
      ['2026-01-01', "New Year's Day"],
      ['2026-01-14', 'Makar Sankranti / Pongal'],
      ['2026-02-15', 'Maha Shivaratri'],
      ['2026-03-19', 'Ugadi / Gudi Padwa'],
      ['2026-08-26', 'Onam'],
      ['2026-08-28', 'Raksha Bandhan'],
      ['2026-09-14', 'Ganesh Chaturthi'],
      ['2026-10-29', 'Karva Chauth'],
      ['2026-12-24', 'Christmas Eve'],
    ],
  },
  2027: {
    public: [
      ['2027-01-26', 'Republic Day'],
      ['2027-03-10', 'Id-ul-Fitr'],
      ['2027-03-23', 'Holi'],
      ['2027-03-26', 'Good Friday'],
      ['2027-04-15', 'Ram Navami'],
      ['2027-04-19', 'Mahavir Jayanti'],
      ['2027-05-17', 'Id-ul-Zuha (Bakrid)'],
      ['2027-05-20', 'Buddha Purnima'],
      ['2027-06-16', 'Muharram'],
      ['2027-08-15', 'Independence Day'],
      ['2027-08-15', 'Milad-un-Nabi (Id-e-Milad)'],
      ['2027-08-25', 'Janmashtami'],
      ['2027-10-02', "Mahatma Gandhi's Birthday"],
      ['2027-10-09', 'Dussehra'],
      ['2027-10-29', 'Diwali (Deepavali)'],
      ['2027-11-14', "Guru Nanak's Birthday"],
      ['2027-12-25', 'Christmas Day'],
    ],
    optional: [
      ['2027-01-14', 'Makar Sankranti'],
      ['2027-01-15', 'Pongal'],
      ['2027-03-06', 'Maha Shivaratri'],
      ['2027-04-07', 'Ugadi / Gudi Padwa'],
      ['2027-08-17', 'Raksha Bandhan'],
      ['2027-09-04', 'Ganesh Chaturthi'],
      ['2027-09-12', 'Onam'],
    ],
  },
};

/** National holidays on fixed dates, used for any year without a published list. */
const FIXED_NATIONAL: readonly (readonly [string, string])[] = [
  ['01-26', 'Republic Day'],
  ['08-15', 'Independence Day'],
  ['10-02', "Mahatma Gandhi's Birthday"],
  ['12-25', 'Christmas Day'],
];

export function holidayRowsFor(year: number): { date: ISODate; name: string; kind: HolidayKind }[] {
  const official = OFFICIAL_HOLIDAYS[year];
  if (official) {
    return [
      ...official.public.map(([date, name]) => ({ date, name, kind: 'public' as const })),
      ...official.optional.map(([date, name]) => ({ date, name, kind: 'optional' as const })),
    ];
  }
  return FIXED_NATIONAL.map(([monthDay, name]) => ({ date: `${year}-${monthDay}`, name, kind: 'public' as const }));
}

export function buildHolidays(years: readonly number[]): Holiday[] {
  const holidays: Holiday[] = [];
  for (const year of years) {
    const rows = holidayRowsFor(year).sort((a, b) => a.date.localeCompare(b.date) || a.kind.localeCompare(b.kind));
    rows.forEach((row, index) => {
      holidays.push({ id: `hol-${year}-${String(index + 1).padStart(2, '0')}`, ...row });
    });
  }
  return holidays;
}
