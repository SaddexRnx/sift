/**
 * Fetching an address a person typed.
 *
 * The server sits on networks its users do not: loopback, the VPS's private
 * subnet, a tailnet, the cloud's metadata service. A careers URL or a model
 * address must not become a way to read any of them. The check runs on the
 * address the socket actually connects to, and again on every redirect.
 */
import { lookup } from 'node:dns';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP } from 'node:net';
import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib';

/** Never reachable, not even for the owner: link-local carries cloud metadata. */
const NEVER = new BlockList();
NEVER.addSubnet('0.0.0.0', 8, 'ipv4');
NEVER.addSubnet('169.254.0.0', 16, 'ipv4');
NEVER.addSubnet('224.0.0.0', 4, 'ipv4');
NEVER.addSubnet('240.0.0.0', 4, 'ipv4');
NEVER.addAddress('::', 'ipv6');
NEVER.addSubnet('fe80::', 10, 'ipv6');
NEVER.addSubnet('ff00::', 8, 'ipv6');
NEVER.addAddress('fd00:ec2::254', 'ipv6');

/** The owner's own machines: fine for their local model, closed to members. */
const PRIVATE = new BlockList();
PRIVATE.addSubnet('10.0.0.0', 8, 'ipv4');
PRIVATE.addSubnet('100.64.0.0', 10, 'ipv4'); // Tailscale and carrier NAT
PRIVATE.addSubnet('127.0.0.0', 8, 'ipv4');
PRIVATE.addSubnet('172.16.0.0', 12, 'ipv4');
PRIVATE.addSubnet('192.0.0.0', 24, 'ipv4');
PRIVATE.addSubnet('192.168.0.0', 16, 'ipv4');
PRIVATE.addSubnet('198.18.0.0', 15, 'ipv4');
PRIVATE.addAddress('::1', 'ipv6');
PRIVATE.addSubnet('fc00::', 7, 'ipv6'); // includes Tailscale's fd7a:115c:a1e0::/48
PRIVATE.addSubnet('64:ff9b::', 96, 'ipv6'); // NAT64 wraps any IPv4 address

export function blockedAddress(ip: string, allowPrivate = false): boolean {
  const family = isIP(ip);
  if (!family) return true;
  const type = family === 4 ? 'ipv4' : 'ipv6';
  // BlockList matches an IPv4-mapped IPv6 address against the IPv4 rules.
  return NEVER.check(ip, type) || (!allowPrivate && PRIVATE.check(ip, type));
}

export class BlockedAddressError extends Error {
  constructor() {
    super('that address is not allowed');
    this.name = 'BlockedAddressError';
  }
}

export type SafeFetchOpts = {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeout?: number;
  maxBytes?: number;
  /** Only for addresses the instance owner configured. */
  allowPrivate?: boolean;
};

const MAX_REDIRECTS = 5;

export async function safeFetch(input: string | URL, opts: SafeFetchOpts = {}): Promise<Response> {
  const method = (opts.method || 'GET').toUpperCase();
  const signal = AbortSignal.timeout(opts.timeout ?? 20_000);
  const headers: Record<string, string> = { 'accept-encoding': 'gzip, deflate, br', ...(opts.headers || {}) };
  let url = new URL(input);

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const res = await send(url, method, headers, opts, signal);
    const status = res.statusCode || 0;
    const location = res.headers.location;
    // A POST carries a body and often a key; it is never replayed elsewhere.
    if (location && [301, 302, 303, 307, 308].includes(status) && (method === 'GET' || method === 'HEAD')) {
      res.destroy();
      const next = new URL(location, url);
      if (next.host !== url.host) delete headers.authorization;
      url = next;
      continue;
    }
    return toResponse(res, url, method, opts.maxBytes ?? 10 * 1024 * 1024);
  }
  throw new Error('Too many redirects');
}

function send(
  url: URL,
  method: string,
  headers: Record<string, string>,
  opts: SafeFetchOpts,
  signal: AbortSignal
): Promise<IncomingMessage> {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new BlockedAddressError();
  const allowPrivate = !!opts.allowPrivate;
  // A literal IP never goes through the lookup hook, so check it here.
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) && blockedAddress(host, allowPrivate)) throw new BlockedAddressError();

  const guarded = (hostname: string, options: any, callback: (...args: any[]) => void) => {
    lookup(hostname, { ...options, all: true }, (err, list: any) => {
      if (err) return callback(err);
      if (!list.length || list.some((a: any) => blockedAddress(a.address, allowPrivate))) {
        return callback(new BlockedAddressError());
      }
      if (options?.all) return callback(null, list);
      callback(null, list[0].address, list[0].family);
    });
  };

  return new Promise((resolve, reject) => {
    const request = url.protocol === 'https:' ? httpsRequest : httpRequest;
    const req = request(url, { method, headers, signal, lookup: guarded as any, agent: false }, resolve);
    req.on('error', reject);
    req.end(opts.body);
  });
}

async function toResponse(res: IncomingMessage, url: URL, method: string, maxBytes: number): Promise<Response> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of res) {
    total += (chunk as Buffer).length;
    if (total > maxBytes) {
      res.destroy();
      throw new Error('Response too large');
    }
    chunks.push(chunk as Buffer);
  }
  let body = Buffer.concat(chunks);
  const encoding = String(res.headers['content-encoding'] || '').toLowerCase();
  if (body.length) {
    const limit = { maxOutputLength: maxBytes };
    if (encoding === 'gzip') body = gunzipSync(body, limit);
    else if (encoding === 'deflate') body = inflateSync(body, limit);
    else if (encoding === 'br') body = brotliDecompressSync(body, limit);
  }
  const headers = new Headers();
  for (const [key, value] of Object.entries(res.headers)) {
    if (value === undefined || key === 'content-encoding' || key === 'content-length') continue;
    for (const v of Array.isArray(value) ? value : [value]) headers.append(key, v);
  }
  const status = res.statusCode || 502;
  const empty = method === 'HEAD' || [204, 205, 304].includes(status);
  const out = new Response(empty ? null : body, { status, headers });
  Object.defineProperty(out, 'url', { value: url.href });
  return out;
}
