import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { INTERVIEW_TIME_ZONE, type InterviewInput } from '../../src/lib/recruitmentTypes';
import { DEMO_STAFF } from './fixtures';
import { createInterviewService } from './interviews';

function indiaDay(at: Date, offset: number): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: INTERVIEW_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(at);
  const part = (type: string) => Number(parts.find((entry) => entry.type === type)?.value);
  return new Date(Date.UTC(part('year'), part('month') - 1, part('day') + offset)).toISOString().slice(0, 10);
}

/** Populate a fresh sandbox, never the public demo. Dates are relative to the local runner's clock. */
export async function seedRecruitment(pool: Pool, now: () => Date): Promise<void> {
  if ((await pool.query('SELECT 1 FROM recruitment_local.interviews LIMIT 1')).rows.length) return;
  const hr = DEMO_STAFF[0];
  const service = createInterviewService(pool, now);
  const base = now();
  const schedule = (days: number, fields: Partial<InterviewInput>): InterviewInput => ({
    candidateName: 'Anika Desai', candidateEmail: 'anika.desai@candidates.example', position: 'Product Designer',
    round: 'Portfolio review', interviewerIds: ['panel-ishan', 'panel-tara'],
    date: indiaDay(base, days), time: '10:00', durationMinutes: 45, timeZone: INTERVIEW_TIME_ZONE,
    locationType: 'online', location: 'https://meet.brightline.example/portfolio-room',
    notes: 'Fictional panel: ask about the trade-offs in the portfolio walkthrough.', reminder: true,
    ...fields,
  });
  await service.create(hr, schedule(1, {}), randomUUID());
  await service.create(hr, schedule(2, {
    candidateName: 'Rehan Bose', candidateEmail: 'rehan.bose@candidates.example', position: 'Frontend Engineer',
    round: 'Technical round', interviewerIds: ['panel-tara'], time: '14:15', durationMinutes: 60,
    locationType: 'office', location: 'Cedar room · Bengaluru office', notes: '',
  }), randomUUID());
  await service.create(hr, schedule(3, {
    candidateName: 'Zara Menon', candidateEmail: 'zara.menon@candidates.example', position: 'People Operations Lead',
    round: 'Hiring manager', interviewerIds: ['panel-ishan'], time: '11:30', durationMinutes: 30,
    locationType: 'office', location: 'Juniper room · Bengaluru office', notes: '',
  }), randomUUID());
  await service.create(hr, schedule(7, {
    candidateName: 'Noel Das', candidateEmail: 'noel.das@candidates.example', position: 'Data Analyst',
    round: 'Case study', interviewerIds: ['panel-tara'], time: '09:30', timeZone: 'Asia/Singapore',
    location: 'https://meet.brightline.example/case-study', notes: '', reminder: false,
  }), randomUUID());
  const previous = createInterviewService(pool, () => new Date(base.getTime() - 8 * 86_400_000));
  const finished = await previous.create(hr, schedule(-3, {
    candidateName: 'Leena Roy', candidateEmail: 'leena.roy@candidates.example', position: 'UX Researcher',
    round: 'Screening', interviewerIds: ['panel-ishan'], location: 'https://meet.brightline.example/screening', notes: '',
  }), randomUUID());
  await service.transition(hr, finished.id, 'complete', { version: finished.version }, randomUUID());
}
