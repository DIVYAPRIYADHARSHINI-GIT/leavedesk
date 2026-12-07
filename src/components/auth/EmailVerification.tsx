// The shared demo's work-email step on the sign-in page: type a work address, get a 6-digit code by
// email, type it in. Only then are the demo roles offered (the server enforces the same rule).
// The browser-only demo doesn't show this.

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, KeyRound, Mail, MailCheck, Send } from 'lucide-react';
import { checkWorkEmail, maskEmail } from '../../lib/workEmail';
import { api, isApiError, type ApiError } from '../../services';
import { useAuth } from '../../context/AuthContext';
import { Button } from '../ui/Button';
import { Field, Input } from '../ui/Field';

const CODE_LENGTH = 6;

/** A wait with an end time (ms). `now` is set when the wait starts and then by a 1-second tick. */
interface Wait {
  until: number;
  now: number;
}

const startWait = (seconds: number): Wait => {
  const now = Date.now();
  return { until: now + seconds * 1000, now };
};

/** Seconds left of `wait`, at least 0, ticking every second while it runs. */
function useCountdown(wait: Wait | null, setWait: (update: (current: Wait | null) => Wait | null) => void): number {
  const until = wait?.until ?? null;
  useEffect(() => {
    if (until === null) return;
    const timer = window.setInterval(() => {
      setWait((current) => (current && current.until === until ? { until, now: Date.now() } : current));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [until, setWait]);
  return wait ? Math.max(0, Math.ceil((wait.until - wait.now) / 1000)) : 0;
}

function waitText(seconds: number): string {
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.ceil(seconds / 60);
  return minutes === 1 ? '1 minute' : `${minutes} minutes`;
}

/** An error for a form: a message for a field if the server named one, else a general message. */
function describe(error: unknown, field: 'email' | 'code'): { field?: string; general?: string; retryAfter?: number } {
  if (!isApiError(error)) return { general: 'Something went wrong. Please try again.' };
  const apiError = error as ApiError;
  if (apiError.fieldErrors[field]) return { field: apiError.fieldErrors[field] };
  if (apiError.code === 'rate_limited') return { general: apiError.message, retryAfter: apiError.retryAfterSeconds ?? undefined };
  if (apiError.code === 'network') return { general: 'Can’t reach the server. Check your connection and try again.' };
  return { general: apiError.message };
}

export function EmailVerification() {
  const { emailVerified, emailLapsed } = useAuth();
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState('');
  const [sentTo, setSentTo] = useState('');
  const [code, setCode] = useState('');
  const [emailError, setEmailError] = useState<string | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [general, setGeneral] = useState<string | null>(null);
  const [busy, setBusy] = useState<'send' | 'verify' | 'resend' | null>(null);
  const [resendWait, setResendWait] = useState<Wait | null>(null);
  const [blockedWait, setBlockedWait] = useState<Wait | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const headingId = useId();
  const resendIn = useCountdown(resendWait, setResendWait);
  const blockedFor = useCountdown(blockedWait, setBlockedWait);

  // Move focus to the field of the new step, so keyboard and screen-reader users land in the right place.
  useEffect(() => {
    if (step === 'code') codeRef.current?.focus();
  }, [step]);

  const check = api.emailVerification;
  if (!check) return null;

  const send = async (resend: boolean) => {
    const target = resend ? sentTo : email;
    const local = checkWorkEmail(target);
    if (!local.ok) {
      setEmailError(local.message);
      emailRef.current?.focus();
      return;
    }
    setBusy(resend ? 'resend' : 'send');
    setGeneral(null);
    setEmailError(null);
    setNotice(null);
    try {
      const sent = await check.sendCode(local.email);
      setSentTo(local.email);
      setCode('');
      setCodeError(null);
      setResendWait(startWait(sent.resendInSeconds));
      setBlockedWait(null);
      setStep('code');
      if (resend) {
        setNotice(`A new code is on its way to ${maskEmail(local.email)}. Earlier codes no longer work.`);
        codeRef.current?.focus();
      }
    } catch (error) {
      const problem = describe(error, 'email');
      if (problem.field && !resend) {
        setEmailError(problem.field);
        emailRef.current?.focus();
      } else {
        setGeneral(problem.field ?? problem.general ?? null);
      }
      if (problem.retryAfter) setBlockedWait(startWait(problem.retryAfter));
    } finally {
      setBusy(null);
    }
  };

  const onSubmitEmail = (event: FormEvent) => {
    event.preventDefault();
    void send(false);
  };

  const onSubmitCode = async (event: FormEvent) => {
    event.preventDefault();
    const digits = code.replace(/\D/g, '');
    if (digits.length !== CODE_LENGTH) {
      setCodeError(`Enter the ${CODE_LENGTH}-digit code from the email.`);
      codeRef.current?.focus();
      return;
    }
    setBusy('verify');
    setGeneral(null);
    setCodeError(null);
    try {
      const status = await check.verify(sentTo, digits);
      emailVerified(status);
    } catch (error) {
      const problem = describe(error, 'code');
      if (problem.field) {
        setCodeError(problem.field);
        codeRef.current?.focus();
      } else {
        setGeneral(problem.general ?? null);
      }
      if (problem.retryAfter) setBlockedWait(startWait(problem.retryAfter));
    } finally {
      setBusy(null);
    }
  };

  const changeEmail = () => {
    setStep('email');
    setCode('');
    setCodeError(null);
    setGeneral(null);
    setNotice(null);
    setResendWait(null);
    window.setTimeout(() => emailRef.current?.focus(), 0);
  };

  const blocked = blockedFor > 0;

  return (
    <section
      className="mt-8 rounded-2xl border border-line bg-surface p-5 shadow-card sm:p-6"
      aria-labelledby={headingId}
      data-testid="email-verification"
      data-step={step}
    >
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-700 ring-1 ring-brand-600/15 dark:bg-brand-400/10 dark:text-brand-200 dark:ring-brand-300/20">
          {step === 'email' ? <Mail className="size-5" aria-hidden="true" /> : <MailCheck className="size-5" aria-hidden="true" />}
        </span>
        <div className="min-w-0">
          <h2 id={headingId} className="text-lg font-semibold tracking-tight text-ink">
            {step === 'email' ? 'Step 1 of 2: confirm your work email' : 'Step 2 of 2: enter the code'}
          </h2>
          <p className="mt-1 text-sm text-ink-muted">
            {step === 'email' ? (
              'We’ll email you a 6-digit code. Personal addresses such as Gmail can’t be used.'
            ) : (
              <>
                We sent a code to <strong className="font-semibold text-ink" data-testid="code-sent-to">{maskEmail(sentTo)}</strong>. It works for 10
                minutes. If it isn’t in your inbox, check the spam or junk folder.
              </>
            )}
          </p>
        </div>
      </div>

      {emailLapsed && step === 'email' && (
        <p className="mt-4 rounded-lg bg-surface-2 px-3 py-2.5 text-[13px] text-ink-muted ring-1 ring-line" data-testid="email-lapsed">
          Your email confirmation ran out. Confirm your work email again to keep using the demo.
        </p>
      )}

      {general && (
        <p
          className="mt-4 rounded-lg bg-red-50 px-3 py-2.5 text-[13px] font-medium text-red-800 ring-1 ring-red-600/25 dark:bg-red-400/10 dark:text-red-200 dark:ring-red-300/30"
          role="alert"
          data-testid="email-verification-error"
        >
          {general}
          {blocked && <> You can try again in {waitText(blockedFor)}.</>}
        </p>
      )}

      {step === 'email' ? (
        <form className="mt-5 space-y-4" onSubmit={onSubmitEmail} noValidate>
          <Field label="Work email" error={emailError} hint="Used only to send this code. We store a fingerprint of it, not the address.">
            <Input
              ref={emailRef}
              type="email"
              inputMode="email"
              autoComplete="email"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={254}
              placeholder="name@company.com"
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
                if (emailError) setEmailError(null);
              }}
              data-testid="work-email"
            />
          </Field>
          <Button
            type="submit"
            className="w-full"
            size="lg"
            loading={busy === 'send'}
            disabled={blocked}
            icon={<Send className="size-4" aria-hidden="true" />}
            data-testid="send-code"
          >
            Send code
          </Button>
        </form>
      ) : (
        <form className="mt-5 space-y-4" onSubmit={onSubmitCode} noValidate>
          <Field label="6-digit code" error={codeError}>
            <Input
              ref={codeRef}
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]*"
              maxLength={CODE_LENGTH + 2}
              placeholder="123456"
              className="tabular text-lg tracking-[0.3em]"
              value={code}
              onChange={(event) => {
                setCode(event.target.value.replace(/[^\d\s]/g, '').slice(0, CODE_LENGTH + 2));
                if (codeError) setCodeError(null);
              }}
              data-testid="email-code"
            />
          </Field>
          {notice && (
            <p className="text-[13px] text-ink-muted" role="status" data-testid="code-resent">
              {notice}
            </p>
          )}
          <Button
            type="submit"
            className="w-full"
            size="lg"
            loading={busy === 'verify'}
            disabled={blocked}
            icon={<KeyRound className="size-4" aria-hidden="true" />}
            data-testid="verify-code"
          >
            Verify and continue
          </Button>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button variant="ghost" size="sm" onClick={changeEmail} icon={<ArrowLeft className="size-4" aria-hidden="true" />} data-testid="change-email">
              Use a different email
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void send(true)}
              loading={busy === 'resend'}
              disabled={resendIn > 0 || blocked}
              data-testid="resend-code"
            >
              {resendIn > 0 ? `Send a new code in ${resendIn} s` : 'Send a new code'}
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}
