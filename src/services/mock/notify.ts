// Notification wording, shared by the seed data and the live mock backend so both read the same.

import type { LeaveRequest, LeaveTypeId } from '../../types';
import { formatShortRange } from '../../lib/dates';
import { firstName, formatDays } from '../../lib/format';
import { LEAVE_TYPE_META } from '../../lib/leaveMeta';

type LeaveLike = Pick<LeaveRequest, 'type' | 'from' | 'to' | 'days'>;

export interface NotificationText {
  title: string;
  message: string;
}

export function leaveLabel(type: LeaveTypeId): string {
  return LEAVE_TYPE_META[type].label.toLowerCase();
}

function amount(days: number): string {
  return days === 0.5 ? 'a half day' : formatDays(days);
}

function range(leave: LeaveLike): string {
  return formatShortRange(leave.from, leave.to);
}

function quoted(comment: string | null): string {
  const text = comment?.trim();
  return text ? ` “${text}”` : '';
}

export function requestedText(employeeName: string, leave: LeaveLike): NotificationText {
  return {
    title: 'New leave request',
    message: `${employeeName} requested ${amount(leave.days)} of ${leaveLabel(leave.type)} for ${range(leave)}.`,
  };
}

export function decisionText(
  decision: 'approved' | 'rejected',
  approverName: string,
  leave: LeaveLike,
  comment: string | null,
): NotificationText {
  const who = firstName(approverName);
  if (decision === 'approved') {
    return {
      title: 'Leave approved',
      message: `${who} approved your ${leaveLabel(leave.type)} for ${range(leave)}.${quoted(comment)}`,
    };
  }
  return {
    title: 'Leave request declined',
    message: `${who} declined your ${leaveLabel(leave.type)} for ${range(leave)}.${quoted(comment)}`,
  };
}

export function cancelledText(employeeName: string, leave: LeaveLike, wasApproved: boolean): NotificationText {
  const who = firstName(employeeName);
  return wasApproved
    ? { title: 'Leave cancelled', message: `${who} cancelled their ${leaveLabel(leave.type)} for ${range(leave)}.` }
    : {
        title: 'Leave request withdrawn',
        message: `${who} withdrew their ${leaveLabel(leave.type)} request for ${range(leave)}.`,
      };
}

export function adjustedText(delta: number, type: LeaveTypeId, note: string): NotificationText {
  const verb = delta > 0 ? 'added' : 'removed';
  return {
    title: 'Leave balance updated',
    message: `HR ${verb} ${formatDays(Math.abs(delta))} of ${leaveLabel(type)}: ${note.replace(/\.$/, '')}.`,
  };
}

export function autoCancelledText(leave: LeaveLike, holidayName: string): NotificationText {
  return {
    title: 'Leave no longer needed',
    message: `${range(leave)} is now a public holiday (${holidayName}), so your ${leaveLabel(leave.type)} request was cancelled and the days returned.`,
  };
}

export function recalculatedText(leave: LeaveLike, previousDays: number): NotificationText {
  return {
    title: 'Leave recalculated',
    message: `The holiday calendar changed, so your ${leaveLabel(leave.type)} for ${range(leave)} now counts ${formatDays(leave.days)} instead of ${formatDays(previousDays)}.`,
  };
}
