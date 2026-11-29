/**
 * Outbound HTTP with the manners the sources expect: an honest UA, a hard
 * timeout, bounded retries that respect 429/Retry-After, a per-host cap so a
 * 40-company Greenhouse sweep cannot get the instance blocked, and a small
 * response cache so a re-scan within minutes is free.
 */

const UA =
  process.env.CRAWLER_UA ||
  'Sift/0.1 (self-hosted job index; +https://github.com/sift-jobs/sift)';

const DEFAULT_TIMEOUT = 20_000;
const MAX_RETRIES = 2;

type CacheEntry = { at: number; body: string };
const cache = new Map<string, CacheEntry>();
const CACHE_TTL = 5 * 60_000;
const CACHE_MAX = 400;

const hostQueues = new Map<string, Promise<unknown>>();
const hostLast = new Map<string, number>();

async function politeDelay(host: string, minGap: number) {
  const prev = hostLast.get(host) || 0;
  const wait = prev + minGap - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  hostLast.set(host, Date.now());
}

export class FetchError extends Error {
  status: number;
  body: string;
  constructor(status: number, body: string, url: string) {
    super(`HTTP ${status} for ${url}`);
    this.status = status;
    this.body = body.slice(0, 400);
  }
}

export type FetchOpts = {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeout?: number;
  retries?: number;
  cache?: boolean;
  minGapMs?: number;
  accept?: string;
};

export async function fetchText(url: string, opts: FetchOpts = {}): Promise<string> {
  const useCache = opts.cache !== false && (opts.method || 'GET') === 'GET';
  if (useCache) {
    const hit = cache.get(url);
    if (hit && Date.now() - hit.at < CACHE_TTL) return hit.body;
  }
  let host = 'unknown';
  try {
    host = new URL(url).host;
  } catch {
    throw new Error(`Not a URL: ${url}`);
  }

  // Serialise per host; the gap is per request, not per provider.
  const prev = hostQueues.get(host) || Promise.resolve();
  let release: () => void = () => {};
  hostQueues.set(host, new Promise<void>((r) => (release = r)));
  await prev;
  try {
    await politeDelay(host, opts.minGapMs ?? 120);
    const res = await requestWithRetry(url, opts);
    if (useCache) {
      if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string);
      cache.set(url, { at: Date.now(), body: res });
    }
    return res;
  } finally {
    release();
  }
}

async function requestWithRetry(url: string, opts: FetchOpts): Promise<string> {
  const retries = opts.retries ?? MAX_RETRIES;
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), opts.timeout ?? DEFAULT_TIMEOUT);
    try {
      const res = await fetch(url, {
        method: opts.method || 'GET',
        headers: {
          'user-agent': UA,
          accept: opts.accept || 'application/json, text/plain, */*',
          'accept-language': 'en-US,en;q=0.9',
          ...(opts.body ? { 'content-type': 'application/json' } : {}),
          ...(opts.headers || {}),
        },
        body: opts.body,
        signal: ctrl.signal,
        redirect: 'follow',
      });
      if (res.status === 429 || res.status === 503) {
        const retryAfter = Number(res.headers.get('retry-after') || 0);
        if (attempt < retries) {
          await sleep(retryAfter ? Math.min(retryAfter * 1000, 8000) : 1200 * (attempt + 1));
          continue;
        }
      }
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        lastErr = new FetchError(res.status, text, url);
        if (res.status >= 500 && attempt < retries) {
          await sleep(700 * (attempt + 1));
          continue;
        }
        throw lastErr;
      }
      return await res.text();
    } catch (e: any) {
      lastErr = e;
      if (e?.name === 'AbortError' && attempt < retries) {
        await sleep(400);
        continue;
      }
      if (attempt >= retries) throw e;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

export async function fetchJson<T = any>(url: string, opts: FetchOpts = {}): Promise<T> {
  const text = await fetchText(url, { ...opts, accept: opts.accept || 'application/json' });
  try {
    return JSON.parse(text) as T;
  } catch {
    // Some endpoints prefix JSON with BOM or a guard line.
    const start = text.indexOf('{');
    const alt = text.indexOf('[');
    const at = start === -1 ? alt : alt === -1 ? start : Math.min(start, alt);
    if (at > 0) return JSON.parse(text.slice(at)) as T;
    throw new Error(`Expected JSON from ${url}, got ${text.slice(0, 80)}`);
  }
}

export async function fetchJsonPost<T = any>(url: string, payload: unknown, opts: FetchOpts = {}): Promise<T> {
  const text = await fetchText(url, { ...opts, method: 'POST', body: JSON.stringify(payload) });
  return JSON.parse(text) as T;
}

export function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

/** rss/atom → items. Small and forgiving, no XML dependency. */
export function parseFeed(xml: string): Array<{ title: string; link: string; description: string; date?: string; author?: string }> {
  const blocks = xml.match(/<(item|entry)[\s>][\s\S]*?<\/\1>/gi) || [];
  const pick = (block: string, tag: string): string => {
    const m =
      block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i')) ||
      block.match(new RegExp(`<${tag}[^>]*href=["']([^"']+)["'][^>]*/?>`, 'i'));
    if (!m) return '';
    let v = m[1] || '';
    v = v.replace(/^<!\[CDATA\[/, '').replace(/\]\]>$/, '');
    return v.trim();
  };
  return blocks.map((b) => ({
    title: pick(b, 'title'),
    link: pick(b, 'link') || pick(b, 'id'),
    description: pick(b, 'description') || pick(b, 'summary') || pick(b, 'content:encoded') || pick(b, 'content'),
    date: pick(b, 'pubDate') || pick(b, 'published') || pick(b, 'updated') || pick(b, 'dc:date') || undefined,
    author: pick(b, 'author') || pick(b, 'dc:creator') || undefined,
  }));
}

/** Run tasks with a concurrency cap, preserving result order. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length || 1) }, async () => {
    while (true) {
      const i = next++;
      if (i >= items.length) return;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}
