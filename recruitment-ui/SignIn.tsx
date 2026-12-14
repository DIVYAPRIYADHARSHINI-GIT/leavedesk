import { useRef, useState, type FormEvent } from 'react';
import { ArrowRight, CalendarDays, Inbox, LockKeyhole, ShieldCheck } from 'lucide-react';
import { Button } from '../src/components/ui/Button';
import { HOSTED_REVIEWER_DISPLAY_NAME } from '../src/lib/hostedRecruitmentExamples';
import type { DemoAccount, RecruitmentSession } from '../src/lib/recruitmentTypes';
import { api, useResource } from './api';
import { hostedReview } from './mode';
import { isSampleEmail, roleLabel } from './model';
import { Issue, Load } from './ui';

type Challenge = { challengeId: string; demoCode: string };

export function SignIn({ onSignedIn }: { onSignedIn: (account: RecruitmentSession) => void }) {
  const accounts = useResource<{ accounts: DemoAccount[] }>('/accounts');
  const [accountId, setAccountId] = useState('');
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [displayName, setDisplayName] = useState('');
  const submittedName = hostedReview ? HOSTED_REVIEWER_DISPLAY_NAME : displayName.trim();
  const [code, setCode] = useState('');
  const [acknowledged, setAcknowledged] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const account = accounts.state === 'ready' ? accounts.data.accounts.find(({ id }) => id === accountId) : undefined;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || !account || !isSampleEmail(account.email)) return;
    submitting.current = true;
    setBusy(true);
    setError(null);
    try {
      if (!challenge) {
        const next = await api<Challenge>('/auth/code', { method: 'POST', body: { accountId } });
        setChallenge(next);
        requestAnimationFrame(() => document.getElementById('demo-inbox-title')?.focus());
      } else if (acknowledged && submittedName && code.trim()) {
        const result = await api<{ account: RecruitmentSession }>('/auth/verify', { method: 'POST', body: { challengeId: challenge.challengeId, code: code.trim(), displayName: submittedName, acknowledged: true } });
        onSignedIn(result.account);
      }
    } catch (failure) { setError(failure); }
    finally { setBusy(false); submitting.current = false; }
  }

  return <div className="r-card r-signin" data-testid="recruitment-signin">
    <div className="r-signin-hero">
      <span className="r-hero-grid" aria-hidden="true" />
      <div className="r-signin-copy"><span className="r-hero-tag"><ShieldCheck size={16} aria-hidden="true" /> {hostedReview ? 'PROTECTED PREVIEW' : 'LOCAL SANDBOX'}</span><h2>Recruitment,<br />without the risk.</h2><p>Explore the interview workflow in a separate workspace built for fictional data.</p></div>
      <div className="r-hero-art" aria-hidden="true"><div className="r-hero-window"><div className="r-hero-top"><i /><i /><i /><CalendarDays size={19} /></div><div className="r-hero-days">{Array.from({ length: 21 }, (_, index) => <span key={index} className={index === 9 || index === 13 ? 'r-hero-highlight' : ''} />)}</div></div><div className="r-hero-lock"><LockKeyhole size={24} /></div></div>
    </div>
    <div className="r-signin-body">
      <div><p className="r-eyebrow">Recruitment workspace</p><h1 tabIndex={-1} data-page-title>Sign in to the sandbox</h1><p className="r-description">Choose a fictional account to try a role.</p></div>
      <aside className="r-signin-notice" aria-label="Before you sign in" data-testid="signin-privacy"><ShieldCheck size={19} aria-hidden="true" /><div><strong>Before you sign in</strong><p>{hostedReview ? 'Fictional data only. The code is shown on this page. Real email, admin alerts and external calendar sync are off.' : 'Fictional data only. No real email is sent. The first successful code verification for a new demo account queues one simulated sign-in alert. Approximate location is unavailable. The name you provide is not verified.'}</p></div></aside>
      {accounts.state === 'loading' && <Load>Loading demo accounts…</Load>}
      {accounts.state === 'error' && <Issue error={accounts.error} retry={accounts.reload} />}
      {accounts.state === 'ready' && <form className="r-stack" aria-busy={busy || undefined} onSubmit={(event) => void submit(event)}>
        <div className="r-field"><label htmlFor="demo-account">Demo account</label><select className="r-control" id="demo-account" required value={accountId} disabled={busy || !!challenge} onChange={(e) => { setAccountId(e.target.value); setError(null); }} data-testid="demo-account">
          <option value="">Select a demo account</option>{accounts.data.accounts.filter((item) => isSampleEmail(item.email)).map((item) => <option key={item.id} value={item.id}>{item.name} · {roleLabel[item.role]}</option>)}
        </select>{account && <p className="r-hint">{account.email}</p>}</div>
        {challenge && <>
          <div className="r-inbox" data-testid="fake-inbox"><Inbox size={19} aria-hidden="true" /><div><h2 tabIndex={-1} id="demo-inbox-title">Fake test inbox</h2><p>The code is visible here only. No email was sent.</p><code data-testid="demo-code">{challenge.demoCode}</code></div></div>
          <div className="r-field"><label htmlFor="demo-code-input">Verification code</label><input id="demo-code-input" data-testid="demo-code-input" className="r-control" value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoComplete="off" required disabled={busy} /></div>
          {!hostedReview && <div className="r-field"><label htmlFor="demo-name">Your demo display name (not verified)</label><input id="demo-name" data-testid="demo-display-name" className="r-control" value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="Enter a fictional name" autoComplete="off" required disabled={busy} /></div>}
          <label className="r-check r-ack"><input type="checkbox" required checked={acknowledged} onChange={(e) => setAcknowledged(e.target.checked)} disabled={busy} data-testid="demo-acknowledge" /> {hostedReview ? 'I understand this preview is for built-in fictional examples only.' : 'I understand this is a fictional sandbox and a new verified sign-in queues one simulated alert.'}</label>
        </>}
        {error ? <Issue error={error} /> : null}
        <div className="r-actions">
          {challenge && <Button variant="secondary" size="lg" disabled={busy} data-testid="demo-change-account" onClick={() => { setChallenge(null); setCode(''); setDisplayName(''); setAcknowledged(false); setError(null); requestAnimationFrame(() => document.getElementById('demo-account')?.focus()); }}>Start over</Button>}
          <Button type="submit" size="lg" loading={busy} disabled={!accountId || (!!challenge && (!code.trim() || !submittedName || !acknowledged))} trailingIcon={<ArrowRight size={17} aria-hidden="true" />} data-testid={challenge ? 'verify-code' : 'request-code'}>{challenge ? 'Verify and sign in' : 'Get demo code'}</Button>
        </div>
      </form>}
    </div>
  </div>;
}
