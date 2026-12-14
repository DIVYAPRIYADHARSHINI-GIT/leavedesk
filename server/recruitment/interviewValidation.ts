import { INTERVIEW_TIME_ZONE } from '../../src/lib/recruitmentTypes';
import type { InterviewInput } from '../../src/lib/recruitmentTypes';
import { resolveInterviewStart } from '../../src/lib/interviewTime';
import { HttpError, isObject } from '../http';
import { findDemoStaff, isSampleAddress } from './fixtures';

const MINUTE = 60_000;
const MAX_PANEL = 8;
const SAMPLE_HOST = /^(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+example$/i;

export interface ValidatedInterview {
  input: InterviewInput;
  startsAt: Date;
  endsAt: Date;
}

function invalid(field: string, message: string): never {
  throw new HttpError(400, 'validation', message, { fieldErrors: { [field]: message } });
}

function text(value: unknown, field: string, max: number, multiline = false): string {
  if (typeof value !== 'string') invalid(field, 'Enter a text value.');
  const result = multiline ? value : value.trim();
  let length = 0;
  for (const char of result) {
    const code = char.codePointAt(0)!;
    const control = code < 32 || (code >= 127 && code <= 159);
    const loneSurrogate = code >= 0xd800 && code <= 0xdfff;
    if (loneSurrogate || (control && !(multiline && '\t\n\r'.includes(char)))) invalid(field, 'Remove invalid characters.');
    length++;
  }
  if ((!multiline && !result) || length > max) invalid(field, `Enter ${multiline ? 'up to' : '1 to'} ${max} characters.`);
  return result;
}

export function validateInterview(value: unknown): ValidatedInterview {
  if (!isObject(value)) invalid('input', 'Provide the interview fields.');
  const candidateName = text(value.candidateName, 'candidateName', 100);
  const candidateEmail = text(value.candidateEmail, 'candidateEmail', 254).toLowerCase();
  if (!isSampleAddress(candidateEmail)) invalid('candidateEmail', 'Use a sample address on a reserved .example domain.');
  const position = text(value.position, 'position', 100);
  const round = text(value.round, 'round', 70);
  const panel: unknown = value.interviewerIds;
  if (!Array.isArray(panel) || panel.length < 1 || panel.length > MAX_PANEL) {
    invalid('interviewerIds', `Choose 1 to ${MAX_PANEL} interviewers.`);
  }
  const interviewerIds: string[] = [];
  for (const id of panel) {
    if (typeof id !== 'string' || findDemoStaff(id)?.role !== 'interviewer' || interviewerIds.includes(id)) {
      invalid('interviewerIds', 'Choose distinct interviewers from the demo panel.');
    }
    interviewerIds.push(id);
  }
  interviewerIds.sort();

  const date = text(value.date, 'date', 10);
  const time = text(value.time, 'time', 5);
  const timeZone = value.timeZone === undefined ? INTERVIEW_TIME_ZONE : text(value.timeZone, 'timeZone', 100);
  const resolved = resolveInterviewStart(date, time, timeZone);
  if (!resolved.ok) invalid(resolved.field, resolved.message);
  const startsAt = resolved.start;
  const durationMinutes = value.durationMinutes;
  if (typeof durationMinutes !== 'number' || !Number.isInteger(durationMinutes) || durationMinutes < 5 || durationMinutes > 480) {
    invalid('durationMinutes', 'Enter a whole number of minutes between 5 and 480.');
  }
  const endsAt = new Date(startsAt.getTime() + durationMinutes * MINUTE);

  const { locationType } = value;
  if (locationType !== 'online' && locationType !== 'office') invalid('locationType', 'Choose online or office.');
  let location = text(value.location, 'location', 512);
  if (locationType === 'online') {
    const authority = /^https:\/\/([^/?#]+)/i.exec(location)?.[1];
    const url = URL.parse(location);
    if (!authority || authority.includes('@') || /[\s\\]/u.test(location) || !url || url.protocol !== 'https:' ||
      url.username || url.password || !SAMPLE_HOST.test(url.hostname) || url.href.length > 512) {
      invalid('location', 'Use a fake HTTPS meeting link on a .example domain, without credentials.');
    }
    location = url.href;
  } else if (location.includes('://') || /^www\./i.test(location)) {
    invalid('location', 'Enter an office address or room, not a link.');
  }
  const notes = text(value.notes, 'notes', 2000, true);
  const { reminder } = value;
  if (typeof reminder !== 'boolean') invalid('reminder', 'Choose whether to send a reminder.');
  return { input: { candidateName, candidateEmail, position, round, interviewerIds, date, time, timeZone,
    durationMinutes, locationType, location, notes, reminder }, startsAt, endsAt };
}

export function requireFutureStart(interview: ValidatedInterview, now: Date): void {
  if (interview.startsAt <= now) invalid('time', 'Choose an interview start in the future.');
}

export function validateVersion(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 2_147_483_647) {
    invalid('version', 'Provide a valid interview version.');
  }
  return value;
}

export function validateIdempotencyKey(value: unknown): string {
  if (typeof value !== 'string' || !/^[!-~]{1,128}$/.test(value)) {
    invalid('idempotencyKey', 'Provide an Idempotency-Key of 1 to 128 visible ASCII characters.');
  }
  return value;
}

/** A calendar month in IST (UTC+05:30), regardless of the interview or server time zone. */
export function istMonthRange(month: string): [Date, Date] {
  if (typeof month !== 'string' || !/^\d{4}-(?:0[1-9]|1[0-2])$/.test(month) || month.startsWith('0000')) {
    invalid('month', 'Enter a valid month (YYYY-MM).');
  }
  const first = new Date(`${month}-01T00:00:00Z`);
  const next = new Date(first);
  next.setUTCMonth(first.getUTCMonth() + 1);
  const istOffset = 330 * MINUTE;
  return [new Date(first.getTime() - istOffset), new Date(next.getTime() - istOffset)];
}
