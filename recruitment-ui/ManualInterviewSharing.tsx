import { useEffect, useId, useRef, useState } from 'react';
import { Copy, Download, FileText } from 'lucide-react';
import { Button } from '../src/components/ui/Button';
import type { InterviewSummary } from '../src/lib/recruitmentTypes';
import { canShareInterview, interviewCalendarFile, invitationText } from './manualSharing';

function InvitationPreview({ text, close }: { text: string; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  const [result, setResult] = useState('');

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    heading.current?.focus();
    return () => { if (element?.open) element.close(); };
  }, []);

  async function copyText() {
    try {
      await navigator.clipboard.writeText(text);
      setResult('Invitation copied. No email was sent.');
    } catch {
      field.current?.focus();
      field.current?.select();
      setResult('Automatic copy is unavailable. The text is selected; press Cmd+C or Ctrl+C to copy.');
    }
  }

  return <dialog ref={dialog} className="r-dialog r-invite-dialog" aria-labelledby={`${id}-title`}
    aria-describedby={`${id}-description`} onCancel={(event) => { event.preventDefault(); close(); }}>
    <h2 ref={heading} tabIndex={-1} id={`${id}-title`}>Copy invitation</h2>
    <p id={`${id}-description`}>Review the fictional invitation. It has no recipient address or HR notes, and copying it does not send an email.</p>
    <div className="r-field">
      <label htmlFor={`${id}-text`}>Invitation text</label>
      <textarea ref={field} id={`${id}-text`} className="r-control r-invite-text" data-testid="manual-invitation-text" value={text} readOnly rows={12} />
    </div>
    <div role="status" className="r-hint mt-2" data-testid="manual-copy-status">{result}</div>
    <div className="r-actions justify-end mt-4">
      <Button variant="secondary" onClick={close}>Close</Button>
      <Button onClick={() => void copyText()} icon={<Copy size={16} aria-hidden="true" />} data-testid="manual-copy-text">Copy text</Button>
    </div>
  </dialog>;
}

export function ManualInterviewSharing({ interview }: { interview: InterviewSummary }) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [status, setStatus] = useState('');

  function showInvitation() {
    if (!canShareInterview(interview, Date.now())) {
      setStatus('The interview has started. Sharing is only available for upcoming interviews.');
      return;
    }
    setStatus('');
    setPreview(invitationText(interview));
  }

  function downloadCalendar() {
    const now = new Date();
    if (!canShareInterview(interview, now.getTime())) {
      setStatus('The interview has started. Sharing is only available for upcoming interviews.');
      return;
    }
    try {
      const file = interviewCalendarFile(interview, now);
      const link = document.createElement('a');
      const url = URL.createObjectURL(new Blob([file.contents], { type: 'text/calendar;charset=utf-8' }));
      try {
        link.href = url;
        link.download = file.filename;
        document.body.append(link);
        link.click();
        setStatus('Calendar download requested. Import the file into a test calendar if needed.');
      } finally {
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
      }
    } catch {
      setStatus('Unable to prepare the calendar file in this browser.');
    }
  }

  return <section className="r-card r-detail-panel" aria-labelledby={`${id}-heading`} data-testid="manual-interview-sharing">
    <div className="r-detail-heading"><span className="r-icon-box"><FileText size={18} aria-hidden="true" /></span>
      <div><h2 id={`${id}-heading`}>Manual sharing</h2><p>Nothing is sent or synced</p></div></div>
    <div className="grid gap-2">
      <Button ref={trigger} variant="secondary" size="lg" className="justify-start" onClick={showInvitation}
        icon={<Copy size={17} aria-hidden="true" />} data-testid="manual-copy-invitation">Copy invitation</Button>
      <Button variant="secondary" size="lg" className="justify-start" onClick={downloadCalendar}
        icon={<Download size={17} aria-hidden="true" />} data-testid="manual-calendar-download">Download calendar file (.ics)</Button>
    </div>
    <p className="r-hint mt-3">Import the file into a test calendar yourself. Updates and cancellations won’t sync.</p>
    <div role="status" className="r-hint" data-testid="manual-sharing-status">{status}</div>
    {preview !== null && <InvitationPreview text={preview} close={() => {
      setPreview(null);
      requestAnimationFrame(() => trigger.current?.focus());
    }} />}
  </section>;
}
