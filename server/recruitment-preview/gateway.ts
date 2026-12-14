import { createHash, timingSafeEqual } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname } from 'node:path';
import { RECRUITMENT_API } from '../../src/lib/recruitmentTypes';

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.webp': 'image/webp',
};

async function loadAssets(dir: URL) {
  const files = new Map<string, Buffer>();
  for (const name of ['recruitment.html', 'favicon.svg']) files.set(`/${name}`, await readFile(new URL(name, dir)));
  const folder = new URL('assets/', dir);
  for (const name of await readdir(folder)) {
    if (/^[A-Za-z0-9_.-]+$/.test(name) && CONTENT_TYPES[extname(name)]) files.set(`/assets/${name}`, await readFile(new URL(name, folder)));
  }
  return files;
}

const digest = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest();

interface PreviewGatewayOptions {
  origin: string;
  reviewerKey: string;
  staticDir: URL;
  api: (req: IncomingMessage, res: ServerResponse) => Promise<void>;
}

/** Verify a separate reviewer credential before serving any content, including JS/assets and the API. */
export async function createPreviewGateway({ origin, reviewerKey, staticDir, api }: PreviewGatewayOptions) {
  const files = await loadAssets(staticDir);
  const expected = digest(`reviewer:${reviewerKey}`);
  const address = new URL(origin);
  const exactOrigin = address.origin;
  const html = files.get('/recruitment.html')?.toString('utf8') ?? '';
  // The static entry has a small theme bootstrap. Allow exactly its hash instead of permitting all inline scripts.
  const scripts = Array.from(html.matchAll(/<script>([\s\S]*?)<\/script>/g), ([, text]) => `'sha256-${digest(text).toString('base64')}'`);
  const csp = [`default-src 'self'`, `script-src 'self' ${scripts.join(' ')}`.trim(), `style-src 'self' 'unsafe-inline'`,
    `img-src 'self' data:`, `connect-src 'self'`, `object-src 'none'`, `base-uri 'none'`, `frame-ancestors 'none'`, `form-action 'self'`].join('; ');

  return async function previewGateway(req: IncomingMessage, res: ServerResponse) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', csp);

    if (req.headers.host !== address.host || (address.protocol === 'https:' && req.headers['x-forwarded-proto'] !== 'https')) {
      res.writeHead(403).end('Use only the verified HTTPS preview address.');
      return;
    }
    const auth = /^Basic ([A-Za-z0-9+/]{16,256}={0,2})$/i.exec(req.headers.authorization ?? '')?.[1];
    if (!auth || !timingSafeEqual(expected, digest(Buffer.from(auth, 'base64')))) {
      res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="LeaveDesk hosted HR preview", charset="UTF-8"', 'Content-Type': 'text/plain; charset=utf-8' }).end('Reviewer sign-in is required.');
      return;
    }
    let url: URL;
    try { url = new URL(req.url ?? '/', exactOrigin); }
    catch { res.writeHead(400).end('Invalid preview request.'); return; }
    if (url.origin !== exactOrigin) { res.writeHead(403).end('Cross-origin URLs are not allowed.'); return; }
    const path = url.pathname;
    if (path === RECRUITMENT_API || path.startsWith(`${RECRUITMENT_API}/`)) {
      await api(req, res);
      return;
    }
    const filePath = path === '/' ? '/recruitment.html' : path;
    const file = files.get(filePath);
    if (!file || (req.method !== 'GET' && req.method !== 'HEAD')) { res.writeHead(404).end('Not found.'); return; }
    res.writeHead(200, { 'Content-Type': CONTENT_TYPES[extname(filePath)], 'Content-Length': file.byteLength });
    res.end(req.method === 'HEAD' ? undefined : file);
  };
}
