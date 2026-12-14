// Exercises genuine PostgreSQL transactions and the localhost HTTP boundary. All data is fictional.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createReporter } from './lib/harness.mjs';
import { startLocalRecruitment } from './lib/recruitment-local.mjs';
import { checkRecruitmentBrowser } from './lib/recruitment-browser.mjs';

const ADMIN = 'alerts@operator.example';
const START = '2026-12-14T03:30:00.000Z';
const r = createReporter();
const date = '2026-12-14';
const draft = {
  candidateName: 'Alex Quinn', candidateEmail: 'alex.q@candidates.example', position: 'Research Engineer', round: 'Panel interview',
  interviewerIds: ['panel-ishan', 'panel-tara'], date, time: '13:00', durationMinutes: 45, timeZone: 'Asia/Kolkata',
  locationType: 'online', location: 'https://meeting.brightline.example/panel', notes: 'Fictional private note.', reminder: true,
};

async function call(app, path, { method = 'GET', body, cookie, key, origin = app.base, headers = {} } = {}) {
  const response = await fetch(`${app.base}/local-api/recruitment${path}`, {
    method,
    headers: {
      Origin: origin, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(cookie ? { Cookie: cookie } : {}), ...(key ? { 'Idempotency-Key': key } : {}), ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = response.status === 204 ? null : await response.json();
  const setCookie = response.headers.get('set-cookie');
  return { status: response.status, data, cookie: setCookie?.split(';')[0], cookieFlags: setCookie?.split(';').slice(1).join(';') };
}

export async function demoSignIn(app, accountId) {
  const code = await call(app, '/auth/code', { method: 'POST', body: { accountId } });
  assert.equal(code.status, 200, 'The fake inbox answered');
  const verified = await call(app, '/auth/verify', { method: 'POST', body: {
    challengeId: code.data.challengeId, code: code.data.demoCode, displayName: 'Test visitor', acknowledged: true,
  } });
  assert.equal(verified.status, 200, 'Verification completed');
  return verified.cookie;
}

async function checkApi() {
  let clock = START;
  let calendarFailure = false;
  const app = await startLocalRecruitment({
    port: 0, test: true, seed: false, web: false, tickMs: 0, now: () => new Date(clock), adminEmail: ADMIN,
    fakeOptions: { fail: (job) => {
      if (job.kind === 'invite' && job.recipient === 'unavailable@candidates.example') return 'permanent';
      if (calendarFailure && job.kind === 'calendar_upsert') return 'temporary';
      return undefined;
    } },
  });
  const req = (path, options) => call(app, path, options);
  const rows = async (sql, params = []) => (await app.pool.query(sql, params)).rows;
  const jobs = (id) => rows('SELECT * FROM recruitment_local.jobs WHERE interview_id = $1 ORDER BY due_at, id', [id]);
  const loginJobs = () => rows("SELECT recipient, payload, status FROM recruitment_local.jobs WHERE kind = 'first_login'");
  const verify = (challenge, updates = {}) => req('/auth/verify', { method: 'POST', body: {
    challengeId: challenge.challengeId, code: challenge.demoCode, displayName: 'Fictional Tester', acknowledged: true, ...updates,
  } });
  const issue = async (accountId) => (await req('/auth/code', { method: 'POST', body: { accountId } })).data;
  const mutate = (path, cookie, body, method = 'POST', key = randomUUID()) => req(path, { method, cookie, body, key });
  const expectStatus = (answer, code, label) => {
    r.check(label, answer.status === code, `${answer.status} instead of ${code} (${answer.data?.code ?? 'no error code'})`);
    assert.equal(answer.status, code, label);
    return answer.data;
  };
  try {
    r.section('Local sign-in and backend authorization');
    expectStatus(await req('/interviews', { headers: { 'X-LeaveDesk-Role': 'hr', 'X-LeaveDesk-User': 'emp-016' } }), 401, 'public demo role headers do not authorize recruitment');
    expectStatus(await req('/auth/code', { method: 'POST', body: { accountId: 'hr-mira' }, origin: 'https://outside.example' }), 403, 'cross-origin writes are refused');
    expectStatus(await req('/auth/code', { method: 'POST', body: { accountId: 'alex.q@candidates.example' } }), 422, 'a candidate address cannot become a staff account');
    r.check('page visits and failed code requests create no alert', (await loginJobs()).length === 0);
    const a = await issue('panel-ishan');
    const b = await issue('panel-ishan');
    expectStatus(await verify(a, { code: a.demoCode === '000000' ? '111111' : '000000' }), 422, 'wrong code does not sign in');
    expectStatus(await verify(a, { acknowledged: false }), 422, 'verification requires the privacy notice acknowledgement');
    r.check('failed and unverified attempts create neither a session nor an activity row',
      (await loginJobs()).length === 0 && (await rows('SELECT staff_id FROM recruitment_local.first_verified_sign_ins')).length === 0 &&
      (await rows('SELECT staff_id FROM recruitment_local.sessions')).length === 0);
    const [loginA, loginB] = await Promise.all([
      verify(a, { role: 'admin', adminEmail: 'different@operator.example', city: 'Invented city', country: 'Invented country' }), verify(b),
    ]);
    expectStatus(loginA, 200, 'a verified fictional session is created');
    expectStatus(loginB, 200, 'a separate concurrent verified session is created');
    r.check('the returned account role is server-assigned, and the cookie is restricted',
      loginA.data.account.role === 'interviewer' && /HttpOnly/.test(loginA.cookieFlags) && /SameSite=Strict/.test(loginA.cookieFlags));
    const signing = await loginJobs();
    r.check('concurrent successful sign-ins enqueue exactly one alert to the configured mailbox', signing.length === 1 && signing[0].recipient === ADMIN);
    r.check('untrusted location, admin recipient and role are ignored, not guessed',
      signing[0]?.payload.providedName === 'Fictional Tester' && signing[0]?.payload.verifiedEmail === 'ishan.mehta@brightline.example' &&
      signing[0]?.payload.signedInAt === START && Object.keys(signing[0].payload).sort().join(',') === 'providedName,signedInAt,verifiedEmail');
    expectStatus(await verify(a), 422, 'a used verification code cannot be replayed');
    await demoSignIn(app, 'panel-tara');
    r.check('an existing enrollment does not create a retrospective alert', (await loginJobs()).length === 1);
    const employee = await demoSignIn(app, 'staff-nila');
    const hr = await demoSignIn(app, 'hr-mira');
    const admin = await demoSignIn(app, 'admin-dev');
    expectStatus(await req('/interviews', { cookie: employee }), 403, 'ordinary staff cannot list candidate records');
    expectStatus(await req('/calendar?month=2026-12', { cookie: loginA.cookie }), 403, 'the calendar is HR/Admin only');
    expectStatus(await mutate('/interviews', loginA.cookie, draft), 403, 'an interviewer cannot schedule interviews');
    const staleCode = await issue('staff-nila');
    clock = '2026-12-14T03:41:00.000Z';
    expectStatus(await verify(staleCode), 422, 'an expired verification code cannot sign in');
    r.check('expired verification does not add a first-login alert', (await loginJobs()).length === 4);
    await app.tick();
    r.check('first-login jobs reach the fake adapter only', (await loginJobs()).every((job) => job.status === 'accepted'));

    r.section('Booking, redaction and transaction safety');
    expectStatus(await mutate('/interviews', hr, { ...draft, date: '2026-12-13' }), 400, 'past interviews are refused');
    expectStatus(await mutate('/interviews', hr, { ...draft, durationMinutes: 0 }), 400, 'end must be after start');
    expectStatus(await mutate('/interviews', hr, { ...draft, candidateEmail: 'not-an-email' }), 400, 'candidate addresses are validated');
    expectStatus(await mutate('/interviews', hr, { ...draft, location: 'javascript:void(0)' }), 400, 'unsafe meeting links are refused');
    expectStatus(await mutate('/interviews', hr, { ...draft, interviewerIds: ['staff-nila'] }), 400, 'only eligible panel members can be assigned');
    // Force an outbox write failure only in this disposable database, after the interview insert.
    await app.pool.query("ALTER TABLE recruitment_local.jobs ADD CONSTRAINT test_outbox_failure CHECK (payload->>'position' IS DISTINCT FROM 'Rollback verification')");
    expectStatus(await mutate('/interviews', hr, { ...draft, position: 'Rollback verification' }), 500, 'a failed outbox insert reports an error');
    r.check('a failed outbox insert rolls back the interview, assignment and audit together',
      (await rows(`SELECT 'interview' FROM recruitment_local.interviews UNION ALL
        SELECT 'panel' FROM recruitment_local.panel UNION ALL SELECT 'audit' FROM recruitment_local.audit`)).length === 0);
    const key = randomUUID();
    const [created, replay] = await Promise.all([mutate('/interviews', hr, draft, 'POST', key), mutate('/interviews', hr, draft, 'POST', key)]);
    const original = expectStatus(created, 201, 'HR saves an interview');
    r.check('concurrent retries with the same key return the same interview', replay.status === 201 && replay.data.id === original.id);
    expectStatus(await mutate('/interviews', hr, { ...draft, notes: 'A changed request.' }, 'POST', key), 409, 'a key cannot be reused with a changed request');
    expectStatus(await mutate('/interviews', hr, draft), 409, 'the same booking with a new key is also refused');
    const assignOther = { ...draft, date: '2026-12-15', interviewerIds: ['panel-tara'], candidateName: 'Dana Li', candidateEmail: 'dana@candidates.example' };
    const parallel = await Promise.all([mutate('/interviews', admin, assignOther), mutate('/interviews', hr, { ...assignOther, candidateEmail: 'another@candidates.example' })]);
    r.check('parallel conflicting bookings for an interviewer result in one success and one conflict', parallel.map((x) => x.status).sort().join(',') === '201,409');
    const other = parallel.find((x) => x.status === 201).data;
    r.check('an Admin is allowed to manage an interview', (await req(`/interviews/${other.id}`, { cookie: admin })).status === 200);
    const adminOnly = expectStatus(await mutate('/interviews', admin, {
      ...draft, candidateEmail: 'admin-booking@candidates.example', interviewerIds: ['panel-tara'], date: '2026-12-15', time: '16:00',
    }), 201, 'an Admin schedules an interview');
    expectStatus(await req(`/interviews/${adminOnly.id}`, { cookie: loginA.cookie }), 404, 'an interviewer cannot retrieve an unrelated record by ID');
    const assigned = expectStatus(await req(`/interviews/${original.id}`, { cookie: loginA.cookie }), 200, 'assigned interviewer can view their interview');
    r.check('interviewer view omits HR notes, email, history and job data', !('management' in assigned) && !JSON.stringify(assigned).includes(draft.candidateEmail) &&
      !JSON.stringify(assigned).includes(draft.notes));
    const shortlist = expectStatus(await req('/interviews', { cookie: loginA.cookie }), 200, 'interviewers can list their own assignments');
    r.check('interviewer list contains no unrelated IDs', shortlist.interviews.length === 1 && shortlist.interviews[0].id === original.id);
    expectStatus(await mutate(`/interviews/${original.id}/cancel`, loginA.cookie, { version: 1 }), 403, 'assigned interviewer cannot cancel');
    const calendar = expectStatus(await req('/calendar?month=2026-12', { cookie: hr }), 200, 'HR calendar reads the dedicated interview table');
    r.check('the HR calendar contains the interview, not its confidential fields', calendar.interviews.some((x) => x.id === original.id) && !JSON.stringify(calendar).includes(draft.notes));
    r.check('IST civil time became the correct UTC instant and duration', original.startsAt === '2026-12-14T07:30:00.000Z' && original.endsAt === '2026-12-14T08:15:00.000Z');
    const first = await jobs(original.id);
    r.check('a single save enqueues one invite and one reminder per person plus one fake calendar operation',
      first.filter((job) => job.kind === 'invite').length === 3 && first.filter((job) => job.kind === 'reminder').length === 3 &&
      first.filter((job) => job.kind === 'calendar_upsert').length === 1 && !JSON.stringify(first.map((job) => job.payload)).includes(draft.notes));
    r.check('all reminders are due exactly 60 minutes before the interview', first.filter((job) => job.kind === 'reminder').every((job) => job.due_at.toISOString() === '2026-12-14T06:30:00.000Z'));
    await app.tick();
    const detail = async () => (await req(`/interviews/${original.id}`, { cookie: hr })).data;
    const eventId = (await detail()).management.simulatedCalendar?.eventId;
    r.check('fake calendar stored one simulated event ID', Boolean(eventId));
    const revisedNote = expectStatus(await mutate(`/interviews/${original.id}`, hr, { input: { ...draft, notes: 'Changed private note.' }, version: original.version }, 'PUT'), 200, 'HR can edit confidential notes');
    r.check('notes-only edit does not enqueue more email or calendar jobs', (await jobs(original.id)).length === first.length);
    const moved = expectStatus(await mutate(`/interviews/${original.id}`, hr, { input: { ...draft, time: '14:30' }, version: revisedNote.version }, 'PUT'), 200, 'HR reschedules the interview');
    r.check('reschedule audit records the prior and new times, not a copy of private notes',
      moved.management.history.some((event) => event.action === 'rescheduled' && event.previousStart === original.startsAt && event.newStart === moved.startsAt) &&
      !JSON.stringify(moved.management.history).includes('private note'));
    expectStatus(await mutate(`/interviews/${original.id}`, hr, { input: draft, version: original.version }, 'PUT'), 409, 'stale edits cannot overwrite a newer revision');
    expectStatus(await mutate(`/interviews/${original.id}/complete`, hr, { version: moved.version }), 409, 'cannot complete a future interview');
    await app.tick();
    r.check('rescheduling updates the same fake event', eventId && (await detail()).management.simulatedCalendar?.eventId === eventId);
    clock = '2026-12-14T06:30:00.000Z';
    await app.tick();
    r.check('the obsolete reminder is suppressed when the original time arrives', (await jobs(original.id)).filter((job) => job.kind === 'reminder' && job.generation === 1).every((job) => job.status === 'suppressed'));
    clock = '2026-12-14T07:59:59.000Z';
    await app.tick();
    r.check('rescheduled reminders are still pending one second before they are due', (await jobs(original.id)).filter((job) => job.kind === 'reminder' && job.status === 'pending').length === 3);
    clock = '2026-12-14T08:00:00.000Z';
    await Promise.all([app.tick(), app.tick()]);
    const acceptedReminders = await rows(`SELECT m.job_id FROM recruitment_local.fake_mail_receipts m JOIN recruitment_local.jobs j ON j.id=m.job_id
      WHERE j.interview_id=$1 AND j.kind='reminder'`, [original.id]);
    r.check('parallel worker ticks accept exactly one rescheduled reminder per recipient', acceptedReminders.length === 3);
    const cancelled = expectStatus(await mutate(`/interviews/${original.id}/cancel`, hr, { version: moved.version }), 200, 'HR cancels the interview without deleting it');
    expectStatus(await mutate(`/interviews/${other.id}/cancel`, admin, { version: other.version }), 200, 'Admin cancels a booking with future reminders');
    await app.tick();
    const after = await detail();
    r.check('cancel preserves the record and updates the same fake event', cancelled.status === 'cancelled' && after.management.simulatedCalendar?.eventId === eventId && after.management.simulatedCalendar.status === 'cancelled');
    r.check('cancellation notifies all intended recipients and suppresses future reminders',
      (await jobs(original.id)).filter((job) => job.kind === 'cancel' && job.status === 'accepted').length === 3 &&
      (await jobs(other.id)).filter((job) => job.kind === 'reminder' && job.status === 'pending').length === 0);

    r.section('Failure handling and bounded retries');
    calendarFailure = true;
    const failed = expectStatus(await mutate('/interviews', hr, {
      ...draft, candidateEmail: 'unavailable@candidates.example', candidateName: 'Sasha Test', time: '13:45',
      timeZone: 'Europe/London', durationMinutes: 30,
    }), 201, 'interview save succeeds before either provider runs');
    await app.tick();
    let failedJobs = await jobs(failed.id);
    r.check('one email failure does not prevent the other participant invitations', failedJobs.filter((j) => j.kind === 'invite' && j.status === 'failed').length === 1 && failedJobs.filter((j) => j.kind === 'invite' && j.status === 'accepted').length === 2);
    r.check('transient calendar failure stays pending with an attempt count', failedJobs.some((j) => j.kind === 'calendar_upsert' && j.status === 'pending' && j.attempts === 1));
    clock = '2026-12-14T08:01:00.000Z';
    await app.tick();
    clock = '2026-12-14T08:03:00.000Z';
    await app.tick();
    failedJobs = await jobs(failed.id);
    r.check('calendar retries stop at three and do not claim an event exists', failedJobs.some((j) => j.kind === 'calendar_upsert' && j.status === 'failed' && j.attempts === 3));
    const saved = (await req(`/interviews/${failed.id}`, { cookie: hr })).data;
    r.check('mail and calendar failure preserve the saved interview and accurate calendar status', saved.status === 'scheduled' && saved.management.simulatedCalendar === null);
    const tooSoon = expectStatus(await mutate('/interviews', hr, {
      ...draft, candidateEmail: 'short-notice@candidates.example', time: '14:00', durationMinutes: 15,
    }), 201, 'a valid short-notice interview may still be booked');
    r.check('afternoon short-notice appointment does not send an immediate surprise reminder',
      (await jobs(tooSoon.id)).filter((j) => j.kind === 'reminder').every((j) => j.status === 'suppressed' && j.reason === 'TOO_CLOSE'));
    await req('/session', { method: 'DELETE', cookie: hr });
    expectStatus(await req(`/interviews/${original.id}`, { cookie: hr }), 401, 'sign-out invalidates the session on the server');
  } finally {
    await app.close();
  }
}

await checkApi();
if (!process.argv.includes('--api-only')) await checkRecruitmentBrowser(r);
console.log(`\nRecruitment: ${r.passed} passed, ${r.failures.length} failed`);
process.exitCode = r.failures.length ? 1 : 0;
