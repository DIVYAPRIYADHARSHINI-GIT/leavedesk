import type { PoolClient } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { createFakeProviders, renderFakeEmail } from './fakeProviders.ts';
import type { FakeCalendarJob, FakeMailJob } from './fakeProviders.ts';

const now = new Date('2026-12-13T20:00:00Z');
const payload = {
  position: 'Design Engineer', round: 'Technical', startsAt: '2026-12-13T20:00:00Z',
  endsAt: '2026-12-13T20:45:00Z', durationMinutes: 45, timeZone: 'Asia/Kolkata',
  locationType: 'office' as const, location: 'Brightline Studio',
  notes: 'INTERNAL NOTE', candidateName: 'PRIVATE CANDIDATE',
};
const invite = {
  kind: 'invite', id: 'invite-dedupe-key', interviewId: 'interview-1', generation: 1,
  recipient: 'candidate@brightline.example', payload,
} satisfies FakeMailJob;
const firstLoginPayload = { providedName: 'Demo Name', verifiedEmail: 'person@brightline.example', signedInAt: now.toISOString(), ip: '192.0.2.99' };
const firstLogin = {
  kind: 'first_login', id: 'login-dedupe-key', recipient: 'mira.rao@brightline.example',
  payload: firstLoginPayload,
} satisfies FakeMailJob;
const calendar = {
  kind: 'calendar_upsert', id: 'calendar-key', recipient: null, interviewId: invite.interviewId,
  generation: 1, payload: { ...payload, attendees: [invite.recipient, 'ishan.mehta@brightline.example'] },
} satisfies FakeCalendarJob;

function fakeClient() {
  const query = vi.fn(async (_sql: string, _params: unknown[]) => ({ rows: [] as unknown[] }));
  return { query, client: { query } as unknown as PoolClient };
}

describe('fake email templates', () => {
  it.each([
    ['invite', 'Interview invitation'], ['update', 'Interview updated'],
    ['cancel', 'Interview cancelled'], ['reminder', 'Interview reminder'],
  ] as const)('renders %s with only approved interview details in IST', (kind, subject) => {
    const message = renderFakeEmail({ ...invite, kind });
    expect(message.subject).toBe(subject);
    expect(message.text).toContain('Position: Design Engineer\nRound: Technical');
    expect(message.text).toMatch(/Starts: 14 Dec 2026,? 01:30 IST/);
    expect(message.text).toMatch(/Ends: 14 Dec 2026,? 02:15 IST/);
    expect(message.text).toContain('Duration: 45 minutes\nLocation (office): Brightline Studio');
    expect(message.text).toContain('Contact: recruiting@brightline.example');
    expect(message.text).not.toMatch(/INTERNAL NOTE|PRIVATE CANDIDATE|candidate@/);
  });

  it('includes the booked time zone as well as IST for an interview outside India', () => {
    const message = renderFakeEmail({ ...invite, payload: { ...payload, timeZone: 'Asia/Singapore' } });
    expect(message.text).toMatch(/Scheduled in Asia\/Singapore: 14 Dec 2026,? 04:00 to 14 Dec 2026,? 04:45/);
    expect(message.text).toMatch(/Starts: 14 Dec 2026,? 01:30 IST/);
  });

  it('labels a first login without leaking IP or assuming a verified name or location', () => {
    const { subject, text } = renderFakeEmail(firstLogin);
    expect(subject).toBe('First sign-in alert');
    expect(text.split('\n')).toEqual([
      'Provided name (not verified): Demo Name', 'Verified email: person@brightline.example',
      expect.stringMatching(/^Sign-in time: 14 Dec 2026,? 01:30 IST$/), 'Approximate city/country: Unavailable',
    ]);
    expect(text).not.toContain(firstLogin.payload.ip);
  });
});

describe('database-only fake providers', () => {
  it('rejects ambiguous wall times rather than using the worker host timezone', async () => {
    const { query, client } = fakeClient();
    const ambiguous = { ...invite, payload: { ...payload, startsAt: '2026-12-13T20:00:00' } };
    await expect(createFakeProviders().sendMail(client, ambiguous, now)).rejects.toMatchObject({ failure: 'invalid_payload' });
    expect(query).not.toHaveBeenCalled();
  });

  it('writes only the mail dedupe key and time, and accepts replay without rewriting the receipt', async () => {
    const { query, client } = fakeClient();
    const fail = vi.fn<() => 'temporary' | undefined>().mockReturnValueOnce(undefined).mockReturnValue('temporary');
    const providers = createFakeProviders({ fail });
    await providers.sendMail(client, invite, now);
    expect(query).toHaveBeenNthCalledWith(2, expect.stringContaining('ON CONFLICT (job_id) DO NOTHING'), [invite.id, now]);
    query.mockResolvedValueOnce({ rows: [{ '?column?': 1 }] });
    await providers.sendMail(client, invite, new Date(now.getTime() + 1000));
    expect(query).toHaveBeenCalledTimes(3);
    expect(fail).toHaveBeenCalledTimes(1);
  });

  it.each(['candidate@example.com', 'candidate@brightline.example.attacker.test', 'candidate@brightline.example\n'])(
    'rejects disallowed mail recipients before DB writes: %j', async (recipient) => {
      const { query, client } = fakeClient();
      await expect(createFakeProviders().sendMail(client, { ...invite, recipient }, now)).rejects.toMatchObject({ failure: 'invalid_address' });
      expect(query).not.toHaveBeenCalled();
    },
  );

  it('also validates calendar attendees and first-login verified email before any DB query', async () => {
    const { query, client } = fakeClient();
    const providers = createFakeProviders();
    await expect(providers.applyCalendar(client, { ...calendar, payload: { ...payload, attendees: [invite.recipient, 'real@domain.test'] } }, now))
      .rejects.toMatchObject({ failure: 'invalid_address' });
    await expect(providers.sendMail(client, { ...firstLogin, payload: { ...firstLogin.payload, verifiedEmail: 'real@domain.test' } }, now))
      .rejects.toMatchObject({ failure: 'invalid_address' });
    expect(query).not.toHaveBeenCalled();
  });

  it('upserts a stable event id and cancels in place without creating a new event', async () => {
    const { query, client } = fakeClient();
    const providers = createFakeProviders();
    await providers.applyCalendar(client, calendar, now);
    await providers.applyCalendar(client, { ...calendar, generation: 2, id: 'update-key' }, now);
    await providers.applyCalendar(client, { ...calendar, kind: 'calendar_cancel', generation: 3, id: 'cancel-key' }, now);
    const eventId = 'fake-interview-interview-1';
    expect(query).toHaveBeenNthCalledWith(1, expect.stringContaining('ON CONFLICT (interview_id) DO UPDATE'), [calendar.interviewId, eventId, 1, now]);
    expect(query).toHaveBeenNthCalledWith(2, expect.stringContaining('WHERE calendar_links.generation < EXCLUDED.generation'), [calendar.interviewId, eventId, 2, now]);
    expect(query).toHaveBeenNthCalledWith(3, expect.stringContaining("UPDATE recruitment_local.calendar_links\n           SET status = 'cancelled'"), [calendar.interviewId, 3, now]);
  });
});
