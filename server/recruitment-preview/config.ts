export type PreviewEnvironment = Readonly<Record<string, string | undefined>>;

/** No development fallback and no reuse of the live LeaveDesk settings. */
export function readPreviewConfig(env: PreviewEnvironment) {
  if (env.DATABASE_URL || env.MAIL_RELAY_URL || env.MAIL_RELAY_SECRET || env.BREVO_API_KEY || env.ADMIN_ALERT_EMAIL) {
    throw new Error('The reviewer preview must not use live LeaveDesk or mail settings.');
  }
  const origin = env.HR_PREVIEW_ORIGIN ?? '';
  if (!/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.onrender\.com$/.test(origin)) {
    throw new Error('Set HR_PREVIEW_ORIGIN to the separate Render HTTPS origin.');
  }
  const reviewerKey = env.HR_PREVIEW_REVIEW_KEY ?? '';
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(reviewerKey)) throw new Error('Set a private reviewer key of 32–128 letters, digits, underscores or hyphens.');
  const project = env.HR_PREVIEW_PG_PROJECT ?? '';
  const pgHost = env.HR_PREVIEW_PG_HOST ?? '';
  const pgPassword = env.HR_PREVIEW_PG_PASSWORD ?? '';
  if (!/^[a-z0-9]{20}$/.test(project) || !/^[a-z0-9]+(?:-[a-z0-9]+)*\.pooler\.supabase\.com$/.test(pgHost) || !pgPassword || pgPassword.length > 1024) {
    throw new Error('Set the three private PostgreSQL settings for the separate authorized Supabase preview project.');
  }
  const port = Number(env.PORT ?? '10000');
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error('The Render port is invalid.');
  return { origin, reviewerKey, project, pgHost, pgPassword, port };
}
