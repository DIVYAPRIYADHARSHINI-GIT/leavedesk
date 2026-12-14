// Owner-process launcher for the local recruitment sandbox. No production environment or service is read.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, readdir, realpath, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import pg from 'pg';
import { build } from 'rolldown';
import { createServer as createVite } from 'vite';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const LOCAL_DIR = resolve(ROOT, '.ld-hr');
const LOOPBACK = '127.0.0.1';
const API = '/local-api/recruitment';
const PG_PORT = 55437; // An owned Unix socket only; the database does not open a TCP port.
const PG_USER = 'leavedesk_sandbox';
const SAMPLE_ADMIN = 'admin-alerts@brightline.example';
const MIGRATIONS = join(ROOT, 'server', 'recruitment', 'migrations');

async function exists(path) {
  try { await stat(path); return true; }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}

async function checkedDirectory(path) {
  await mkdir(path, { recursive: true, mode: 0o700 });
  if ((await realpath(path)) !== path) throw new Error('Recruitment storage must be inside the LeaveDesk checkout, not a symlink.');
  if (((await stat(path)).mode & 0o077) !== 0) throw new Error('Recruitment storage must be accessible only to its local owner.');
}

async function initDatabase(directory) {
  const data = join(directory, 'data');
  const sockets = join(directory, 'sock');
  await checkedDirectory(sockets);
  // libpq uses a Unix socket path with a small platform-specific limit (104 bytes on macOS).
  if (Buffer.byteLength(join(sockets, `.s.PGSQL.${PG_PORT}`)) >= 104) throw new Error('The local PostgreSQL socket path is too long for this checkout.');
  if (await exists(data)) await checkedDirectory(data);
  if (!(await exists(join(data, 'PG_VERSION')))) {
    const init = spawn('initdb', ['--pgdata', data, '--auth=trust', '--username', PG_USER, '--no-locale', '--encoding=UTF8'], { stdio: 'ignore' });
    const [status] = await once(init, 'exit');
    if (status !== 0) throw new Error('Could not initialize the private local PostgreSQL cluster.');
  }
  const database = spawn('postgres', [
    '-D', data, '-k', sockets, '-p', String(PG_PORT), '-c', 'listen_addresses=', '-c', 'unix_socket_permissions=0700', '-c', 'ssl=off',
  ], { stdio: 'ignore' });
  const stopped = once(database, 'exit').then(() => true, () => true);
  const pool = new pg.Pool({
    host: sockets, port: PG_PORT, user: PG_USER, database: 'postgres', password: '', ssl: false,
    max: 10, connectionTimeoutMillis: 1500, application_name: 'leavedesk-recruitment-local',
  });
  pool.on('error', () => { /* the next owned operation will get the generic database error */ });
  const close = async () => {
    await pool.end();
    if (database.exitCode === null && database.pid) database.kill('SIGINT');
    await stopped;
  };
  try {
    // Never connect to an already-running cluster in this folder. Its postmaster must be our child.
    for (let i = 0; i < 100; i += 1) {
      if (!database.pid || database.exitCode !== null) throw new Error('Could not start the dedicated PostgreSQL process. Stop any other recruitment demo first.');
      let pid = '';
      try { pid = (await readFile(join(data, 'postmaster.pid'), 'utf8')).split('\n')[0]; }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      if (Number(pid) === database.pid && await exists(join(sockets, `.s.PGSQL.${PG_PORT}`))) {
        try {
          await pool.query('SELECT 1');
          return { pool, close };
        } catch { /* our cluster is still starting */ }
      }
      await wait(50);
    }
    throw new Error('Timed out starting the dedicated local PostgreSQL process.');
  } catch (error) {
    await close();
    throw error;
  }
}

async function migrate(pool) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(127934855, 700)');
    await client.query('CREATE SCHEMA IF NOT EXISTS recruitment_local');
    await client.query('CREATE TABLE IF NOT EXISTS recruitment_local.migrations (name text PRIMARY KEY)');
    for (const file of (await readdir(MIGRATIONS)).filter((name) => /^\d{3}_[a-z_]+\.sql$/.test(name)).sort()) {
      if ((await client.query('SELECT 1 FROM recruitment_local.migrations WHERE name = $1', [file])).rowCount) continue;
      await client.query(await readFile(join(MIGRATIONS, file), 'utf8'));
      await client.query('INSERT INTO recruitment_local.migrations (name) VALUES ($1)', [file]);
    }
    await client.query('COMMIT');
  } catch {
    await client.query('ROLLBACK');
    throw new Error('Could not apply the local recruitment migrations. No leave tables were targeted.');
  } finally {
    client.release();
  }
}

export async function startLocalRecruitment({
  port = 4387, test = false, seed = true, web = true, now = () => new Date(), tickMs = 1000,
  adminEmail = process.env.ADMIN_ALERT_EMAIL ?? SAMPLE_ADMIN, fakeOptions,
} = {}) {
  await checkedDirectory(LOCAL_DIR);
  const directory = test ? await mkdtemp(join(LOCAL_DIR, 't-')) : join(LOCAL_DIR, 'demo');
  await checkedDirectory(directory);
  const file = join(directory, 'local-api.mjs');
  await build({
    input: join(ROOT, 'server', 'recruitment', 'localApi.ts'), platform: 'node', external: [/^node:/, 'pg'], logLevel: 'warn',
    output: { file, format: 'esm', codeSplitting: false },
  });
  const api = await import(pathToFileURL(file).href);
  const database = await initDatabase(directory);
  let vite;
  let server;
  let timer;
  let runningTick;
  let tickProblem = false;
  let shuttingDown = false;
  const close = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    clearInterval(timer);
    if (server?.listening) await new Promise((done) => server.close(done));
    await runningTick;
    try { await vite?.close(); }
    finally { await database.close(); }
  };
  try {
    await migrate(database.pool);
    if (seed) await api.seedRecruitment(database.pool, now);
    const fake = api.createFakeProviders(fakeOptions);
    if (web) {
      vite = await createVite({
        root: ROOT, configFile: join(ROOT, 'vite.config.ts'), mode: 'recruitment-local', envDir: false, envPrefix: [],
        server: {
          // Vite 8's client opens a socket even with HMR off; tests must not share the demo's port.
          middlewareMode: true, hmr: false, ...(test ? { ws: { host: '127.0.0.1', port: 24679 } } : {}),
          fs: { strict: true, allow: [ROOT], deny: ['.env', '.env.*', '*.{crt,pem,key}', '**/.git/**', '**/.ld-hr/**', '**/.vercel/**', '**/server/**', '**/docs/**'] },
          watch: { ignored: ['**/.ld-hr/**'] },
        },
      });
    }
    let host;
    let handle;
    server = createServer((req, res) => {
      if (req.headers.host !== host || !handle) return res.writeHead(403).end('Use the sandbox loopback address.');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('X-Frame-Options', 'DENY');
      const path = (req.url ?? '').split('?')[0];
      if (path === API || path.startsWith(`${API}/`)) {
        void handle(req, res);
        return;
      }
      if (vite) return vite.middlewares(req, res);
      return res.writeHead(404).end('No local UI is running.');
    });
    server.listen(port, LOOPBACK);
    await once(server, 'listening');
    host = `${LOOPBACK}:${server.address().port}`;
    const base = `http://${host}`;
    handle = api.createRecruitmentHandler({ pool: database.pool, now, origin: base, adminEmail });
    const tick = () => api.runRecruitmentTick(database.pool, now(), fake);
    const tickInBackground = () => {
      if (shuttingDown || runningTick) return;
      runningTick = tick().then(() => { tickProblem = false; }, () => {
        if (!tickProblem) console.error('The local recruitment worker could not finish its tick. It will retry.');
        tickProblem = true;
      }).finally(() => { runningTick = undefined; });
    };
    if (tickMs > 0) {
      timer = setInterval(tickInBackground, tickMs);
      tickInBackground();
    }
    return { base, pool: database.pool, tick, close };
  } catch (error) {
    await close();
    throw error;
  }
}
