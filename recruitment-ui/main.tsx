import { StrictMode, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowLeft, ArrowUpRight, CalendarDays, ChevronRight, Clock3, FlaskConical, ListChecks, LogOut, Moon, Sun } from 'lucide-react';
import { Logo } from '../src/components/brand/Logo';
import { Button } from '../src/components/ui/Button';
import { canManageInterviews, type InterviewDetail, type RecruitmentSession } from '../src/lib/recruitmentTypes';
import { api, useResource } from './api';
import { Calendar } from './Calendar';
import { Detail, Unavailable } from './Detail';
import { InterviewForm } from './InterviewForm';
import { Interviews } from './Interviews';
import { hostedReview } from './mode';
import { roleLabel } from './model';
import { SignIn } from './SignIn';
import { Avatar, Empty, Issue, Load, Title } from './ui';
import './style.css';

type Route = { screen: 'interviews' | 'calendar' | 'new' | 'missing' } | { screen: 'detail' | 'edit'; id: string };
const screenLabel = { interviews: 'Interviews', calendar: 'Interview Calendar', new: 'Schedule interview', detail: 'Interview details', edit: 'Edit interview', missing: 'Page not found' };

function readRoute(hash: string): Route {
  const path = hash.replace(/^#\/?/, '').replace(/\/$/, '');
  if (!path || path === 'interviews') return { screen: 'interviews' };
  if (path === 'calendar') return { screen: 'calendar' };
  if (path === 'interviews/new') return { screen: 'new' };
  const match = /^interviews\/([^/]+)(\/edit)?$/.exec(path);
  if (match) {
    try { return { screen: match[2] ? 'edit' : 'detail', id: decodeURIComponent(match[1]) }; }
    catch { return { screen: 'missing' }; }
  }
  return { screen: 'missing' };
}

function App() {
  const [hash, setHash] = useState(window.location.hash);
  const [override, setOverride] = useState<RecruitmentSession | null>();
  const [signOutError, setSignOutError] = useState<unknown>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [feedback, setFeedback] = useState<{ href: string; text: string } | null>(null);
  const [dark, setDark] = useState(document.documentElement.classList.contains('dark'));
  const main = useRef<HTMLElement>(null);
  const session = useResource<{ account: RecruitmentSession | null }>(override === undefined ? '/session' : null);
  const account = override !== undefined ? override : session.state === 'ready' ? session.data.account : null;
  const loading = override === undefined && session.state === 'loading';
  const sessionError = override === undefined && session.state === 'error' ? session.error : null;
  const role = account?.role;
  const manager = role ? canManageInterviews(role) : false;
  const allowed = manager || role === 'interviewer';
  const route = readRoute(hash);
  const current = account ? allowed ? (role === 'interviewer' && route.screen === 'interviews' ? 'My interviews' : screenLabel[route.screen]) : 'Access unavailable' : 'Sign in';

  useEffect(() => {
    const sync = () => { setHash(window.location.hash); setFeedback((previous) => previous?.href === window.location.hash ? previous : null); };
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);
  useEffect(() => {
    document.title = `${current} · Recruitment · LeaveDesk`;
    if (!loading) {
      window.scrollTo(0, 0);
      main.current?.querySelector<HTMLElement>('[data-page-title]')?.focus({ preventScroll: true });
    }
  }, [current, hash, loading, account?.id]);

  function toggleTheme() {
    const next = !dark;
    document.documentElement.classList.toggle('dark', next);
    setDark(next);
    try { localStorage.setItem('leavedesk-recruitment-theme', next ? 'dark' : 'light'); } catch { /* theme remains active for this visit */ }
  }

  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    setSignOutError(null);
    try {
      await api<void>('/session', { method: 'DELETE' });
      setOverride(null);
      setFeedback(null);
      window.location.hash = 'interviews';
    } catch (error) { setSignOutError(error); }
    finally { setSigningOut(false); }
  }

  function onSaved(interview: InterviewDetail, text: string) {
    const href = `#interviews/${encodeURIComponent(interview.id)}`;
    setFeedback({ href, text });
    window.location.hash = href;
  }

  function view() {
    if (loading) return <Load>Checking for a demo session…</Load>;
    if (sessionError) return <><Title eyebrow="Recruitment workspace" title="Could not open recruitment" /><Issue error={sessionError} retry={session.reload} /></>;
    if (!account) return <SignIn onSignedIn={setOverride} />;
    if (!allowed) return <><Title eyebrow="Recruitment workspace" title="Recruitment access unavailable" /><div className="r-card"><Empty title="This demo account has no recruitment access">Sign out and choose an HR, admin or interviewer demo account.</Empty></div></>;
    switch (route.screen) {
      case 'calendar': return manager ? <Calendar /> : <Unavailable />;
      case 'new': return manager ? <InterviewForm key="new" onSaved={onSaved} /> : <Unavailable />;
      case 'edit': return manager ? <InterviewForm key={route.id} id={route.id} onSaved={onSaved} /> : <Unavailable />;
      case 'detail': return <Detail key={route.id} id={route.id} manager={manager} />;
      case 'interviews': return <Interviews key={account.id} manager={manager} />;
      case 'missing': return <><Title eyebrow="Recruitment workspace" title="Page not found" /><div className="r-card"><Empty title="This recruitment page doesn’t exist" action={<a className="r-back" href="#interviews">Back to interviews</a>} /></div></>;
    }
  }

  return <div className="r-shell">
    <a className="r-skip" href="#recruitment-main" onClick={(event) => { event.preventDefault(); main.current?.focus(); }}>Skip to content</a>
    <aside className="r-sidebar" aria-label="Recruitment workspace">
      <div className="r-brand-block"><Logo /><span>People operations</span></div>
      <div className="r-sidebar-body">
        {allowed && <nav aria-label={manager ? 'HR / Recruitment' : 'Recruitment'} className="r-sidebar-nav">
          <p className="r-eyebrow">{manager ? 'HR / Recruitment' : 'Recruitment'}</p>
          <a href="#interviews" data-testid="nav-interviews" aria-current={['interviews', 'detail', 'edit', 'new'].includes(route.screen) ? 'page' : undefined}><ListChecks size={19} aria-hidden="true" /> {manager ? 'Interviews' : 'My interviews'}</a>
          {manager && <a href="#calendar" data-testid="nav-calendar" aria-current={route.screen === 'calendar' ? 'page' : undefined}><CalendarDays size={19} aria-hidden="true" /> Interview Calendar</a>}
        </nav>}
        {!hostedReview && <a className="r-leave-link" href="/" data-testid="leave-app-link"><ArrowLeft size={17} aria-hidden="true" /> Back to Leave app <ArrowUpRight size={14} aria-hidden="true" /></a>}
      </div>
      <div className="r-sidebar-bottom">
        <div className="r-sidebar-note"><span className="r-icon-box"><FlaskConical size={17} aria-hidden="true" /></span><div><strong>{hostedReview ? 'Reviewer preview' : 'Local sandbox'}</strong><p>No real integrations</p></div></div>
        {account && <div className="r-account"><Avatar name={account.displayName} /><div><strong title="Provided demo name, not verified">{account.displayName}</strong><p>{roleLabel[account.role]} · Demo account</p></div><Button variant="ghost" size="icon" loading={signingOut} aria-label="Sign out" title="Sign out" onClick={() => void signOut()} data-testid="sign-out"><LogOut size={17} aria-hidden="true" /></Button></div>}
      </div>
    </aside>
    <div className="r-workspace">
      <header className="r-header">
        <div className="r-breadcrumb"><span>{manager ? 'HR' : 'LeaveDesk'}</span><ChevronRight size={14} aria-hidden="true" /><span>Recruitment</span><ChevronRight size={14} aria-hidden="true" className="r-current-crumb" /><strong className="r-current-crumb">{current}</strong></div>
        <div className="r-actions"><span className="r-header-time"><Clock3 size={15} aria-hidden="true" /> IST</span><Button variant="secondary" size="icon" aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'} title={dark ? 'Switch to light theme' : 'Switch to dark theme'} onClick={toggleTheme} data-testid="theme-toggle">{dark ? <Sun size={17} aria-hidden="true" /> : <Moon size={17} aria-hidden="true" />}</Button></div>
      </header>
      <main id="recruitment-main" tabIndex={-1} className="r-main" ref={main}>
        {signOutError ? <Issue error={signOutError} retry={() => void signOut()} /> : null}
        {feedback?.href === hash && <p className="r-feedback" role="status">{feedback.text} No real notifications were sent.</p>}
        {view()}
      </main>
      <footer className="r-footer"><span><strong>LeaveDesk</strong> / Recruitment sandbox</span><span><span className="r-dot" aria-hidden="true" /> Fictional data only <span className="r-footer-divider" aria-hidden="true">·</span> {hostedReview ? 'Protected preview' : 'Local workspace'}</span></footer>
    </div>
  </div>;
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
