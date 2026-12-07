// Loads the TypeScript API (server/testing.ts) for local browser checks: Rolldown, the bundler that
// ships with Vite 8, bundles it into one ES module in the git-ignored .vercel folder (the same file is
// overwritten on every run), which is then imported. No database is involved: callers pass the
// in-memory store.

import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'rolldown';
import { ROOT } from './harness.mjs';

export async function createRunner() {
  const dir = join(ROOT, '.vercel', 'local-checks');
  await mkdir(dir, { recursive: true });
  const file = join(dir, 'server-testing.mjs');
  await build({
    input: join(ROOT, 'server', 'testing.ts'),
    platform: 'node',
    external: [/^node:/, 'pg-native'],
    logLevel: 'warn',
    output: { file, format: 'esm', codeSplitting: false },
  });
  return import(`${pathToFileURL(file).href}?t=${Date.now()}`);
}
