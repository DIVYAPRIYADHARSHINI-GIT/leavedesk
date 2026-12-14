// Civil-time conversion used by the recruitment form and the authoritative server validator.
type CivilError = { ok: false; field: 'date' | 'time' | 'timeZone'; message: string };
const MINUTE = 60_000;
const invalidDate: CivilError = { ok: false, field: 'date', message: 'Enter a valid calendar date (YYYY-MM-DD).' };
const invalidZone: CivilError = { ok: false, field: 'timeZone', message: 'Choose a valid IANA time zone.' };

function offsetAt(format: Intl.DateTimeFormat, instant: number): number {
  const label = format.formatToParts(instant).find((part) => part.type === 'timeZoneName')?.value;
  if (label === 'GMT') return 0;
  const match = /^GMT([+-])(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(label ?? '');
  if (!match) throw new Error('Unexpected ICU time-zone offset format.');
  const [, sign, hours, minutes, seconds] = match;
  return (sign === '-' ? -1 : 1) * ((Number(hours) * 60 + Number(minutes)) * MINUTE + Number(seconds ?? 0) * 1_000);
}

export function resolveInterviewStart(date: string, time: string, zone: string): { ok: true; start: Date } | CivilError {
  if (!/^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/.test(date) || date.startsWith('0000')) return invalidDate;
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) return { ok: false, field: 'time', message: 'Enter a valid time (HH:MM).' };
  const nominal = Date.parse(`${date}T${time}:00Z`);
  if (!Number.isFinite(nominal) || new Date(nominal).toISOString().slice(0, 10) !== date) return invalidDate;
  // ICU also accepts numeric offsets; the form requires a named IANA zone instead.
  if (zone.length > 100 || !/^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)*$/.test(zone)) return invalidZone;
  let format: Intl.DateTimeFormat;
  try { format = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' }); }
  catch { return invalidZone; }
  // Probe both sides of a possible transition; round-trip every distinct offset. This rejects both
  // skipped and repeated times, including non-hour changes, rather than picking an instant silently.
  const offsets = new Set<number>();
  for (let hour = -36; hour <= 36; hour += 6) offsets.add(offsetAt(format, nominal + hour * 60 * MINUTE));
  const matches = [...offsets].map((offset) => nominal - offset).filter((instant) => instant + offsetAt(format, instant) === nominal);
  if (matches.length !== 1) return { ok: false, field: 'time', message: matches.length === 0
    ? 'That local time does not exist in the selected time zone.'
    : 'That local time occurs twice in the selected time zone. Choose another time.' };
  return { ok: true, start: new Date(matches[0]) };
}
