// Vercel build for the shared demo (run by Vercel as `npm run build:vercel`, see vercel.json).
//
// It writes .vercel/output in Vercel's Build Output API format (v3), which Vercel deploys as is:
//   static/                  the app, built with VITE_API_BASE_URL=/api and VITE_SHARED_DEMO=true
//   functions/api.func/      one Node.js function: server/api.ts bundled with pg into index.mjs
//   config.json              routes: /api/* -> the function, files, then index.html for app routes
//
// The plain `npm run build` is unchanged: a static, browser-only build in dist/ (the tests use it).
// No new packages: the function is bundled with Rolldown, the bundler that ships with Vite 8.
// Only .vercel/output is replaced; the rest of .vercel (the CLI's project link) is left alone.

import { spawnSync } from 'node:child_process';
import { cp, mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OUT = join(ROOT, '.vercel', 'output');
const STATIC_DIR = join(OUT, 'static');
const FUNC_DIR = join(OUT, 'functions', 'api.func');
const DIST_SHARED = join(ROOT, 'dist-shared');

/** Node.js version of the function (an LTS line Vercel supports for functions). */
const FUNCTION_RUNTIME = 'nodejs24.x';
/** Tokyo, next to the Supabase project (ap-northeast-1). Hobby allows one region. */
const FUNCTION_REGION = 'hnd1';

function run(command, args, env = {}) {
  const result = spawnSync(command, args, { cwd: ROOT, stdio: 'inherit', env: { ...process.env, ...env } });
  if (result.status !== 0) {
    console.error(`\n${command} ${args.join(' ')} failed (exit ${result.status ?? result.signal}).`);
    process.exit(1);
  }
}

const bin = (name) => join(ROOT, 'node_modules', '.bin', name);

// 1. Type-check everything (app, configs and server), as `npm run build` does.
run(bin('tsc'), ['-b']);

// 2. The app, pointed at the API on the same site.
run(bin('vite'), ['build', '--outDir', DIST_SHARED, '--emptyOutDir'], { VITE_API_BASE_URL: '/api', VITE_SHARED_DEMO: 'true' });

// 3. Fresh output folder.
await rm(OUT, { recursive: true, force: true });
await mkdir(FUNC_DIR, { recursive: true });
await cp(DIST_SHARED, STATIC_DIR, { recursive: true });
await rm(DIST_SHARED, { recursive: true, force: true });

// 4. The API function: one self-contained ES module (pg included; Node built-ins stay external).
await build({
  input: join(ROOT, 'server', 'api.ts'),
  platform: 'node',
  // pg-native is an optional add-on that pg only loads when asked to; it is not installed.
  external: [/^node:/, 'pg-native'],
  logLevel: 'warn',
  output: {
    file: join(FUNC_DIR, 'index.mjs'),
    format: 'esm',
    codeSplitting: false,
    // pg is CommonJS and calls require() for Node built-ins (net, tls, …). On the node platform
    // Rolldown backs those calls with module.createRequire, so the ES module works as is.
  },
});

await writeFile(
  join(FUNC_DIR, '.vc-config.json'),
  `${JSON.stringify(
    {
      runtime: FUNCTION_RUNTIME,
      handler: 'index.mjs',
      launcherType: 'Nodejs',
      shouldAddHelpers: false,
      supportsResponseStreaming: false,
      regions: [FUNCTION_REGION],
      maxDuration: 30,
    },
    null,
    2,
  )}\n`,
);
await writeFile(join(FUNC_DIR, 'package.json'), `${JSON.stringify({ type: 'module' }, null, 2)}\n`);

// 5. Routing. Every /api address goes to the one function; the sub-path is also passed as
// ?__path=… in case the function sees the rewritten address rather than the original one (the
// handler accepts both). Hashed files in /assets are cached for a year. Every other unknown path
// is an app route, answered with index.html, so reloading /approvals works.
await writeFile(
  join(OUT, 'config.json'),
  `${JSON.stringify(
    {
      version: 3,
      routes: [
        { src: '^/assets/(.*)$', headers: { 'Cache-Control': 'public, max-age=31536000, immutable' }, continue: true },
        { src: '^/api/?$', dest: '/api' },
        { src: '^/api/(.*)$', dest: '/api?__path=$1' },
        { handle: 'filesystem' },
        { src: '^/(.*)$', dest: '/index.html' },
      ],
    },
    null,
    2,
  )}\n`,
);

async function size(dir) {
  let total = 0;
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    total += entry.isDirectory() ? await size(path) : (await stat(path)).size;
  }
  return total;
}

const kb = (bytes) => `${(bytes / 1024).toFixed(0)} KB`;
console.log(`\n.vercel/output ready: static ${kb(await size(STATIC_DIR))}, api function ${kb(await size(FUNC_DIR))} (${FUNCTION_RUNTIME}, ${FUNCTION_REGION}).`);
