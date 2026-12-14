import { readFile } from 'node:fs/promises';
import type { Pool } from 'pg';
import { HOSTED_RECRUITMENT_EXAMPLES } from '../../src/lib/hostedRecruitmentExamples';
import { INTERVIEW_TIME_ZONE } from '../../src/lib/recruitmentTypes';
import { createInterviewService } from '../recruitment/interviews';
import { DEMO_STAFF } from '../recruitment/fixtures';
import { inTransaction } from '../recruitment/queue';

export const previewMigrationFiles = ['001_interviews.sql', '002_demo_auth.sql'] as const;

/** Refuse an unmarked database or the live app's schema before executing any writes. */
export async function preparePreviewDatabase(pool: Pool, projectRef: string, migrationsDir: URL) {
  await inTransaction(pool, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(127934855, 703)');
    const { rows: [state] } = await client.query<{ marked: boolean; inUse: boolean }>(
      `SELECT to_regclass('leavedesk_preview_access.approval') IS NOT NULL AS marked,
       EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE c.relkind IN ('r','p','f','v','m') AND (n.nspname = 'public' OR c.relname = ANY($1::text[]))) AS "inUse"`,
      [['leavedesk_state', 'leavedesk_email_codes', 'leavedesk_email_sessions', 'leavedesk_rate_limits']],
    );
    if (!state?.marked || state.inUse) throw new Error('An empty and explicitly approved preview database is required.');
    const { rows: approvals } = await client.query(
      'SELECT 1 FROM leavedesk_preview_access.approval WHERE scope = $1 AND project_ref = $2',
      ['fictional-recruitment-v1', projectRef],
    );
    if (approvals.length !== 1) throw new Error('The database does not approve the configured preview project.');

    await client.query('CREATE SCHEMA IF NOT EXISTS recruitment_local');
    await client.query('REVOKE ALL ON SCHEMA recruitment_local FROM PUBLIC');
    await client.query('CREATE TABLE IF NOT EXISTS recruitment_local.migrations (name text PRIMARY KEY)');
    for (const name of previewMigrationFiles) {
      if ((await client.query('SELECT 1 FROM recruitment_local.migrations WHERE name = $1', [name])).rows.length) continue;
      await client.query(await readFile(new URL(name, migrationsDir), 'utf8'));
      await client.query('INSERT INTO recruitment_local.migrations (name) VALUES ($1)', [name]);
    }
  });
}

export async function seedHostedPreview(pool: Pool, now: () => Date) {
  if ((await pool.query('SELECT 1 FROM recruitment_local.interviews LIMIT 1')).rows.length) return;
  const interviews = createInterviewService(pool, now);
  const current = now().getTime();
  for (const [index, example] of HOSTED_RECRUITMENT_EXAMPLES.slice(0, 2).entries()) {
    const date = new Date(current + (index + 1) * 86_400_000 + 330 * 60_000).toISOString().slice(0, 10);
    await interviews.create(DEMO_STAFF[0], {
      ...example, date, time: '11:00', timeZone: INTERVIEW_TIME_ZONE, durationMinutes: 30,
      interviewerIds: [index === 0 ? 'panel-ishan' : 'panel-tara'], reminder: false,
    }, `hosted-preview-example-${index + 1}-v1`);
  }
}
