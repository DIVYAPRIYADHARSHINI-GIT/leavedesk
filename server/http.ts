// Request and response helpers shared by the API's modules (handler.ts and emailAuth.ts).

import type { IncomingMessage, ServerResponse } from 'node:http';

const MAX_BODY_BYTES = 64 * 1024;

export type Json = Record<string, unknown>;

/** An answer with a status and an error code, e.g. 400 validation or 429 rate_limited. */
export class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  /** Extra fields for the answer, e.g. `fieldErrors` or `retryAfter` (seconds). */
  readonly extra: Json;
  constructor(status: number, code: string, message: string, extra: Json = {}) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);

export async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : (chunk as Buffer);
    size += buffer.length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, 'validation', 'The request is too large.');
    chunks.push(buffer);
  }
  if (size === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } catch {
    throw new HttpError(400, 'validation', 'The request body is not valid JSON.');
  }
}

export function send(res: ServerResponse, status: number, body?: unknown): void {
  res.statusCode = body === undefined && status === 200 ? 204 : status;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (body === undefined) {
    res.end();
    return;
  }
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

/** The value of one cookie sent with the request, or null. */
export function readCookie(req: IncomingMessage, name: string): string | null {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq !== -1 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return null;
}

/**
 * The visitor's IP address, for rate limits only (it is never stored as such). On Vercel the
 * x-real-ip and x-forwarded-for headers are set by Vercel's own proxy from the real connection, so a
 * visitor can't choose them; without a proxy (local checks) the socket address is used.
 */
export function clientIp(req: IncomingMessage): string {
  const real = req.headers['x-real-ip'];
  if (typeof real === 'string' && real.trim()) return real.trim();
  const forwarded = req.headers['x-forwarded-for'];
  const first = (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(',')[0]?.trim();
  return first || req.socket.remoteAddress || 'unknown';
}
