/**
 * A small HTTP layer. No framework, no dependencies: a route table, cookies,
 * JSON bodies, and static files with SPA fallback. Deliberately boring.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { randomBytes, createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';

export type Ctx = {
  req: IncomingMessage;
  res: ServerResponse;
  params: Record<string, string>;
  query: URLSearchParams;
  body: any;
  user: { id: number; email: string; name: string; role: string } | null;
  ip: string;
};

export type Handler = (ctx: Ctx) => Promise<unknown> | unknown;
type Route = { method: string; parts: string[]; handler: Handler };

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json',
};

export class HttpError extends Error {
  status: number;
  code?: string;
  extra?: Record<string, unknown>;
  constructor(status: number, message: string, code?: string, extra?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export const bad = (msg: string, code = 'bad_request') => new HttpError(400, msg, code);
export const unauthorized = (msg = 'Sign in first') => new HttpError(401, msg, 'unauthorized');
export const forbidden = (msg = 'Not allowed') => new HttpError(403, msg, 'forbidden');
export const notFound = (msg = 'Not found') => new HttpError(404, msg, 'not_found');

export function json(res: ServerResponse, status: number, data: unknown, req?: IncomingMessage) {
  const raw = Buffer.from(JSON.stringify(data));
  // One kind of response is large: a hand of deck cards. Over a slow link that
  // is the difference between a deck and a skeleton, so compress it when the
  // client says it can, and never pay for compression on the small ones.
  const accepts = String(req?.headers['accept-encoding'] || '');
  const body = raw.length > 8192 && /\bgzip\b/.test(accepts) ? gzipSync(raw, { level: 6 }) : raw;
  const headers: Record<string, string | number> = {
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(body.length),
    'cache-control': 'no-store',
  };
  if (body !== raw) {
    headers['content-encoding'] = 'gzip';
    headers['vary'] = 'accept-encoding';
  }
  res.writeHead(status, headers);
  res.end(body);
}

async function readBody(req: IncomingMessage): Promise<any> {
  const MAX = 12 * 1024 * 1024; // a base64 CV upload is the largest thing accepted
  const len = Number(req.headers['content-length'] || 0);
  if (len > MAX) throw new HttpError(413, 'Body too large', 'too_large');

  // Always drain the stream, even when the length header is missing. A body
  // left unread poisons the next request on the same keep-alive connection,
  // which shows up as a request that never completes.
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const c of req) {
    total += (c as Buffer).length;
    if (total > MAX) throw new HttpError(413, 'Body too large', 'too_large');
    chunks.push(c as Buffer);
  }
  if (!chunks.length) return {};
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text) return {};
  const type = String(req.headers['content-type'] || '');
  if (type.includes('application/json')) {
    try {
      return JSON.parse(text);
    } catch {
      throw bad('Malformed JSON');
    }
  }
  if (type.includes('application/x-www-form-urlencoded')) {
    return Object.fromEntries(new URLSearchParams(text));
  }
  return { _raw: text };
}

function safeDecode(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

export function parseCookies(header = ''): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const value = safeDecode(part.slice(i + 1).trim());
    if (value !== null) out[part.slice(0, i).trim()] = value;
  }
  return out;
}

export function setCookie(res: ServerResponse, name: string, value: string, opts: {
  maxAge?: number;
  secure?: boolean;
  sameSite?: 'Lax' | 'Strict' | 'None';
  path?: string;
} = {}) {
  const bits = [`${name}=${encodeURIComponent(value)}`, `Path=${opts.path || '/'}`, 'HttpOnly'];
  if (opts.maxAge !== undefined) bits.push(`Max-Age=${Math.floor(opts.maxAge)}`);
  bits.push(`SameSite=${opts.sameSite || 'Lax'}`);
  if (opts.secure) bits.push('Secure');
  const prev = res.getHeader('set-cookie');
  const arr = prev ? (Array.isArray(prev) ? prev : [String(prev)]) : [];
  res.setHeader('set-cookie', [...arr, bits.join('; ')]);
}

export function sha256(s: string) {
  return createHash('sha256').update(s).digest('hex');
}

export function randomToken(bytes = 32) {
  return randomBytes(bytes).toString('base64url');
}

const SECURITY_HEADERS: Record<string, string> = {
  'x-content-type-options': 'nosniff',
  // Same-origin only: the CV preview is an iframe on this origin. DENY also
  // blocks that legitimate frame, leaving a blank white page.
  'x-frame-options': 'SAMEORIGIN',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-xss-protection': '0',
  // The UI is a local, self-contained bundle. Keep it from loading code or
  // frames from anywhere else; inline styles are required by React's style props.
  'content-security-policy': "default-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'; object-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; frame-src 'self' blob:",
  'permissions-policy': 'camera=(), microphone=(), geolocation=(self)',
};

export function createRouter(opts: { staticDir?: string; maxBody?: number } = {}) {
  const routes: Route[] = [];
  let userResolver: ((ctx: Ctx) => Ctx["user"]) | null = null;

  function setUserResolver(fn: (ctx: Ctx) => Ctx['user']) {
    userResolver = fn;
  }

  function add(method: string, pattern: string, handler: Handler) {
    const parts = pattern.split('/').filter(Boolean);
    routes.push({ method, parts, handler });
  }

  const get = (p: string, h: Handler) => add('GET', p, h);
  const post = (p: string, h: Handler) => add('POST', p, h);
  const put = (p: string, h: Handler) => add('PUT', p, h);
  const del = (p: string, h: Handler) => add('DELETE', p, h);

  function match(method: string, pathname: string) {
    const segs = pathname.split('/').filter(Boolean);
    for (const r of routes) {
      let malformed = false;
      if (r.method !== method) continue;
      if (r.parts.length !== segs.length) continue;
      const params: Record<string, string> = {};
      let ok = true;
      for (let i = 0; i < r.parts.length; i++) {
        const p = r.parts[i];
        // A stray % is a bad address from the caller, not a server fault.
        if (p.startsWith(':')) params[p.slice(1)] = safeDecode(segs[i]) ?? (malformed = true, '');
        else if (p !== segs[i]) { ok = false; break; }
      }
      if (ok) return { handler: r.handler, params, malformed, route: '/' + r.parts.join('/') };
    }
    return null;
  }

  async function serveStatic(req: IncomingMessage, res: ServerResponse, pathname: string, root: string) {
    const safe = normalize(pathname).replace(/^(\.\.[/\\])+/, '');
    const rootPath = resolve(root);
    const file = resolve(join(root, safe));
    // Prefix checks alone treat a sibling (dist2) as inside dist.
    if (file !== rootPath && !file.startsWith(rootPath + sep)) return false;
    if (!existsSync(file) || statSync(file).isDirectory()) return false;
    const ext = extname(file).toLowerCase();
    res.writeHead(200, {
      'content-type': MIME[ext] || 'application/octet-stream',
      'cache-control': ext === '.html' || file.endsWith('preview.js') ? 'no-cache' : 'public, max-age=31536000, immutable',
    });
    createReadStream(file).pipe(res);
    return true;
  }

  const staticDir = opts.staticDir ? resolve(opts.staticDir) : '';

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const started = Date.now();
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;

    for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
    // Only where the site is served over HTTPS. One day for now: browsers cannot
    // click past a bad certificate once they have seen this.
    if (process.env.SECURE_COOKIES === 'true') res.setHeader('strict-transport-security', 'max-age=86400');
    if (pathname.startsWith('/api/')) res.setHeader('cache-control', 'no-store');

    if (req.method === 'OPTIONS') {
      // This is a same-origin app. Reflecting any Origin with credentials
      // would invite cross-site reads; only answer a caller on our own host.
      const origin = String(req.headers.origin || '');
      let sameHost = false;
      try { sameHost = !!origin && new URL(origin).host === req.headers.host; } catch { /* bad Origin */ }
      res.writeHead(204, {
        vary: 'origin',
        ...(sameHost ? {
          'access-control-allow-origin': origin,
          'access-control-allow-headers': 'content-type,authorization,x-sift',
          'access-control-allow-methods': 'GET,POST,PUT,DELETE,OPTIONS',
          'access-control-allow-credentials': 'true',
        } : {}),
      });
      return res.end();
    }

    const hit = match(req.method || 'GET', pathname);
    if (hit?.malformed) return json(res, 400, { error: 'Malformed address', code: 'bad_request' });
    if (hit) {
      let body: any = {};
      try {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          body = await readBody(req);
        }
      } catch (e) {
        const err = e as HttpError;
        return json(res, err.status || 400, { error: err.message, code: err.code });
      }
      const ctx: Ctx = {
        req,
        res,
        params: hit.params,
        query: url.searchParams,
        body,
        user: null,
        // Do not trust a client-supplied forwarding header unless a proxy is
        // explicitly configured; otherwise login throttles are trivial to evade.
        ip: (process.env.TRUST_PROXY === 'true'
          ? ((req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || '')
          : '') || req.socket.remoteAddress || '',
      };
      if (userResolver) {
        try {
          ctx.user = userResolver(ctx);
        } catch {
          ctx.user = null;
        }
      }
      // Cross-site write guard: SameSite=Lax covers most of it, this covers the rest.
      if (req.method !== 'GET' && req.headers['sec-fetch-site'] === 'cross-site') {
        return json(res, 403, { error: 'Cross-site request refused', code: 'csrf' });
      }
      const handled = Date.now();
      try {
        const out = await hit.handler(ctx);
        if (res.writableEnded) return;
        if (out === undefined) return json(res, 200, { ok: true }, req);
        return json(res, 200, out, req);
      } catch (e) {
        const err = e as HttpError;
        const status = err.status || 500;
        if (status >= 500) console.error(`[${req.method} ${pathname}]`, e);
        if (!res.writableEnded)
          json(res, status, { error: err.message || 'Server error', code: err.code || 'error', ...(err.extra || {}) });
        return;
      } finally {
        // The pattern, not the address: searches and ids stay out of the journal.
        const took = Date.now() - handled;
        if (took >= 1000) console.log(`[slow-request] ${req.method} ${hit.route} ${took}ms`);
        if (process.env.LOG_REQUESTS)
          console.log(`${req.method} ${pathname} ${res.statusCode} ${Date.now() - started}ms`);
      }
    }

    // Static + SPA fallback
    if (staticDir && (req.method === 'GET' || req.method === 'HEAD')) {
      if (await serveStatic(req, res, pathname, staticDir)) return;
      const index = join(staticDir, 'index.html');
      if (existsSync(index) && !pathname.startsWith('/api/')) {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
        createReadStream(index).pipe(res);
        return;
      }
      if (!pathname.startsWith('/api/')) {
        res.writeHead(404, { 'content-type': 'text/plain' });
        res.end('Not found. Run `npm run web:build` to build the UI.');
        return;
      }
    }
    json(res, 404, { error: 'Not found', code: 'not_found' });
  }

  return {
    get,
    post,
    put,
    delete: del,
    setUserResolver,
    listen(port: number, host?: string) {
      const server = createServer((req, res) => {
        handle(req, res).catch((e) => {
          console.error('unhandled', e);
          if (!res.writableEnded) json(res, 500, { error: 'Server error' });
        });
      });
      return new Promise<{ port: number; close: () => void }>((ok) => {
        server.listen({ port, host }, () => {
          const addr = server.address();
          const actual = typeof addr === 'object' && addr ? addr.port : port;
          ok({ port: actual, close: () => server.close() });
        });
      });
    },
  };
}
