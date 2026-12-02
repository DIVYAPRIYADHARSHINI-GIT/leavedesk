// The rules for a leave application, as one pure function. The Apply Leave page runs it on every
// keystroke for the live summary, and the mock backend runs it again before saving, so the two can
// never disagree. A real backend should enforce the same rules server-side.

import type {
  HalfDaySession,
  Holiday,
  ISODate,
  LeaveAttachment,
  LeaveBalance,
  LeaveRequest,
  LeaveTypeId,
} from '../types';
import { LEAVE_TYPES } from '../types';
import { daysBetween, eachDateISO, formatDate, formatShortRange, isValidISODate, isWeekendISO, rangesOverlap, yearOf } from './dates';
import { formatDays, formatNumber } from './format';
import { LEAVE_TYPE_META } from './leaveMeta';
import { chargeableDays, publicHolidaySet } from './workingDays';

export const REASON_MIN = 5;
export const REASON_MAX = 500;
export const ATTACHMENT_MAX_BYTES = 5 * 1024 * 1024;
export const ATTACHMENT_EXTENSIONS = ['pdf', 'png', 'jpg', 'jpeg'] as const;
export const ATTACHMENT_MIME_TYPES = ['application/pdf', 'image/png', 'image/jpeg'] as const;
/** Sick leave longer than this many days should carry a medical certificate. */
export const SICK_CERTIFICATE_DAYS = 2;
/** Earned leave is expected to be applied this many calendar days ahead. */
export const EARNED_NOTICE_DAYS = 7;

export type LeaveField = 'type' | 'from' | 'to' | 'halfDay' | 'reason' | 'attachment' | 'form';

export type IssueCode =
  | 'type_required'
  | 'from_required'
  | 'to_required'
  | 'invalid_date'
  | 'range_reversed'
  | 'past_date'
  | 'cross_year'
  | 'too_far'
  | 'half_day_multi'
  | 'no_working_days'
  | 'overlap'
  | 'insufficient_balance'
  | 'reason_short'
  | 'reason_long'
  | 'attachment_type'
  | 'attachment_size'
  | 'certificate_recommended'
  | 'short_notice';

export interface ValidationIssue {
  code: IssueCode;
  field: LeaveField;
  message: string;
}

export interface LeaveDraft {
  type: LeaveTypeId | '';
  from: string;
  to: string;
  halfDay: HalfDaySession | null;
  reason: string;
  attachment: LeaveAttachment | null;
}

export interface RuleContext {
  today: ISODate;
  holidays: readonly Holiday[];
  /** The applicant's existing requests, any status. */
  existing: readonly LeaveRequest[];
  /** The applicant's balances per year. A missing year skips the balance check. */
  balancesByYear: Readonly<Record<number, readonly LeaveBalance[]>>;
  /** The last date that may be requested, inclusive. Defaults to 31 Dec of next year. */
  maxDate?: ISODate;
}

export interface LeavePreview {
  /** Both dates valid and in order. */
  hasRange: boolean;
  calendarDays: number;
  weekendDays: number;
  /** Public holidays on weekdays inside the range; they are skipped. */
  holidays: Holiday[];
  /** Optional (restricted) holidays inside the range; they count as working days. */
  optionalHolidays: Holiday[];
  workingDates: ISODate[];
  /** Days that will be charged. */
  days: number;
  year: number | null;
  balance: LeaveBalance | null;
  balanceBefore: number | null;
  balanceAfter: number | null;
  overlaps: LeaveRequest[];
}

export interface RuleResult {
  preview: LeavePreview;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
}

export function emptyDraft(): LeaveDraft {
  return { type: '', from: '', to: '', halfDay: null, reason: '', attachment: null };
}

export function defaultMaxDate(today: ISODate): ISODate {
  return `${yearOf(today) + 1}-12-31`;
}

function isActive(request: LeaveRequest): boolean {
  return request.status === 'pending' || request.status === 'approved';
}

/** Two half days on the same date in different sessions don't clash. */
function compatibleHalfDays(
  a: { from: ISODate; to: ISODate; halfDay: HalfDaySession | null },
  b: { from: ISODate; to: ISODate; halfDay: HalfDaySession | null },
): boolean {
  return Boolean(
    a.halfDay && b.halfDay && a.from === a.to && b.from === b.to && a.from === b.from && a.halfDay !== b.halfDay,
  );
}

/** Active requests that share at least one working date with the draft. */
export function findOverlaps(
  draft: { from: ISODate; to: ISODate; halfDay: HalfDaySession | null; workingDates: readonly ISODate[] },
  existing: readonly LeaveRequest[],
  ignoreId?: string,
): LeaveRequest[] {
  const dates = new Set(draft.workingDates);
  return existing.filter(
    (request) =>
      request.id !== ignoreId &&
      isActive(request) &&
      rangesOverlap(draft.from, draft.to, request.from, request.to) &&
      request.workingDates.some((date) => dates.has(date)) &&
      !compatibleHalfDays(draft, request),
  );
}

function fileExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot === -1 ? '' : name.slice(dot + 1).toLowerCase();
}

export function validateAttachment(attachment: LeaveAttachment): ValidationIssue | null {
  const extensionOk = (ATTACHMENT_EXTENSIONS as readonly string[]).includes(fileExtension(attachment.name));
  const mimeOk = !attachment.mimeType || (ATTACHMENT_MIME_TYPES as readonly string[]).includes(attachment.mimeType);
  if (!extensionOk || !mimeOk) {
    return { code: 'attachment_type', field: 'attachment', message: 'Attach a PDF, PNG or JPG file.' };
  }
  if (attachment.size > ATTACHMENT_MAX_BYTES) {
    return { code: 'attachment_size', field: 'attachment', message: 'The file is larger than 5 MB.' };
  }
  return null;
}

function describeOverlap(request: LeaveRequest): string {
  const label = LEAVE_TYPE_META[request.type].label.toLowerCase();
  return `${request.status === 'approved' ? 'approved' : 'pending'} ${label} on ${formatShortRange(request.from, request.to)} (${request.id})`;
}

export function evaluateLeaveRequest(draft: LeaveDraft, ctx: RuleContext): RuleResult {
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];
  const preview: LeavePreview = {
    hasRange: false,
    calendarDays: 0,
    weekendDays: 0,
    holidays: [],
    optionalHolidays: [],
    workingDates: [],
    days: 0,
    year: null,
    balance: null,
    balanceBefore: null,
    balanceAfter: null,
    overlaps: [],
  };

  const type = draft.type && LEAVE_TYPES.includes(draft.type) ? draft.type : null;
  if (!type) errors.push({ code: 'type_required', field: 'type', message: 'Choose a leave type.' });

  const fromValid = isValidISODate(draft.from);
  const toValid = isValidISODate(draft.to);
  if (!draft.from) errors.push({ code: 'from_required', field: 'from', message: 'Pick a start date.' });
  else if (!fromValid) errors.push({ code: 'invalid_date', field: 'from', message: 'Enter a valid start date.' });
  if (!draft.to) errors.push({ code: 'to_required', field: 'to', message: 'Pick an end date.' });
  else if (!toValid) errors.push({ code: 'invalid_date', field: 'to', message: 'Enter a valid end date.' });

  if (fromValid && toValid) {
    const maxDate = ctx.maxDate ?? defaultMaxDate(ctx.today);
    if (draft.to < draft.from) {
      errors.push({ code: 'range_reversed', field: 'to', message: 'The end date is before the start date.' });
    } else {
      preview.hasRange = true;
      if (draft.from < ctx.today) {
        errors.push({
          code: 'past_date',
          field: 'from',
          message: `The start date is in the past. Pick ${formatDate(ctx.today)} or later.`,
        });
      }
      if (yearOf(draft.from) !== yearOf(draft.to)) {
        errors.push({
          code: 'cross_year',
          field: 'to',
          message: `A request can't run into a new year, because balances reset. Split it at 31 Dec ${yearOf(draft.from)}.`,
        });
      }
      if (draft.to > maxDate) {
        errors.push({ code: 'too_far', field: 'to', message: `You can apply for dates up to ${formatDate(maxDate)}.` });
      }
      if (draft.halfDay && draft.from !== draft.to) {
        errors.push({
          code: 'half_day_multi',
          field: 'halfDay',
          message: 'A half day can only be taken on a single date.',
        });
      }

      // Guard against absurd ranges before walking them day by day.
      const span = daysBetween(draft.from, draft.to) + 1;
      if (span <= 400) {
        const publicDates = publicHolidaySet(ctx.holidays);
        const dates = eachDateISO(draft.from, draft.to);
        preview.calendarDays = dates.length;
        for (const date of dates) {
          if (isWeekendISO(date)) {
            preview.weekendDays += 1;
          } else if (publicDates.has(date)) {
            preview.holidays.push(...ctx.holidays.filter((h) => h.date === date && h.kind === 'public'));
          } else {
            preview.workingDates.push(date);
          }
        }
        const workingSet = new Set(preview.workingDates);
        preview.optionalHolidays = ctx.holidays.filter((h) => h.kind === 'optional' && workingSet.has(h.date));
        preview.days = chargeableDays(preview.workingDates, draft.from === draft.to ? draft.halfDay : null);
        preview.year = yearOf(draft.from);

        if (preview.workingDates.length === 0) {
          errors.push({
            code: 'no_working_days',
            field: 'to',
            message: 'These dates are all weekends or public holidays, so no leave is needed.',
          });
        }

        preview.overlaps = findOverlaps(
          { from: draft.from, to: draft.to, halfDay: draft.halfDay, workingDates: preview.workingDates },
          ctx.existing,
        );
        if (preview.overlaps.length > 0) {
          const [first, ...rest] = preview.overlaps;
          errors.push({
            code: 'overlap',
            field: 'from',
            message: `These dates overlap your ${describeOverlap(first)}${rest.length ? ` and ${rest.length} more` : ''}.`,
          });
        }

        if (type && yearOf(draft.from) === yearOf(draft.to)) {
          const balance = ctx.balancesByYear[preview.year]?.find((b) => b.type === type) ?? null;
          preview.balance = balance;
          if (balance) {
            preview.balanceBefore = balance.available;
            preview.balanceAfter = balance.available - preview.days;
            if (preview.days > 0 && preview.days > balance.available) {
              const label = LEAVE_TYPE_META[type].label.toLowerCase();
              errors.push({
                code: 'insufficient_balance',
                field: 'type',
                message:
                  balance.available <= 0
                    ? `You have no ${label} left for ${preview.year}.`
                    : `Not enough ${label}: this needs ${formatDays(preview.days)} but only ${formatDays(balance.available)} ${balance.available === 1 ? 'is' : 'are'} available.`,
              });
            }
          }
        }

        if (type === 'sick' && preview.days > SICK_CERTIFICATE_DAYS && !draft.attachment) {
          warnings.push({
            code: 'certificate_recommended',
            field: 'attachment',
            message: `Sick leave of more than ${SICK_CERTIFICATE_DAYS} days usually needs a medical certificate.`,
          });
        }
        if (type === 'earned' && draft.from >= ctx.today && daysBetween(ctx.today, draft.from) < EARNED_NOTICE_DAYS) {
          warnings.push({
            code: 'short_notice',
            field: 'from',
            message: `Earned leave is normally applied at least ${EARNED_NOTICE_DAYS} days ahead. Your manager may ask about the short notice.`,
          });
        }
      } else {
        errors.push({ code: 'too_far', field: 'to', message: 'That range is too long for one request.' });
      }
    }
  }

  const reason = draft.reason.trim();
  if (reason.length < REASON_MIN) {
    errors.push({
      code: 'reason_short',
      field: 'reason',
      message: reason.length === 0 ? 'Add a short reason.' : `Add a little more detail (at least ${REASON_MIN} characters).`,
    });
  } else if (reason.length > REASON_MAX) {
    errors.push({ code: 'reason_long', field: 'reason', message: `Keep the reason under ${REASON_MAX} characters.` });
  }

  if (draft.attachment) {
    const issue = validateAttachment(draft.attachment);
    if (issue) errors.push(issue);
  }

  return { preview, errors, warnings };
}

/** First error per field, for inline messages. */
export function errorsByField(issues: readonly ValidationIssue[]): Partial<Record<LeaveField, string>> {
  const map: Partial<Record<LeaveField, string>> = {};
  for (const issue of issues) {
    if (!map[issue.field]) map[issue.field] = issue.message;
  }
  return map;
}

export function describeDays(days: number): string {
  return days === 0.5 ? 'Half a day' : formatDays(days);
}

export { formatNumber };
