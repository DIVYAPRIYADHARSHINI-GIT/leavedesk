import { INTERVIEW_TIME_ZONE, REMINDER_MINUTES, type InterviewInput, type InterviewStatus, type InterviewSummary } from '../src/lib/recruitmentTypes.ts';
import { resolveInterviewStart } from '../src/lib/interviewTime.ts';

export const statusLabel: Record<InterviewStatus, string> = { scheduled: 'Scheduled', completed: 'Completed', cancelled: 'Cancelled' };
export const roleLabel = { hr: 'HR', admin: 'Admin', interviewer: 'Interviewer', employee: 'Employee' } as const;
const istDayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: INTERVIEW_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });
const fullDate = new Intl.DateTimeFormat('en-IN', { timeZone: INTERVIEW_TIME_ZONE, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const time = new Intl.DateTimeFormat('en-IN', { timeZone: INTERVIEW_TIME_ZONE, hour: 'numeric', minute: '2-digit', hour12: true });
const civilTime = new Intl.DateTimeFormat('en-GB', { timeZone: INTERVIEW_TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const monthName = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', month: 'long', year: 'numeric' });

export function istDay(value: Date | number | string = Date.now()) {
  const parts = istDayFormat.formatToParts(new Date(value));
  return ['year', 'month', 'day'].map((type) => parts.find((part) => part.type === type)?.value).join('-');
}

export function istDate(value: string) {
  const date = new Date(value);
  return Number.isFinite(+date) ? fullDate.format(date) : '—';
}

export function istTime(value: string) {
  const date = new Date(value);
  return Number.isFinite(+date) ? time.format(date).toUpperCase() : '—';
}

export const civilDateLabel = (day: string) => istDate(`${day}T00:00:00+05:30`);
export const istCivilTime = (value: string) => civilTime.format(new Date(value));
export const monthLabel = (month: string) => monthName.format(new Date(`${month}-01T00:00:00Z`));

export function shiftDay(day: string, days: number) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function shiftMonth(month: string, months: number) {
  const date = new Date(`${month}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + months);
  return date.toISOString().slice(0, 7);
}

export function monthDays(month: string) {
  const first = `${month}-01`;
  const weekday = new Date(`${first}T00:00:00Z`).getUTCDay();
  const offset = (weekday + 6) % 7;
  const length = Number(shiftDay(`${shiftMonth(month, 1)}-01`, -1).slice(-2));
  return Array.from({ length: Math.ceil((offset + length) / 7) * 7 }, (_, index) => shiftDay(first, index - offset));
}

export const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((word) => Array.from(word)[0]).join('').toLocaleUpperCase();
export const avatarTone = (name: string) => [...name].reduce((sum, letter) => sum + letter.charCodeAt(0), 0) % 4;
export const byStart = (a: InterviewSummary, b: InterviewSummary) => Date.parse(a.startsAt) - Date.parse(b.startsAt);
export const isSampleEmail = (value: string) => value.length <= 254 && /^[a-z\d_%+'-]+(?:\.[a-z\d_%+'-]+)*@(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+example$/i.test(value) && value.indexOf('@') <= 64;
export function isSampleUrl(value: string) {
  const authority = /^https:\/\/([^/?#]+)/i.exec(value)?.[1];
  if (!authority || authority.includes('@') || /[\s\\]/u.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && /^(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+example$/i.test(url.hostname) && !url.username && !url.password && url.href.length <= 512;
  } catch { return false; }
}

export function reminderTooClose(date: string, time: string, now = Date.now(), timeZone = INTERVIEW_TIME_ZONE) {
  const resolved = resolveInterviewStart(date, time, timeZone.trim());
  return resolved.ok && resolved.start.getTime() - now < REMINDER_MINUTES * 60_000;
}

export const newInterview = (): InterviewInput => ({
  candidateName: '', candidateEmail: '', position: '', round: '', interviewerIds: [],
  date: istDay(), time: '', durationMinutes: 45, timeZone: INTERVIEW_TIME_ZONE,
  locationType: 'online', location: '', notes: '', reminder: true,
});
