import { startLocalRecruitment } from './lib/recruitment-local.mjs';

try {
  const app = await startLocalRecruitment();
  console.log(`LeaveDesk recruitment: ${app.base}/recruitment.html`);
  console.log('Local fictional data only. The worker uses fake email and calendar providers. Ctrl+C stops the sandbox.');
  const stop = () => { void app.close().catch(() => { process.exitCode = 1; }); };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
} catch (error) {
  // Do not echo any unexpected driver, provider or environment details.
  if (error?.code === 'ENOENT') console.error('Install approval is needed if PostgreSQL tools (initdb, postgres) are not on PATH.');
  else if (error?.code === 'EADDRINUSE') console.error('The local port is already in use. Stop the other sandbox before starting another.');
  else if (/^(Recruitment storage|Could not (initialize|start|apply)|The local (PostgreSQL|ADMIN_ALERT_EMAIL)|Timed out starting)/.test(error?.message ?? '')) console.error(error.message);
  else console.error('The local recruitment sandbox could not start. Check the local tools and project build.');
  process.exitCode = 1;
}
