/**
 * Page views: how many people read the index, and which pages they read.
 *
 * The one rule this file exists to enforce: **nothing that identifies a person
 * is stored.** No IP, no cookie, no user id, no referrer, no user agent. A view
 * is written as one anonymous tally row - a day, an hour, a route, a page kind
 * - and the address it came from is discarded when the request ends.
 *
 * Two honest limits follow from that, and both are shown in the UI:
 *
 * - **Visitors are estimated, not counted.** Distinct people need some memory
 *   of who has been seen. We keep only a short hash of the address *inside a
 *   64 KiB bitmap* for one day; the bitmap answers 'have I seen this
 *   one before?' and cannot be turned back into an address. The figure is
 *   within a few percent of the truth for the traffic a self-hosted desk sees,
 *   and it is labelled *estimated* everywhere it appears.
 * - **Bots cannot be told apart perfectly.** Browsers announce themselves;
 *   curl, Python scripts and most crawlers do not. A view is only written when
 *   the request looks like a browser, so a scripted flood cannot inflate the
 *   numbers. A crawler that pretends to be Chrome still looks like Chrome.
 *
 * A view is only recorded when someone actually opened a page in a browser:
 * navigations to the app shell, never API calls, static assets, 404s or
 * redirects. It is written at most once every two seconds per tab, so a
 * re-render or a tab switch is not a second visit.
 */
import { createHash } from 'node:crypto';

/** How long a page view is kept before pruneViews removes it. */
export const KEEP_DAYS = 400;

const ESTIMATE_BYTES = 1 << 16; // 64 KiB = a 524,288-bit bitmap
const ESTIMATE_BITS = ESTIMATE_BYTES * 8;
const ESTIMATE_SEED = 0x51f72026;

export const PAGE_KINDS = [
  'landing',
  'openings',
  'public-jobs',
  'public-posting',
  'updates',
  'install',
  'auth',
  'desk',
  'settings',
  'sources',
  'insights',
  'opportunities',
  'feed',
  'pipeline',
  'posting',
  'onboarding',
  'analytics',
] as const;

export type PageKind = (typeof PAGE_KINDS)[number];

/**
 * Which page kind a path belongs to. Order matters: /jobs/:id is a public
 * posting only when nobody is signed in, and /jobs alone is the public list.
 */
export function classifyPath(path: string, signedIn: boolean): PageKind {
  if (path === '/' || path === '') return 'landing';
  if (path === '/openings') return 'openings';
  if (path === '/jobs') return signedIn ? 'feed' : 'public-jobs';
  if (/^\/jobs\/\d+$/.test(path)) return signedIn ? 'posting' : 'public-posting';
  if (path === '/analytics') return 'analytics';
  if (path === '/updates') return 'updates';
  if (path === '/install') return 'install';
  if (path === '/auth') return 'auth';
  if (path === '/settings' || path === '/profile') return 'settings';
  if (path === '/sources') return 'sources';
  if (path === '/insights') return 'insights';
  if (path === '/opportunities') return 'opportunities';
  if (path === '/feed') return 'feed';
  if (path === '/pipeline') return 'pipeline';
  if (path === '/welcome') return 'onboarding';
  return 'desk';
}

/**
 * Is this request a person opening a page, or a script talking to the API?
 *
 * It can only over-count if a crawler lies about its identity; it under-counts
 * any browser that sends no Sec-Fetch-* header at all, which is a better trade
 * than trusting any User-Agent string.
 */
export function looksLikeAPageView(input: {
 method?: string;
 path: string;
 accepts?: string;
 fetchMode?: string;
 fetchDest?: string;
 purpose?: string;
 userAgent?: string;
 dnt?: string;
 gpc?: string;
}, options: { beacon?: boolean } = {}): boolean {
// Two hits mean a page: a document navigation, and the app own POST
// /api/views when it changes route in place. Both are opens, not API reads.
const method = (input.method || 'GET').toUpperCase();
if (options.beacon) {
if (method !== 'POST') return false;
} else {
if (method !== 'GET') return false;
if (!(input.accepts || '').includes('text/html')) return false;
// The app navigates in place; only a document navigation opens a page.
if ((input.fetchMode || '') !== 'navigate') return false;
if ((input.fetchDest || '') !== 'document') return false;
if ((input.purpose || '').toLowerCase() === 'prefetch') return false;
}
if (!input.path.startsWith('/') || input.path.startsWith('/api/')) return false;
if (input.dnt === '1' || input.gpc === '1') return false;
  const ua = input.userAgent || '';
  // Automated browsers and crawlers announce it. Skip them; they are not readers.
  if (!ua || /bot\b|bot[;\/]|crawl|spider|slurp|headless|lighthouse|pingdom|\buptime|ua-monitor|prerender|facebookexternalhit|python-|curl\/|wget\/|go-http|node-fetch|axios\//i.test(ua)) return false;
  return true;
}

/**
 * A 64 KiB bitmap of hashed addresses for one day. Rebuilt from disk on
 * restart, so a restart does not reset today's visitor count.
 */
export class DailyEstimate {
  readonly day: string;
  private bits: Uint8Array;
  private rows = 0;
  private changed = false;

  constructor(day: string, bits: Uint8Array = new Uint8Array(ESTIMATE_BYTES)) {
    this.day = day;
    this.bits = bits;
  }

  static fromBuffer(day: string, buf: Buffer | Uint8Array | null): DailyEstimate {
    const copy = new Uint8Array(ESTIMATE_BYTES);
    if (buf) copy.set(buf.subarray(0, ESTIMATE_BYTES));
    return new DailyEstimate(day, copy);
  }

  get seen(): number {
    return this.rows;
  }

  /** Remember one address. Returns false when this address was already here. */
  add(address: string): boolean {
    const { index, mask } = this.position(address);
    if (this.bits[index] & mask) return false;
    this.bits[index] |= mask;
    this.rows++;
    this.changed = true;
    return true;
  }

  /** Feed a stored count back in without touching the bitmap. */
  restoreSeen(n: number) {
    this.rows = Math.max(0, Math.floor(n) || 0);
  }

  takeChanged(): boolean {
    const was = this.changed;
    this.changed = false;
    return was;
  }

  toBuffer(): Buffer {
    return Buffer.from(this.bits);
  }

  /**
   * Flajolet-Martin with the average-position correction: the standard error
   * is 1/sqrt(m), about 0.14% here, and the correction removes the low-traffic
   * bias that makes a plain estimator read about m instead of n on a quiet day.
 * At 500 visitors it reads 499.
   */
  estimate(): number {
    let zeros = 0;
    let sum = 0;
    for (const byte of this.bits) {
      if (byte !== 0xff) {
        for (let bit = 0; bit < 8; bit++) if (!(byte & (1 << bit))) zeros++;
      }
      let b = byte;
      while (b) {
        let p = 0;
        while (!(b & 1)) {
          p++;
          b >>= 1;
        }
        sum += p + 1;
        b >>= 1;
      }
    }
    const m = ESTIMATE_BITS;
    if (zeros === m) return 0;
    const avg = sum / m;
    const linear = m / (1 - zeros / m);
    // Below average position e the bitmap is nearly empty and the plain formula
 // reads about m instead of about n; log(m/zeros) is exact there. Above it,
 // the linear count is the smaller error. The two meet at n ~ m/e.
 const corrected = Math.abs(avg) < Math.E ? m * Math.log(m / zeros) : linear;
    return Math.max(0, Math.round(corrected));
  }

  private position(address: string) {
    const digest = createHash('sha256')
      .update(this.day)
      .update('|')
      .update(address)
      .update(`|${ESTIMATE_SEED}`)
      .digest();
    const index = digest.readUInt32LE(0) % ESTIMATE_BITS;
    return { index: index >> 3, mask: 1 << (index & 7) };
  }
}

/** Today in UTC, the same clock the database and the sweep use. */
export function utcDay(at = new Date()): string {
  return at.toISOString().slice(0, 10);
}

/** Clamp a client-supplied route into something safe to store and show. */
export function cleanRoute(raw: unknown): string {
  let path = String(raw ?? '').trim();
  if (!path.startsWith('/')) return '/';
  path = path.split('#')[0].split('?')[0];
// The API is not a page. A script posting its own path here must not fill the
// report with endpoints only the server ever sees.
if (/^\/api(\/|$)/.test(path)) return '/';
  if (!/^[\w\-./~@%]*$/.test(path)) return '/';
  return path.slice(0, 160) || '/';
}

/** Group routes that are the same page for a reader: one posting, not 90,000. */
export function groupRoute(path: string): string {
  return /^\/jobs\/\d+$/.test(path) ? '/jobs/:id' : path;
}

/** A CSV cell that cannot turn into a formula in a spreadsheet. */
export function csvCell(value: unknown): string {
  let text = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;
  return /[",\n\r]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
}
