// Isolated Render reviewer preview. No credentials or database are needed to build it.
import { copyFile, mkdir, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build as bundle } from 'rolldown';
import { build as viteBuild } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = resolve(root, '.ld-hr/hosted-preview');
const staticDir = join(out, 'static');
const migrations = join(out, 'migrations');
for (const directory of [out, staticDir, migrations]) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  if (await realpath(directory) !== directory) throw new Error('Hosted build directories cannot be symlinks.');
}

await viteBuild({
  root, mode: 'recruitment-hosted', envDir: false, envPrefix: [], publicDir: false,
  build: { outDir: staticDir, emptyOutDir: true, rollupOptions: { input: join(root, 'recruitment.html') } },
});
await copyFile(join(root, 'public', 'favicon.svg'), join(staticDir, 'favicon.svg'));
await bundle({
  input: join(root, 'server', 'recruitment-preview', 'index.ts'), platform: 'node', external: [/^node:/, 'pg'], logLevel: 'warn',
  output: { file: join(out, 'server.mjs'), format: 'esm', codeSplitting: false },
});
for (const name of ['001_interviews.sql', '002_demo_auth.sql']) {
  await copyFile(join(root, 'server', 'recruitment', 'migrations', name), join(migrations, name));
}
console.log('Separate reviewer preview built locally. The public Vercel output was not changed.');
