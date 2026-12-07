// Serves .vercel/output (from `npm run build:vercel`) the way Vercel's routing does, for local checks
// of the shared-demo build without any database: the routes in config.json are applied in order,
// files come from static/, and /api is answered by a handler the caller passes in (the real API over
// an in-memory store, or one that is always down).

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { ROOT } from './harness.mjs';

export const OUTPUT = join(ROOT, '.vercel', 'output');
const STATIC = join(OUTPUT, 'static');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
};

async function staticFile(pathname) {
  const filePath = join(STATIC, normalize(decodeURIComponent(pathname)));
  if (filePath !== STATIC && !filePath.startsWith(STATIC + sep)) return null;
  try {
    return (await stat(filePath)).isFile() ? filePath : null;
  } catch {
    return null;
  }
}

/** Apply `$1`-style captures and merge query strings the way Vercel does for `dest`. */
function rewrite(dest, match, originalSearch) {
  const filled = dest.replace(/\$(\d+)/g, (_, n) => match[Number(n)] ?? '');
  const target = new URL(filled, 'http://local');
  for (const [key, value] of new URLSearchParams(originalSearch)) {
    if (!target.searchParams.has(key)) target.searchParams.append(key, value);
  }
  return target;
}

/**
 * @param {number} port
 * @param {(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => Promise<void>} api
 */
export async function startVercelOutputServer(port, api) {
  const config = JSON.parse(await readFile(join(OUTPUT, 'config.json'), 'utf8'));
  const base = `http://127.0.0.1:${port}`;
  const server = createServer(async (req, res) => {
    const original = new URL(req.url, base);
    let pathname = original.pathname;
    for (const route of config.routes) {
      if (route.handle === 'filesystem') {
        const file = await staticFile(pathname);
        if (file) {
          res.writeHead(200, { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream' });
          res.end(await readFile(file));
          return;
        }
        continue;
      }
      const match = new RegExp(route.src).exec(pathname);
      if (!match) continue;
      for (const [key, value] of Object.entries(route.headers ?? {})) res.setHeader(key, value);
      if (route.continue) continue;
      const target = rewrite(route.dest, match, original.search);
      if (target.pathname === '/api') {
        // The function sees the rewritten address, the stricter of the two cases the handler accepts.
        req.url = `${target.pathname}${target.search}`;
        await api(req, res);
        return;
      }
      pathname = target.pathname;
      const file = await staticFile(pathname);
      if (file) {
        res.writeHead(200, { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream' });
        res.end(await readFile(file));
        return;
      }
    }
    res.writeHead(404).end('not found');
  });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  return { server, base };
}
