import { describe, expect, it } from 'vitest';
import { istMonthRange, requireFutureStart, validateIdempotencyKey, validateInterview, validateVersion } from './interviewValidation';

const input = {
  candidateName: '  Fictional Candidate ', candidateEmail: ' SAMPLE@hire.example ', position: 'Software Engineer', round: 'Panel',
  interviewerIds: ['panel-tara', 'panel-ishan'], date: '2027-02-01', time: '10:30', durationMinutes: 30,
  locationType: 'online', location: 'https://meet.hire.example/room', notes: ' Line one\nLine two ', reminder: true,
};

function fieldError(field: string) {
  return expect.objectContaining({ status: 400, code: 'validation', extra: { fieldErrors: { [field]: expect.any(String) } } });
}

describe('interview validation', () => {
  it('defaults to IST, normalizes non-staff addresses and the panel, and preserves notes', () => {
    const interview = validateInterview(input);
    expect(interview.input).toMatchObject({ candidateName: 'Fictional Candidate', candidateEmail: 'sample@hire.example',
      timeZone: 'Asia/Kolkata', notes: input.notes, interviewerIds: ['panel-ishan', 'panel-tara'] });
    expect(interview.startsAt.toISOString()).toBe('2027-02-01T05:00:00.000Z');
    expect(interview.endsAt.toISOString()).toBe('2027-02-01T05:30:00.000Z');
  });

  it.each([
    ['Asia/Kathmandu', '2027-06-01', '10:30', '2027-06-01T04:45:00.000Z'],
    ['America/St_Johns', '2027-01-01', '10:30', '2027-01-01T14:00:00.000Z'],
    ['America/New_York', '2027-07-01', '10:30', '2027-07-01T14:30:00.000Z'],
    ['Etc/GMT+7', '2027-01-01', '10:30', '2027-01-01T17:30:00.000Z'],
    ['Australia/Lord_Howe', '2027-10-03', '02:45', '2027-10-02T15:45:00.000Z'],
  ])('resolves %s civil time %s %s to %s', (timeZone, date, time, expected) => {
    expect(validateInterview({ ...input, timeZone, date, time }).startsAt.toISOString()).toBe(expected);
  });

  it.each([
    ['America/New_York', '2027-03-14', '02:30', 'does not exist'],
    ['America/New_York', '2027-11-07', '01:30', 'occurs twice'],
    ['Australia/Lord_Howe', '2027-10-03', '02:15', 'does not exist'],
    ['Australia/Lord_Howe', '2027-04-04', '01:45', 'occurs twice'],
    ['Pacific/Apia', '2011-12-30', '12:00', 'does not exist'],
  ])('rejects a gap or fold in %s at %s %s', (timeZone, date, time, message) => {
    expect(() => validateInterview({ ...input, timeZone, date, time })).toThrow(message);
  });

  it('adds elapsed minutes across a DST transition rather than shifting the instant', () => {
    const interview = validateInterview({ ...input, timeZone: 'America/New_York', date: '2027-03-14', time: '01:30', durationMinutes: 90 });
    expect([interview.startsAt, interview.endsAt].map((d) => d.toISOString()))
      .toEqual(['2027-03-14T06:30:00.000Z', '2027-03-14T08:00:00.000Z']);
  });

  it.each([
    ['timeZone', 'Mars/Olympus'], ['timeZone', '+05:30'], ['timeZone', ''], ['date', '2027-02-29'],
    ['time', '24:00'], ['time', '09:5'], ['candidateEmail', 'x@real.test'], ['candidateEmail', 'x@hire.example.com'],
    ['candidateEmail', 'x..y@hire.example'], ['candidateName', ''], ['position', 'x'.repeat(101)], ['round', 'x'.repeat(71)],
    ['durationMinutes', 4], ['durationMinutes', 481], ['durationMinutes', 30.1], ['reminder', 'true'],
    ['interviewerIds', []], ['interviewerIds', ['hr-mira']], ['interviewerIds', ['panel-ishan', 'panel-ishan']],
    ['interviewerIds', ['panel-unknown']], ['notes', 'x'.repeat(2001)], ['notes', 'bad\x00text'], ['notes', '\ud800'],
    ['location', 'http://meet.hire.example'], ['location', 'https://meet.hire.example.real.org'],
    ['location', 'https://user:pass@meet.hire.example'], ['location', 'https://@meet.hire.example'],
    ['location', 'https:/meet.hire.example'], ['location', 'https://meet.hire.example\\room'], ['locationType', 'phone'],
  ])('rejects invalid %s', (field, value) => {
    expect(() => validateInterview({ ...input, [field]: value })).toThrow(fieldError(field));
  });

  it('requires text for office interviews and accepts Unicode in ordinary text', () => {
    expect(validateInterview({ ...input, locationType: 'office', location: ' Conference room — ೨ ', candidateName: '🧪'.repeat(100) })
      .input.location).toBe('Conference room — ೨');
    expect(() => validateInterview({ ...input, locationType: 'office', location: input.location })).toThrow(fieldError('location'));
    expect(() => validateInterview({ ...input, locationType: 'office', location: ' ' })).toThrow(fieldError('location'));
  });

  it('checks future starts separately from deterministic parsing for idempotent replay', () => {
    const interview = validateInterview(input);
    expect(() => requireFutureStart(interview, new Date('2027-02-01T04:59:59.999Z'))).not.toThrow();
    expect(() => requireFutureStart(interview, interview.startsAt)).toThrow(fieldError('time'));
  });

  it('uses half-open IST month boundaries, including the year rollover', () => {
    expect(istMonthRange('2027-12').map((date) => date.toISOString())).toEqual([
      '2027-11-30T18:30:00.000Z', '2027-12-31T18:30:00.000Z',
    ]);
    expect(() => istMonthRange('2027-13')).toThrow(fieldError('month'));
  });

  it('checks version and command key types and bounds', () => {
    expect(validateVersion(1)).toBe(1);
    for (const version of ['1', 0, 1.5, 2_147_483_648]) expect(() => validateVersion(version)).toThrow(fieldError('version'));
    expect(validateIdempotencyKey('create:abc')).toBe('create:abc');
    for (const key of [undefined, '', 'white space', 'x'.repeat(129), ['key']]) {
      expect(() => validateIdempotencyKey(key)).toThrow(fieldError('idempotencyKey'));
    }
  });
});
