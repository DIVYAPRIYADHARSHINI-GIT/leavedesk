import { useEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { AlertCircle, CalendarDays, ChevronRight, ShieldCheck } from 'lucide-react';
import { Button } from '../src/components/ui/Button';
import { ApiError, errorMessage } from './api';
import { hostedReview } from './mode';
import { avatarTone, initials, statusLabel } from './model';
import type { InterviewStatus } from '../src/lib/recruitmentTypes';

export function useNow() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const timer = window.setInterval(tick, 15_000);
    window.addEventListener('focus', tick);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', tick); };
  }, []);
  return now;
}

export function Title({ eyebrow, title, children, actions, titleRef }: { eyebrow: string; title: string; children?: ReactNode; actions?: ReactNode; titleRef?: Ref<HTMLHeadingElement> }) {
  return <div className="r-title"><div><p className="r-eyebrow">{eyebrow}</p><h1 ref={titleRef} tabIndex={-1} data-page-title>{title}</h1>{children && <p className="r-description">{children}</p>}</div>{actions && <div className="r-actions">{actions}</div>}</div>;
}

export function Notice() {
  return <aside className="r-notice" data-testid="sandbox-notice" aria-label="Sandbox and privacy">
    <span className="r-icon-box" aria-hidden="true"><ShieldCheck size={19} /></span>
    <div><strong>Recruitment sandbox</strong><p>Fictional data only. No real email, calendar activity or meeting links. {hostedReview ? 'Choose built-in candidates and locations.' : <>Use <b>.example</b> addresses and links.</>}</p></div>
    <span className="r-pill r-brand">{hostedReview ? 'Reviewer preview' : 'Local only'}</span>
  </aside>;
}

export function Load({ children = 'Loading recruitment…' }: { children?: ReactNode }) {
  return <div className="r-empty" role="status"><span className="r-spinner" aria-hidden="true" /><p>{children}</p></div>;
}

export function Issue({ error, retry, children }: { error?: unknown; retry?: () => void; children?: ReactNode }) {
  return <div className="r-issue"><div role="alert"><AlertCircle size={18} aria-hidden="true" /><div>{children ?? errorMessage(error)}</div></div>{retry && <Button variant="secondary" onClick={retry} data-testid="retry">Try again</Button>}</div>;
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="r-empty"><span className="r-icon-box size-12" aria-hidden="true"><CalendarDays size={23} /></span><h2>{title}</h2>{children && <p>{children}</p>}{action}</div>;
}

export function Avatar({ name }: { name: string }) {
  return <span className={`r-avatar r-avatar-${avatarTone(name)}`} aria-hidden="true">{initials(name)}</span>;
}

export function Status({ value }: { value: InterviewStatus }) {
  return <span className={`r-pill r-${value}`}><span className="r-dot" aria-hidden="true" />{statusLabel[value]}</span>;
}

export function DetailLink({ id, name, context, testId = 'interview-open' }: { id: string; name: string; context?: string; testId?: string }) {
  return <a className="r-detail-link" href={`#interviews/${encodeURIComponent(id)}`} aria-label={`View interview for ${name}${context ? `, ${context}` : ''}`} data-testid={testId}><ChevronRight size={19} aria-hidden="true" /></a>;
}

export function Confirm({ title, children, action, busy, error, onClose, onConfirm, danger }: { title: string; children: ReactNode; action: string; busy: boolean; error: unknown; onClose: () => void; onConfirm: () => void; danger?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const initial = useRef<HTMLButtonElement>(null);
  const fields = error instanceof ApiError ? [...new Set(Object.values(error.fieldErrors).flat())].filter((message) => message !== error.message) : [];
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    initial.current?.focus();
    return () => { if (element?.open) element.close(); };
  }, []);
  return <dialog ref={dialog} className="r-dialog" aria-labelledby="confirm-title" aria-describedby="confirm-description" onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}>
    <h2 id="confirm-title">{title}</h2><p id="confirm-description">{children}</p>
    {error ? <Issue>{errorMessage(error)}{fields.length > 0 && <ul>{fields.map((message) => <li key={message}>{message}</li>)}</ul>}</Issue> : null}
    <div className="r-actions justify-end"><Button ref={initial} variant="secondary" onClick={onClose} disabled={busy} data-testid="interview-confirm-back">Go back</Button><Button variant={danger ? 'danger' : 'primary'} loading={busy} onClick={onConfirm} data-testid="interview-confirm">{action}</Button></div>
  </dialog>;
}
