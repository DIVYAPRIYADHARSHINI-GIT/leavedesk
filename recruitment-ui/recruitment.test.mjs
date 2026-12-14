import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError, api, changedInterview, createInterviewWriter } from './api.ts';
import { canShareInterview, interviewCalendarFile, invitationText } from './manualSharing.ts';
import { isSampleEmail, isSampleUrl, istCivilTime, istDay, monthDays, reminderTooClose, shiftDay, shiftMonth } from './model.ts';

const reply = (data, status = 200) => Response.json(data, { status });

test('IST events use the next day when UTC crosses 18:30', () => {
  assert.equal(istDay('2026-12-31T18:29:59Z'), '2026-12-31');
  assert.equal(istDay('2026-12-31T18:30:00Z'), '2027-01-01');
  assert.equal(istCivilTime('2026-12-31T18:30:00Z'), '00:00');
});

test('month cells start Monday, cover leap day and navigate through year boundaries', () => {
  const days = monthDays('2028-02');
  assert.equal(days[0], '2028-01-31');
  assert.equal(days.at(-1), '2028-03-05');
  assert.equal(days.filter((value) => value.startsWith('2028-02')).length, 29);
  assert.equal(shiftDay('2027-01-01', -1), '2026-12-31');
  assert.equal(shiftMonth('2026-12', 1), '2027-01');
});

test('60-minute reminder cutoff uses the IST start instant', () => {
  const start = Date.parse('2026-12-13T10:30:00+05:30');
  assert.equal(reminderTooClose('2026-12-13', '10:30', start - 3_600_001), false);
  assert.equal(reminderTooClose('2026-12-13', '10:30', start - 3_600_000), false);
  assert.equal(reminderTooClose('2026-12-13', '10:30', start - 3_599_999), true);
  assert.equal(reminderTooClose('2026-12-13', '', start), false);
});

test('reminder preview uses the selected non-IST time zone and avoids ambiguous times', () => {
  const start = Date.parse('2026-12-14T11:00:00Z');
  assert.equal(reminderTooClose('2026-12-14', '11:00', start - 3_600_001, 'Europe/London'), false);
  assert.equal(reminderTooClose('2026-12-14', '11:00', start - 3_599_999, 'Europe/London'), true);
  assert.equal(reminderTooClose('2026-11-01', '01:30', start, 'America/New_York'), false);
});

test('contact inputs accept only reserved .example addresses and HTTPS URLs', () => {
  assert.equal(isSampleEmail('demo+panel@brightline.example'), true);
  for (const value of ['demo@brightline.example.org', 'demo@example', 'demo@-brightline.example', 'demo@example.com']) assert.equal(isSampleEmail(value), false, value);
  assert.equal(isSampleUrl('https://rooms.brightline.example/panel#round'), true);
  for (const value of ['http://rooms.example', 'https://rooms.example.org', 'https://@rooms.example', 'https://user@rooms.example', 'https://rooms.example@foo.invalid', 'https:///rooms.example', 'https://rooms.example\\foo', 'https://.example']) assert.equal(isSampleUrl(value), false, value);
});

const fictionalInterview = {
  id: '3158bf05-a042-4f9b-ab30-d569a1e3c317', status: 'scheduled', version: 2,
  candidateName: 'Riley Fiction', position: 'Design, QA; engineer', round: 'Systems panel',
  startsAt: '2026-12-14T06:30:00.000Z', endsAt: '2026-12-14T07:00:00.000Z',
  durationMinutes: 30, timeZone: 'Asia/Singapore', locationType: 'online', location: 'https://meet.brightline.example/sandbox',
  management: { candidateEmail: 'riley@candidates.example', notes: 'Private fictional note' },
};
const exportTime = new Date('2026-12-14T03:30:00.000Z');

test('manual sharing is for future scheduled interviews, not started, completed or cancelled ones', () => {
  assert.equal(canShareInterview(fictionalInterview, exportTime.getTime()), true);
  for (const status of ['cancelled', 'completed']) assert.equal(canShareInterview({ ...fictionalInterview, status }, exportTime.getTime()), false);
  assert.equal(canShareInterview(fictionalInterview, Date.parse(fictionalInterview.startsAt)), false);
  assert.equal(canShareInterview({ ...fictionalInterview, endsAt: fictionalInterview.startsAt }, exportTime.getTime()), false);
});

test('invitation text uses the booked time zone and leaves out email and private notes', () => {
  const text = invitationText(fictionalInterview);
  assert.match(text, /^Subject: \[Demo\] Interview invitation - Design, QA; engineer/);
  assert.match(text, /Starts: .*2:30\s*pm.*Asia\/Singapore/i);
  assert.match(text, /Duration: 30 minutes/);
  assert.match(text, /Sandbox meeting: https:\/\/meet\.brightline\.example\/sandbox/);
  assert.match(text, /not a real appointment/);
  assert.doesNotMatch(text, /riley@candidates\.example|Private fictional note/);
  const unsafe = invitationText({ ...fictionalInterview, location: 'https://not-the-sandbox.invalid/room' });
  assert.doesNotMatch(unsafe, /not-the-sandbox\.invalid/);
});

test('calendar snapshot keeps the UTC slot and stable UID, without inviting anyone', () => {
  const { contents, filename } = interviewCalendarFile(fictionalInterview, exportTime);
  assert.match(filename, /^leavedesk-interview-[a-f0-9]+\.ics$/);
  assert.match(contents, /^BEGIN:VCALENDAR\r\nVERSION:2\.0\r\nPRODID:/);
  assert.match(contents, /DTSTAMP:20261214T033000Z\r\nDTSTART:20261214T063000Z\r\nDTEND:20261214T070000Z\r\nSEQUENCE:2\r\n/);
  assert.match(contents, /END:VEVENT\r\nEND:VCALENDAR\r\n$/);
  assert.doesNotMatch(contents, /^(?:METHOD|ATTENDEE|ORGANIZER)[:;]|VALARM|Riley Fiction|riley@candidates\.example|Private fictional note/m);
  const revised = interviewCalendarFile({ ...fictionalInterview, version: 3, startsAt: '2026-12-14T06:45:00Z' }, exportTime).contents;
  assert.equal(revised.match(/^UID:.*$/m)[0], contents.match(/^UID:.*$/m)[0]);
  assert.match(revised, /DTSTART:20261214T064500Z/);
  assert.match(revised, /SEQUENCE:3/);
});

test('calendar text is escaped and long UTF-8 lines are folded within 75 octets', () => {
  const long = 'தமிழ் ✦ '.repeat(15);
  const { contents } = interviewCalendarFile({ ...fictionalInterview, position: long, locationType: 'office', location: 'North\\Desk; room, 2\r\nDownstairs' }, exportTime);
  assert.ok(contents.split('\r\n').every((line) => Buffer.byteLength(line, 'utf8') <= 75));
  assert.match(contents, /\r\n /);
  const unfolded = contents.replaceAll('\r\n ', '');
  assert.ok(unfolded.includes(`SUMMARY:[Demo] Interview: ${long}\r\n`));
  assert.ok(unfolded.includes('LOCATION:North\\\\Desk\\; room\\, 2\\nDownstairs\r\n'));
});

test('API passes field errors through and refuses HTML in place of JSON', async (t) => {
  const mock = t.mock.method(globalThis, 'fetch', () => reply({ code: 'validation', message: 'Invalid input', fieldErrors: { date: 'Pick a date.' } }, 400));
  await assert.rejects(api('/interviews'), (error) => error instanceof ApiError && error.code === 'validation' && error.fieldErrors.date === 'Pick a date.');
  mock.mock.mockImplementation(() => new Response('<html></html>', { headers: { 'Content-Type': 'text/html' } }));
  await assert.rejects(api('/session'), /local recruitment runner/);
});

test('writes retain UUID on unchanged retry, reset on edit, and rotate after success', async (t) => {
  const keys = [];
  const call = t.mock.method(globalThis, 'fetch', (path, init) => {
    assert.equal(path, '/local-api/recruitment/interviews');
    assert.equal(init.mode, 'same-origin');
    assert.equal(init.method, 'POST');
    assert.equal(init.headers.get('Content-Type'), 'application/json');
    keys.push(init.headers.get('Idempotency-Key'));
    return Promise.reject(new TypeError('Lost response'));
  });
  const writer = createInterviewWriter();
  const send = () => writer.send('/interviews', 'POST', { position: 'Designer' });
  await assert.rejects(send(), /Lost response/);
  await assert.rejects(send(), /Lost response/);
  writer.reset();
  await assert.rejects(send(), /Lost response/);
  call.mock.mockImplementation((_path, init) => { keys.push(init.headers.get('Idempotency-Key')); return reply({ id: 'test' }); });
  await send();
  await send();
  assert.match(keys[0], /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/);
  assert.equal(keys[0], keys[1]);
  assert.notEqual(keys[1], keys[2]);
  assert.equal(keys[2], keys[3]);
  assert.notEqual(keys[3], keys[4]);
});

test('a write conflict reloads the record and replaces only a stale version', async (t) => {
  const current = { id: 'demo', version: 1, status: 'scheduled', management: {} };
  const conflict = new ApiError(409, 'Conflict');
  const mock = t.mock.method(globalThis, 'fetch', (path) => { assert.equal(path, '/local-api/recruitment/interviews/demo'); return reply(current); });
  assert.equal(await changedInterview(conflict, current), null);
  const latest = { ...current, version: 2, status: 'cancelled' };
  mock.mock.mockImplementation(() => reply(latest));
  assert.deepEqual(await changedInterview(conflict, current), latest);
});
