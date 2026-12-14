import { INTERVIEW_TIME_ZONE, type InterviewSummary } from '../src/lib/recruitmentTypes.ts';
import { isSampleUrl } from './model.ts';

type Schedule = Pick<InterviewSummary, 'position' | 'round' | 'startsAt' | 'endsAt' | 'locationType' | 'location'>;
type Invitation = Schedule & Pick<InterviewSummary, 'candidateName' | 'timeZone' | 'durationMinutes'>;
type CalendarEvent = Schedule & Pick<InterviewSummary, 'id' | 'version'>;

export function canShareInterview(interview: Pick<InterviewSummary, 'status' | 'startsAt' | 'endsAt'>, now: number): boolean {
  const start = Date.parse(interview.startsAt);
  return interview.status === 'scheduled' && start > now && Date.parse(interview.endsAt) > start;
}

function sampleLocation(scheduled: Schedule): string {
  if (scheduled.locationType === 'online') {
    return isSampleUrl(scheduled.location) ? scheduled.location : 'No sandbox meeting link supplied';
  }
  return scheduled.location;
}

const singleLine = (text: string) => text.replace(/\s+/g, ' ').trim();

/** Compose local plain text only. The shape excludes candidate email and recruiter-only notes. */
export function invitationText(interview: Invitation): string {
  const start = new Date(interview.startsAt);
  const end = new Date(interview.endsAt);
  const zone = interview.timeZone === INTERVIEW_TIME_ZONE ? `IST (${INTERVIEW_TIME_ZONE})` : interview.timeZone;
  const format = new Intl.DateTimeFormat('en-IN', { timeZone: interview.timeZone, dateStyle: 'full', timeStyle: 'short' });
  return [
    `Subject: [Demo] Interview invitation - ${singleLine(interview.position)}`,
    '',
    `Hello ${singleLine(interview.candidateName)},`,
    '',
    'Here are the details for this fictional LeaveDesk interview:',
    `Position: ${singleLine(interview.position)}`,
    `Round: ${singleLine(interview.round)}`,
    `Starts: ${format.format(start)} · ${zone}`,
    `Ends: ${format.format(end)} · ${zone}`,
    `Duration: ${interview.durationMinutes} minutes`,
    `${interview.locationType === 'online' ? 'Sandbox meeting' : 'Office (fictional)'}: ${singleLine(sampleLocation(interview))}`,
    '',
    'This is a sandbox example, not a real appointment. No reply is needed.',
  ].join('\n');
}

const utcStamp = (value: Date) => value.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
const icalText = (value: string) => value.replaceAll('\\', '\\\\').replaceAll(';', '\\;').replaceAll(',', '\\,').replace(/\r\n|\r|\n/g, '\\n');
const encoder = new TextEncoder();

/** RFC 5545 content lines are folded at 75 octets, including the continuation space. */
function foldLine(line: string): string {
  let folded = '';
  let octets = 0;
  for (const char of line) {
    const width = encoder.encode(char).length;
    if (octets + width > 75) {
      folded += '\r\n ';
      octets = 1;
    }
    folded += char;
    octets += width;
  }
  return folded;
}

export function interviewCalendarFile(interview: CalendarEvent, generatedAt: Date): { filename: string; contents: string } {
  // IDs come from the local database. Do not put a candidate name, email or notes in the file.
  const id = interview.id.replace(/[^a-f0-9-]/gi, '');
  const summary = `[Demo] Interview: ${interview.position}`;
  const description = `Fictional LeaveDesk sandbox interview · ${interview.round}\nManual import only. This file is not a calendar invitation and does not sync.`;
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//LeaveDesk//Recruitment Sandbox//EN',
    'BEGIN:VEVENT',
    `UID:${id}@leavedesk.example`,
    `DTSTAMP:${utcStamp(generatedAt)}`,
    `DTSTART:${utcStamp(new Date(interview.startsAt))}`,
    `DTEND:${utcStamp(new Date(interview.endsAt))}`,
    `SEQUENCE:${interview.version}`, // Stays monotonic across edits, without promising import will update it.
    `SUMMARY:${icalText(summary)}`,
    `DESCRIPTION:${icalText(description)}`,
    `LOCATION:${icalText(sampleLocation(interview))}`,
    'TRANSP:TRANSPARENT', // A fictional slot should not mark the importing calendar as busy.
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  // No METHOD, ORGANIZER, ATTENDEE or VALARM: save information, don't schedule or notify anyone.
  return { filename: `leavedesk-interview-${id.slice(0, 8)}.ics`, contents: `${lines.map(foldLine).join('\r\n')}\r\n` };
}
