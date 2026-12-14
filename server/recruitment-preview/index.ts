// Entry for the separate reviewer preview only. Never used by the production Vercel build.
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import pg, { type Pool } from 'pg';
import { createRecruitmentHandler, createFakeProviders, runRecruitmentTick } from '../recruitment/localApi';
import { SUPABASE_ROOT_CA } from '../supabaseCa';
import { readPreviewConfig } from './config';
import { preparePreviewDatabase, seedHostedPreview } from './database';
import { createPreviewGateway } from './gateway';

export { readPreviewConfig, preparePreviewDatabase, seedHostedPreview };

export function hostedPreviewHandler(pool: Pool, origin: string, reviewerKey: string, staticDir: URL, now: () => Date = () => new Date()) {
  return createPreviewGateway({ origin, reviewerKey, staticDir,
    api: createRecruitmentHandler({ pool, origin, now, hostedExamplesOnly: true, adminEmail: '' }),
  });
}

async function start() {
  let phase = 'preview configuration';
  let pool: Pool | undefined;
  try {
    const settings = readPreviewConfig(process.env);
    phase = 'isolated PostgreSQL approval and migration';
    pool = new pg.Pool({
      host: settings.pgHost, port: 5432, database: 'postgres', user: `postgres.${settings.project}`, password: settings.pgPassword,
      ssl: { ca: SUPABASE_ROOT_CA, rejectUnauthorized: true }, max: 3, connectionTimeoutMillis: 8000,
      statement_timeout: 8000, application_name: 'leavedesk-fictional-reviewer-preview',
    });
    pool.on('error', () => console.error('A preview database connection was interrupted.'));
    await preparePreviewDatabase(pool, settings.project, new URL('./migrations/', import.meta.url));
    const now = () => new Date();
    await seedHostedPreview(pool, now);
    phase = 'protected HTTP listener';
    const handle = await hostedPreviewHandler(pool, settings.origin, settings.reviewerKey, new URL('./static/', import.meta.url), now);
    const server = createServer({ requestTimeout: 20_000, headersTimeout: 10_000 }, (req, res) => {
      void handle(req, res).catch(() => {
        if (!res.headersSent) res.writeHead(500, { 'Cache-Control': 'no-store' }).end('The reviewer preview could not complete this request.');
        else res.destroy();
      });
    });
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(settings.port, '0.0.0.0', () => { server.off('error', reject); resolve(); });
    });

    const isolated = pool;
    const providers = createFakeProviders();
    let pending: Promise<void> | undefined;
    let problem = false;
    const tick = () => {
      if (pending) return;
      pending = runRecruitmentTick(isolated, now(), providers).then(() => { problem = false; }, () => {
        if (!problem) console.error('The simulated preview worker could not process its queue.');
        problem = true;
      }).finally(() => { pending = undefined; });
    };
    const timer = setInterval(tick, 5000);
    timer.unref();
    let stopping = false;
    const stop = () => {
      if (stopping) return;
      stopping = true;
      clearInterval(timer);
      server.close(() => { void Promise.resolve(pending).then(() => isolated.end()).catch(() => { process.exitCode = 1; }); });
      server.closeIdleConnections();
    };
    process.once('SIGTERM', stop);
    process.once('SIGINT', stop);
    tick();
    console.log('Protected fictional recruitment preview is listening. Mail and calendars are simulated only.');
  } catch {
    console.error(`Reviewer preview stopped safely at ${phase}. Check the setup guide; no fallback to the live app is allowed.`);
    await pool?.end().catch(() => undefined);
    process.exitCode = 1;
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) void start();
