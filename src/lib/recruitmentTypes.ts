// Wire types shared only by the local recruitment UI and its separate Node API.
export const RECRUITMENT_API = '/local-api/recruitment';
export const INTERVIEW_TIME_ZONE = 'Asia/Kolkata';
export const REMINDER_MINUTES = 60;

export type RecruitmentRole = 'hr' | 'admin' | 'interviewer' | 'employee';
export interface StaffRef {
  id: string;
  name: string;
}
export interface DemoAccount extends StaffRef {
  email: string;
  role: RecruitmentRole;
}
export interface RecruitmentSession extends DemoAccount {
  /** Provided by the person signing in; not an identity claim. */
  displayName: string;
}
export const canManageInterviews = (role: RecruitmentRole) => role === 'hr' || role === 'admin';

export type InterviewStatus = 'scheduled' | 'completed' | 'cancelled';
export interface InterviewInput {
  candidateName: string;
  candidateEmail: string;
  position: string;
  round: string;
  interviewerIds: string[];
  /** Civil date and time in timeZone, not the browser's local time. */
  date: string;
  time: string;
  durationMinutes: number;
  timeZone: string;
  locationType: 'online' | 'office';
  location: string;
  notes: string;
  reminder: boolean;
}

export interface InterviewSummary {
  id: string;
  version: number;
  status: InterviewStatus;
  candidateName: string;
  position: string;
  round: string;
  interviewers: StaffRef[];
  date: string;
  time: string;
  durationMinutes: number;
  timeZone: string;
  startsAt: string;
  endsAt: string;
  locationType: InterviewInput['locationType'];
  location: string;
}

export interface InterviewChange {
  action: 'scheduled' | 'edited' | 'rescheduled' | 'cancelled' | 'completed';
  actor: string;
  at: string;
  previousStart?: string;
  previousZone?: string;
  newStart?: string;
  newZone?: string;
}
export type DeliveryKind = 'invite' | 'update' | 'cancel' | 'reminder' | 'calendar_upsert' | 'calendar_cancel' | 'first_login';
export type DeliveryStatus = 'pending' | 'accepted' | 'failed' | 'suppressed';
export interface DeliveryView {
  id: string;
  kind: Exclude<DeliveryKind, 'first_login'>;
  recipient: string | null;
  status: DeliveryStatus;
  dueAt: string;
  changedAt: string;
  attempts: number;
  reason: string | null;
}
export interface InterviewDetail extends InterviewSummary {
  /** Entire property is absent for an assigned interviewer. */
  management?: {
    candidateEmail: string;
    notes: string;
    reminder: boolean;
    history: InterviewChange[];
    deliveries: DeliveryView[];
    simulatedCalendar: { eventId: string; status: 'scheduled' | 'cancelled'; version: number } | null;
  };
}
