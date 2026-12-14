import { useRef, useState } from 'react';
import { ArrowLeft, CalendarDays, CheckCheck, Clock3, History, Link2Off, Mail, MapPin, Pencil, RefreshCw, Users, Video, XCircle } from 'lucide-react';
import { Button, buttonClass } from '../src/components/ui/Button';
import { INTERVIEW_TIME_ZONE } from '../src/lib/recruitmentTypes';
import type { DeliveryView, InterviewDetail } from '../src/lib/recruitmentTypes';
import { changedInterview, interviewPath, useInterviewWrite, useResource } from './api';
import { ManualInterviewSharing } from './ManualInterviewSharing';
import { canShareInterview } from './manualSharing';
import { isSampleEmail, isSampleUrl, istDate, istTime } from './model';
import { Avatar, Confirm, Empty, Issue, Load, Status, Title, useNow } from './ui';

const deliveryLabels = { pending: 'Pending', accepted: 'Accepted (simulated)', failed: 'Failed', suppressed: 'Suppressed' };
const deliveryKinds = { invite: 'Interview invitation', update: 'Interview update', cancel: 'Cancellation notice', reminder: 'Reminder', calendar_upsert: 'Calendar simulation', calendar_cancel: 'Calendar cancellation simulation' };
const reasonLabels: Record<string, string> = {
  TOO_CLOSE: 'Skipped: the interview is too close to start for a 60-minute reminder.',
  SUPERSEDED: 'Replaced by a newer interview change.',
  CANCELLED: 'The interview was cancelled.',
  COMPLETED: 'The interview was marked completed.',
  REMINDER_DISABLED: 'The simulated reminder was turned off.',
  INTERVIEW_INACTIVE: 'This interview is no longer active.',
  RECIPIENT_NOT_REMOVED: 'This recipient is still on the interview.',
  INTERVIEW_STARTED: 'The interview already started.',
  INTERVIEW_ENDED: 'The interview already ended.',
  PROVIDER_TEMPORARY: 'The fake provider could not accept this attempt. A retry is pending.',
  RETRIES_EXHAUSTED: 'The fake provider did not accept the job after its retry limit.',
  PROVIDER_PERMANENT: 'The fake provider rejected the job.',
  INVALID_SAMPLE_ADDRESS: 'The sandbox recipient address was not valid.',
  INVALID_PAYLOAD: 'The simulated job did not have valid data.',
  PROVIDER_ERROR: 'The fake provider reported an error.',
};
const changeLabels = { scheduled: 'Scheduled', edited: 'Edited', rescheduled: 'Rescheduled', cancelled: 'Cancelled', completed: 'Marked completed' };
const timestamp = (value: string) => `${istDate(value)} · ${istTime(value)} IST`;

function Deliveries({ deliveries, refresh }: { deliveries: DeliveryView[]; refresh: () => void }) {
  return <section className="r-card r-detail-panel" aria-labelledby="delivery-heading" data-testid="simulated-deliveries">
    <div className="r-detail-heading"><span className="r-icon-box"><Mail size={18} aria-hidden="true" /></span><div><h2 id="delivery-heading">Simulated notifications</h2><p>Queue and fake provider activity. Nothing is sent.</p></div><Button variant="ghost" size="icon" aria-label="Refresh interview and simulated notifications" onClick={refresh} data-testid="refresh-deliveries"><RefreshCw size={17} aria-hidden="true" /></Button></div>
    {!deliveries.length ? <p className="r-muted">No simulated activity recorded.</p> : <ul role="list" className="r-deliveries">{deliveries.map((row) => {
      const reason = row.reason ? reasonLabels[row.reason] ?? row.reason : null;
      return <li key={row.id} data-testid="delivery-row">
        <div className="r-delivery-line"><strong>{deliveryKinds[row.kind]}</strong><span className={`r-pill r-${row.status}`} data-testid="delivery-status">{deliveryLabels[row.status]}</span></div>
        <p>{row.recipient && isSampleEmail(row.recipient) ? row.recipient : 'No external recipient'}</p>
        <p>{row.status === 'accepted' ? 'The fake provider accepted this job. No real delivery occurred.' : reason || (row.status === 'pending' ? 'Waiting for the simulated provider.' : 'No reason recorded by the sandbox.')}</p>
        <p className="r-delivery-meta">Due {timestamp(row.dueAt)} · Updated {timestamp(row.changedAt)} · {row.attempts} {row.attempts === 1 ? 'attempt' : 'attempts'}</p>
      </li>;
    })}</ul>}
  </section>;
}

export function Detail({ id, manager }: { id: string; manager: boolean }) {
  const resource = useResource<InterviewDetail>(interviewPath(id));
  const write = useInterviewWrite();
  const trigger = useRef<HTMLButtonElement | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const now = useNow();
  const [action, setAction] = useState<'cancel' | 'complete' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [feedback, setFeedback] = useState<{ text: string; conflict?: boolean } | null>(null);
  const [saved, setSaved] = useState<InterviewDetail>();
  const interview = resource.state === 'ready' ? (saved && saved.version > resource.data.version ? saved : resource.data) : undefined;
  const management = manager ? interview?.management : undefined;
  const canComplete = !!interview && Date.parse(interview.endsAt) <= now;
  const back = <a className="r-back" href="#interviews" data-testid="back-to-interviews"><ArrowLeft size={16} aria-hidden="true" /> Back to interviews</a>;

  function close() {
    setAction(null);
    setError(null);
    write.reset();
    requestAnimationFrame(() => trigger.current?.focus());
  }

  function refresh() {
    setSaved(undefined);
    resource.reload();
    heading.current?.focus();
  }

  async function confirm() {
    if (!action || !interview || busy || !management) return;
    setBusy(true);
    setError(null);
    try {
      const detail = await write.send<InterviewDetail>(`${interviewPath(id)}/${action}`, 'POST', { version: interview.version });
      setSaved(detail);
      setAction(null);
      setFeedback({ text: action === 'cancel' ? 'Interview cancelled. Any notification activity is simulated.' : 'Interview marked completed.' });
      requestAnimationFrame(() => heading.current?.focus());
    } catch (failure) {
      const latest = await changedInterview(failure, interview);
      if (latest) {
        setAction(null);
        write.reset();
        setSaved(latest);
        setFeedback({ text: 'This interview changed since you opened it. Review the latest details before trying again.', conflict: true });
        requestAnimationFrame(() => heading.current?.focus());
      } else setError(failure);
    } finally { setBusy(false); }
  }

  return <>
    {back}
    <Title titleRef={heading} eyebrow="Interview details" title={interview?.candidateName ?? 'Interview details'} actions={management && interview?.status === 'scheduled' && (
      <a className={buttonClass('secondary', 'lg')} href={`#interviews/${encodeURIComponent(id)}/edit`} data-testid="edit-interview"><Pencil size={17} aria-hidden="true" /> Edit / reschedule</a>
    )}>{interview && `${interview.position} · ${interview.round}`}</Title>
    {feedback && (feedback.conflict ? <Issue>{feedback.text}</Issue> : <p className="r-feedback" role="status">{feedback.text}</p>)}
    {resource.state === 'loading' && <Load>Loading interview…</Load>}
    {resource.state === 'error' && <Issue error={resource.error} retry={refresh} />}
    {interview && <div className={`r-detail-grid${management ? '' : ' r-read-only'}`} data-testid="interview-detail">
      <div className="r-stack">
        <section className="r-card r-detail-panel" aria-labelledby="overview-heading">
          <div className="r-detail-heading"><span className="r-icon-box"><CalendarDays size={19} aria-hidden="true" /></span><div><h2 id="overview-heading">Interview overview</h2><p>{management ? 'Schedule and participation' : 'Assigned interview · read-only'}</p></div><Status value={interview.status} /></div>
          <dl className="r-facts">
            <div><dt><Clock3 size={15} aria-hidden="true" /> Date and time</dt><dd>{istDate(interview.startsAt)}<br /><span>{istTime(interview.startsAt)} – {istTime(interview.endsAt)} IST · {interview.durationMinutes} min{istDate(interview.endsAt) !== istDate(interview.startsAt) ? ` · ends ${istDate(interview.endsAt)}` : ''}</span>{interview.timeZone !== INTERVIEW_TIME_ZONE && <><br /><span>Scheduled as {interview.date} at {interview.time} in {interview.timeZone}</span></>}</dd></div>
            <div><dt>{interview.locationType === 'online' ? <Video size={15} aria-hidden="true" /> : <MapPin size={15} aria-hidden="true" />} Format and location</dt><dd>{interview.locationType === 'online' ? 'Online' : 'Office'}<br /><span>{interview.locationType === 'online' && !isSampleUrl(interview.location) ? 'No sandbox link available' : interview.location}</span></dd></div>
            <div className="r-fact-wide"><dt><Users size={15} aria-hidden="true" /> Interview panel</dt><dd>{interview.interviewers.length ? <ul role="list" className="r-panelists">{interview.interviewers.map((person) => <li className="r-person" key={person.id}><Avatar name={person.name} />{person.name}</li>)}</ul> : 'No interviewers listed'}</dd></div>
          </dl>
        </section>
        {management && <>
          <section className="r-card r-detail-panel" aria-labelledby="private-heading" data-testid="management-detail">
            <div className="r-detail-heading"><Avatar name={interview.candidateName} /><div><h2 id="private-heading">Recruiter details</h2><p>Visible only to HR and admins</p></div></div>
            <dl className="r-facts">
              <div><dt>Candidate email</dt><dd>{isSampleEmail(management.candidateEmail) ? management.candidateEmail : 'No sandbox address available'}</dd></div>
              <div><dt>Reminder</dt><dd>{management.reminder ? '60 minutes before (simulated)' : 'Off'}</dd></div>
              <div className="r-fact-wide"><dt>Internal notes</dt><dd className="whitespace-pre-wrap">{management.notes || 'No notes added.'}</dd></div>
            </dl>
            {interview.status === 'scheduled' && <div className="r-actions r-action-footer">
              <Button variant="secondary" disabled={!canComplete} aria-describedby={!canComplete ? 'complete-hint' : undefined} icon={<CheckCheck size={17} aria-hidden="true" />} onClick={(event) => { trigger.current = event.currentTarget; setAction('complete'); }} data-testid="complete-interview">Mark completed</Button>
              <Button className="r-danger-text" variant="ghost" icon={<XCircle size={17} aria-hidden="true" />} onClick={(event) => { trigger.current = event.currentTarget; setAction('cancel'); }} data-testid="cancel-interview">Cancel interview</Button>
              {!canComplete && <p className="r-hint basis-full" id="complete-hint">You can mark this interview completed after its end time.</p>}
            </div>}
          </section>
          <section className="r-card r-detail-panel" aria-labelledby="history-heading">
            <div className="r-detail-heading"><span className="r-icon-box"><History size={18} aria-hidden="true" /></span><div><h2 id="history-heading">Change history</h2><p>Recorded changes to this interview</p></div></div>
            {management.history.length ? <ol className="r-history">{management.history.map((item, index) => <li key={`${item.action}-${item.at}-${index}`}><strong>{changeLabels[item.action]}</strong><p>{item.actor} · {timestamp(item.at)}</p>{item.previousStart && <p>Previous start: {timestamp(item.previousStart)}</p>}{item.newStart && <p>New start: {timestamp(item.newStart)}</p>}</li>)}</ol> : <p className="r-muted">No history recorded.</p>}
          </section>
        </>}
      </div>
      {management && <div className="r-stack">
        {canShareInterview(interview, now) && <ManualInterviewSharing key={interview.version} interview={interview} />}
        <section className="r-card r-detail-panel" aria-labelledby="connection-heading" data-testid="calendar-connection">
          <div className="r-detail-heading"><span className="r-icon-box"><Link2Off size={18} aria-hidden="true" /></span><div><h2 id="connection-heading">Calendar integration</h2><p>Not connected</p></div></div>
          <p className="r-muted">No real calendar is connected. {management.simulatedCalendar ? `Fake adapter record: ${management.simulatedCalendar.status} (version ${management.simulatedCalendar.version}).` : 'No fake adapter record yet.'}</p>
        </section>
        <Deliveries deliveries={management.deliveries} refresh={refresh} />
      </div>}
    </div>}
    {action && <Confirm title={action === 'cancel' ? 'Cancel this interview?' : 'Mark this interview completed?'} action={action === 'cancel' ? 'Cancel interview' : 'Mark completed'} danger={action === 'cancel'} busy={busy} error={error} onClose={close} onConfirm={() => void confirm()}>
      {action === 'cancel' ? 'The interview will remain in the schedule as cancelled. No real cancellation email will be sent.' : 'The interview will stay on record, but can no longer be edited or cancelled.'}
    </Confirm>}
  </>;
}

export function Unavailable() {
  return <><Title eyebrow="Recruitment workspace" title="Access unavailable" /><div className="r-card"><Empty title="This view is restricted" action={<a className={buttonClass('secondary')} href="#interviews">Back to interviews</a>}>Only HR and admin demo accounts can manage interviews or use the calendar.</Empty></div></>;
}
