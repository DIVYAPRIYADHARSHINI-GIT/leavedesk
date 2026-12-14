import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowLeft, Bell, CalendarDays, ClipboardList, Clock3, Link2Off, ShieldCheck, UserRound } from 'lucide-react';
import { Button, buttonClass } from '../src/components/ui/Button';
import { HOSTED_RECRUITMENT_EXAMPLES } from '../src/lib/hostedRecruitmentExamples';
import { INTERVIEW_TIME_ZONE, REMINDER_MINUTES, type InterviewDetail, type InterviewInput, type StaffRef } from '../src/lib/recruitmentTypes';
import { resolveInterviewStart } from '../src/lib/interviewTime';
import { ApiError, changedInterview, interviewPath, useInterviewWrite, useResource, type FieldErrors } from './api';
import { hostedReview } from './mode';
import { isSampleEmail, isSampleUrl, newInterview, reminderTooClose } from './model';
import { Issue, Load, Notice, Title, useNow } from './ui';

function labelProps(name: keyof InterviewInput, hint: string | undefined, errors: FieldErrors) {
  return { id: `field-${name}`, name, 'aria-invalid': errors[name] ? true : undefined, 'aria-describedby': [hint && `hint-${name}`, errors[name] && `error-${name}`].filter(Boolean).join(' ') || undefined, 'data-testid': `field-${name}` };
}

function Field({ name, label, hint, errors, children }: { name: keyof InterviewInput; label: string; hint?: string; errors: FieldErrors; children: (p: ReturnType<typeof labelProps>) => ReactNode }) {
  return <div className="r-field"><label htmlFor={`field-${name}`}>{label}</label>{children(labelProps(name, hint, errors))}{hint && <p id={`hint-${name}`} className="r-hint">{hint}</p>}{errors[name] && <p className="r-field-error" id={`error-${name}`}>{[errors[name]].flat().join(' ')}</p>}</div>;
}

const retainedValues = (record: InterviewDetail): InterviewInput => ({
  candidateName: record.candidateName, candidateEmail: record.management?.candidateEmail ?? '',
  position: record.position, round: record.round, interviewerIds: record.interviewers.map(({ id }) => id),
  date: record.date, time: record.time, durationMinutes: record.durationMinutes, timeZone: record.timeZone,
  locationType: record.locationType, location: record.location, notes: record.management?.notes ?? '', reminder: record.management?.reminder ?? false,
});

function validate(input: InterviewInput) {
  const errors: FieldErrors = {};
  if (!input.candidateName) errors.candidateName = 'Enter a fictional candidate’s name.';
  if (!isSampleEmail(input.candidateEmail)) errors.candidateEmail = 'Enter an email address ending in .example.';
  if (!input.position) errors.position = 'Enter a position.';
  if (!input.round) errors.round = 'Enter an interview round.';
  if (!input.interviewerIds.length) errors.interviewerIds = 'Select at least one interviewer.';
  if (!input.date) errors.date = 'Choose an interview date.';
  if (!input.time) errors.time = 'Choose a start time.';
  if (!input.timeZone) errors.timeZone = 'Choose a time zone.';
  if (input.date && input.time && input.timeZone) {
    const timing = resolveInterviewStart(input.date, input.time, input.timeZone);
    if (!timing.ok) errors[timing.field] = timing.message;
  }
  if (!Number.isInteger(input.durationMinutes) || input.durationMinutes < 5 || input.durationMinutes > 480) errors.durationMinutes = 'Enter a whole number of minutes between 5 and 480.';
  if (input.locationType === 'online' && !isSampleUrl(input.location)) errors.location = 'Use an HTTPS link with a .example hostname.';
  if (input.locationType === 'office' && (!input.location || /:\/\/|^www\./i.test(input.location))) errors.location = 'Enter a fictional office or room, not a link.';
  return errors;
}

function Editor({ record, onConflict, onSaved }: { record?: InterviewDetail; onConflict?: (latest: InterviewDetail) => void; onSaved: (detail: InterviewDetail, text: string) => void }) {
  const [input, setInput] = useState(() => record ? retainedValues(record) : {
    ...newInterview(), ...(hostedReview ? HOSTED_RECRUITMENT_EXAMPLES[0] : {}),
  });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [failure, setFailure] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const staff = useResource<{ interviewers: StaffRef[] }>('/interviewers');
  const write = useInterviewWrite();
  const now = useNow();
  const tooClose = input.reminder && reminderTooClose(input.date, input.time, now, input.timeZone);
  const rescheduling = record && (record.date !== input.date || record.time !== input.time || record.timeZone !== input.timeZone.trim() || record.durationMinutes !== input.durationMinutes);
  const back = record ? `#interviews/${encodeURIComponent(record.id)}` : '#interviews';

  function change<K extends keyof InterviewInput>(key: K, value: InterviewInput[K]) {
    setInput((current) => ({ ...current, [key]: value, ...(key === 'locationType' ? { location: '' } : {}) }));
    setErrors((current) => Object.fromEntries(Object.entries(current).filter(([field]) => field !== key && !(key === 'locationType' && field === 'location'))));
    setFailure(null);
    setAttempted(false);
    write.reset();
  }

  function useExample(address: string) {
    const example = HOSTED_RECRUITMENT_EXAMPLES.find(({ candidateEmail }) => candidateEmail === address);
    if (!example) return;
    setInput((current) => ({ ...current, ...example }));
    setErrors({});
    setFailure(null);
    setAttempted(false);
    write.reset();
  }

  function focusInvalid() {
    const element = form.current;
    requestAnimationFrame(() => {
      if (element?.isConnected) (element.querySelector<HTMLElement>('[aria-invalid="true"]:not(fieldset), fieldset[aria-invalid="true"] input') ?? element.querySelector<HTMLElement>('[data-form-feedback]'))?.focus();
    });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || staff.state !== 'ready') return;
    const clean = { ...input, candidateName: input.candidateName.trim(), candidateEmail: input.candidateEmail.trim(), position: input.position.trim(), round: input.round.trim(), location: input.location.trim(), notes: input.notes.trim(), timeZone: input.timeZone.trim() };
    const invalid = validate(clean);
    setErrors(invalid);
    setAttempted(true);
    setFailure(null);
    if (Object.keys(invalid).length) { focusInvalid(); return; }
    setBusy(true);
    try {
      const detail = record ? await write.send<InterviewDetail>(interviewPath(record.id), 'PUT', { input: clean, version: record.version }) : await write.send<InterviewDetail>('/interviews', 'POST', clean);
      if (mounted.current) onSaved(detail, record ? (rescheduling ? 'Interview rescheduled.' : 'Interview updated.') : 'Interview scheduled.');
    } catch (error) {
      if (!mounted.current) return;
      const latest = record ? await changedInterview(error, record) : null;
      if (!mounted.current) return;
      if (latest && onConflict) { onConflict(latest); return; }
      if (error instanceof ApiError) setErrors(error.fieldErrors);
      setFailure(error);
      focusInvalid();
    } finally { if (mounted.current) setBusy(false); }
  }

  const textField = (name: 'candidateName' | 'candidateEmail' | 'position' | 'round', label: string, placeholder: string, hint?: string) => <Field name={name} label={label} hint={hint} errors={errors}>
    {(props) => <input {...props} className="r-control" type={name === 'candidateEmail' ? 'email' : 'text'} autoComplete="off" placeholder={placeholder} required value={input[name]} onChange={(e) => change(name, e.target.value)} />}
  </Field>;

  return <div className="r-editor-grid">
    <form ref={form} onSubmit={(event) => void submit(event)} noValidate aria-busy={busy || undefined} data-testid="interview-form" className="r-stack">
      {attempted && (failure || Object.keys(errors).length > 0) && <div tabIndex={-1} data-form-feedback><Issue error={failure}>{failure ? undefined : 'Check the highlighted fields and try again.'}</Issue>
        {Object.entries(errors).some(([field]) => !Object.hasOwn(input, field)) && <ul className="r-field-error mt-2">{Object.entries(errors).filter(([field]) => !Object.hasOwn(input, field)).map(([field, message]) => <li key={field}>{[message].flat().join(' ')}</li>)}</ul>}
      </div>}
      <fieldset className="r-stack r-editor-fields" disabled={busy}>
        <section className="r-card r-detail-panel" aria-labelledby="candidate-heading">
          <div className="r-detail-heading"><span className="r-icon-box"><UserRound size={18} aria-hidden="true" /></span><div><h2 id="candidate-heading">Candidate &amp; role</h2><p>Use fictional information only.</p></div></div>
          {hostedReview ? <div className="r-field">
            <label htmlFor="preview-example">Built-in fictional candidate</label>
            <select className="r-control" id="preview-example" data-testid="hosted-preview-example"
              aria-describedby="preview-example-hint" value={input.candidateEmail} onChange={(e) => useExample(e.target.value)}>
              {HOSTED_RECRUITMENT_EXAMPLES.map(({ candidateEmail, candidateName, position, round }) => (
                <option key={candidateEmail} value={candidateEmail}>{candidateName} · {position} · {round}</option>
              ))}
            </select>
            <p className="r-hint" id="preview-example-hint">Real names, email addresses and internal notes are not accepted here.</p>
          </div> : <div className="r-fields">
            {textField('candidateName', 'Candidate name', 'e.g. Anika Sharma')}
            {textField('candidateEmail', 'Candidate email', 'candidate@brightline.example', 'Only .example addresses are allowed.')}
            {textField('position', 'Position', 'e.g. Product Designer')}
            {textField('round', 'Interview round', 'e.g. Portfolio review')}
          </div>}
        </section>
        <section className="r-card r-detail-panel" aria-labelledby="timing-heading">
          <div className="r-detail-heading"><span className="r-icon-box"><CalendarDays size={18} aria-hidden="true" /></span><div><h2 id="timing-heading">Date, time &amp; panel</h2><p>Enter the start in the selected time zone. The interview calendar uses IST.</p></div></div>
          <div className="r-fields r-timing">
            <Field name="date" label="Interview date" errors={errors}>{(props) => <input {...props} className="r-control" type="date" required value={input.date} onChange={(e) => change('date', e.target.value)} />}</Field>
            <Field name="time" label="Start time" errors={errors}>{(props) => <input {...props} className="r-control" type="time" required value={input.time} onChange={(e) => change('time', e.target.value)} />}</Field>
            <Field name="durationMinutes" label="Duration (minutes)" errors={errors}>{(props) => <input {...props} className="r-control" type="number" min="5" max="480" step="1" required value={input.durationMinutes || ''} onChange={(e) => change('durationMinutes', Number(e.target.value))} />}</Field>
          </div>
          <div className="r-fields mt-4">
            <Field name="timeZone" label="Time zone" hint="Use an IANA name, for example Asia/Kolkata or Europe/London." errors={errors}>{(props) => <input {...props} className="r-control" list="recruitment-zones" autoComplete="off" maxLength={100} required value={input.timeZone} onChange={(e) => change('timeZone', e.target.value)} />}</Field>
            <datalist id="recruitment-zones">{[INTERVIEW_TIME_ZONE, 'Asia/Singapore', 'Asia/Dubai', 'Europe/London', 'America/New_York', 'America/Los_Angeles', 'UTC'].map((zone) => <option key={zone} value={zone} />)}</datalist>
          </div>
          <fieldset className="r-panel-select" aria-invalid={errors.interviewerIds ? true : undefined} aria-describedby={errors.interviewerIds ? 'hint-panel error-interviewerIds' : 'hint-panel'} data-testid="field-interviewerIds">
            <legend>Interview panel</legend><p className="r-hint" id="hint-panel">Select at least one fictional interviewer.</p>
            {staff.state === 'loading' && <Load>Loading interviewers…</Load>}
            {staff.state === 'error' && <Issue error={staff.error} retry={staff.reload} />}
            {staff.state === 'ready' && (staff.data.interviewers.length ? <div className="r-checks">
              {staff.data.interviewers.map((person) => <label key={person.id} className="r-check"><input type="checkbox" value={person.id} checked={input.interviewerIds.includes(person.id)} onChange={(e) => change('interviewerIds', e.target.checked ? [...input.interviewerIds, person.id] : input.interviewerIds.filter((id) => id !== person.id))} data-testid="interviewer-option" />{person.name}</label>)}
            </div> : <p className="r-muted">No demo interviewers are available.</p>)}
            {errors.interviewerIds && <p className="r-field-error" id="error-interviewerIds">{[errors.interviewerIds].flat().join(' ')}</p>}
          </fieldset>
        </section>
        <section className="r-card r-detail-panel" aria-labelledby="setup-heading">
          <div className="r-detail-heading"><span className="r-icon-box"><ClipboardList size={18} aria-hidden="true" /></span><div><h2 id="setup-heading">Format &amp; preparation</h2><p>{hostedReview ? 'Fictional location and simulated reminder' : 'Location, simulated reminder and internal notes'}</p></div></div>
          <div className="r-fields">
            {hostedReview ? <div className="r-fact-wide r-muted"><strong>{input.locationType === 'online' ? 'Online (sample link)' : 'Office (fictional)'}</strong><br />{input.location}</div> : <>
              <Field name="locationType" label="Interview format" errors={errors}>{(props) => <select {...props} className="r-control" value={input.locationType} onChange={(e) => change('locationType', e.target.value as InterviewInput['locationType'])}><option value="online">Online</option><option value="office">Office</option></select>}</Field>
              <Field name="location" label={input.locationType === 'online' ? 'Sandbox meeting link' : 'Office location'} hint={input.locationType === 'online' ? 'Enter an HTTPS .example URL. No meeting links are generated.' : 'Use a fictional office or room.'} errors={errors}>{(props) => <input {...props} className="r-control" type={input.locationType === 'online' ? 'url' : 'text'} autoComplete="off" required value={input.location} onChange={(e) => change('location', e.target.value)} placeholder={input.locationType === 'online' ? 'https://rooms.brightline.example/design' : 'e.g. Cedar Room, 2nd floor'} />}</Field>
            </>}
            <div className="r-fact-wide"><Field name="reminder" label="Simulated reminder" hint="A 60-minute reminder is skipped if the interview starts in less than an hour." errors={errors}>{(props) => <select {...props} className="r-control" value={input.reminder ? '60' : 'off'} onChange={(e) => change('reminder', e.target.value === '60')}><option value="60">{REMINDER_MINUTES} minutes before</option><option value="off">Off</option></select>}</Field>
              {tooClose && <p className="r-inline-warning" role="status" data-testid="reminder-too-close"><Bell size={16} aria-hidden="true" /> Too close for a 60-minute reminder. It will be skipped.</p>}
            </div>
            {!hostedReview && <div className="r-fact-wide"><Field name="notes" label="Internal notes (optional)" hint="Only HR and admins can see these notes. Do not enter personal or sensitive information." errors={errors}>{(props) => <textarea {...props} className="r-control" rows={3} value={input.notes} onChange={(e) => change('notes', e.target.value)} />}</Field></div>}
          </div>
        </section>
      </fieldset>
      <div className="r-actions r-form-actions">
        <a className={buttonClass('secondary', 'lg')} href={back} data-testid="discard-interview">Discard</a>
        <Button type="submit" size="lg" loading={busy} disabled={staff.state !== 'ready' || !staff.data.interviewers.length} data-testid="save-interview">{record ? (rescheduling ? 'Save reschedule' : 'Save changes') : 'Schedule interview'}</Button>
      </div>
    </form>
    <aside className="r-card r-form-guide" aria-labelledby="guide-heading">
      <span className="r-icon-box"><ShieldCheck size={21} aria-hidden="true" /></span><h2 id="guide-heading">Before you save</h2>
      <p>{hostedReview ? 'Interview changes are stored in the separate fictional preview database.' : 'Interview changes are stored in the local sandbox.'} Any notification activity is simulated.</p>
      <ul role="list"><li><Clock3 size={17} aria-hidden="true" /><span><strong>Interview time zone</strong>Defaults to Asia/Kolkata</span></li><li><Link2Off size={17} aria-hidden="true" /><span><strong>Calendar: Not connected</strong>No external calendars or meeting rooms.</span></li></ul>
    </aside>
  </div>;
}

export function InterviewForm({ id, onSaved }: { id?: string; onSaved: (detail: InterviewDetail, text: string) => void }) {
  const record = useResource<InterviewDetail>(id ? interviewPath(id) : null);
  const [refreshed, setRefreshed] = useState<InterviewDetail>();
  const detail = refreshed ?? (record.state === 'ready' ? record.data : undefined);
  const conflictNotice = useRef<HTMLDivElement>(null);
  const back = id ? `#interviews/${encodeURIComponent(id)}` : '#interviews';
  return <>
    <a className="r-back" href={back} data-testid="back-from-form"><ArrowLeft size={16} aria-hidden="true" /> {id ? 'Back to interview' : 'Back to interviews'}</a>
    <Title eyebrow="Interview scheduling" title={id ? 'Edit or reschedule' : 'Schedule interview'}>{id ? 'Update the details or choose a new time for this interview.' : 'Add a fictional candidate and confirm the details for their interview round.'}</Title>
    <Notice />
    {refreshed && <div ref={conflictNotice} tabIndex={-1}><Issue>This interview changed while you were editing. Your draft was not saved. Review the refreshed record before making new changes.</Issue></div>}
    {!id ? <Editor onSaved={onSaved} /> : record.state === 'loading' ? <Load>Loading interview…</Load> : record.state === 'error' ? <Issue error={record.error} retry={record.reload} /> : !detail?.management || detail.status !== 'scheduled' ? <Issue>This interview cannot be edited.</Issue> :
      <Editor key={detail.version} record={detail} onSaved={onSaved} onConflict={(latest) => { setRefreshed(latest); requestAnimationFrame(() => conflictNotice.current?.focus()); }} />}
  </>;
}
