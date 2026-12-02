/**
 * Internship and new-grad lists.
 *
 * SimplifyJobs keeps one JSON file per season and updates it continuously.
 * The file is 13 MB, so it is fetched at most once an hour and kept as a slim
 * array in memory; a request never pays for it.
 */
import { fetchText } from '../core/fetch.ts';
import { clean } from '../core/normalize.ts';
import type { JobInput } from '../core/upsert.ts';
import type { Provider } from './types.ts';

const LIST_URL =
  'https://raw.githubusercontent.com/SimplifyJobs/Summer2027-Internships/dev/.github/scripts/listings.json';
const CACHE_MS = 60 * 60 * 1000;

type Listing = {
  id?: string;
  title?: string;
  company_name?: string;
  url?: string;
  locations?: string[];
  category?: string;
  date_posted?: number;
  active?: boolean;
  is_visible?: boolean;
};

/** One row, or null when the posting is closed, hidden, or unusable. */
export function mapSimplifyListing(row: Listing): JobInput | null {
  if (!row || row.active !== true || row.is_visible === false) return null;
  const url = typeof row.url === 'string' ? row.url.trim() : '';
  const title = clean(row.title, 200);
  const company = clean(row.company_name, 160);
  if (!url || !title || !company) return null;
  const locations = Array.isArray(row.locations)
    ? row.locations.filter((l) => typeof l === 'string' && l.trim())
    : [];
  const location = clean(locations.join(' · '), 160);
  return {
    provider: 'simplify2027',
    externalId: String(row.id || url),
    title,
    company,
    location,
    url,
    description: '',
    postedAt: row.date_posted ? new Date(row.date_posted * 1000).toISOString() : null,
    employmentType: 'Internship',
    department: row.category ? clean(row.category, 120) : null,
    remote: /\bremote\b|anywhere/i.test(location),
  };
}

let cache: { at: number; rows: Listing[] } | null = null;
let inflight: Promise<Listing[]> | null = null;

async function listings(): Promise<Listing[]> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.rows;
  if (!inflight) {
    inflight = (async () => {
      const text = await fetchText(LIST_URL, { timeout: 90_000 });
      const parsed = JSON.parse(text);
      if (!Array.isArray(parsed)) throw new Error('The internship list was not an array');
      // Keep only the columns this adapter reads. The raw file carries degrees,
      // sponsorship, and terms we do not store; holding them doubles the heap.
      const rows: Listing[] = parsed.map((r: any) => ({
        id: r?.id,
        title: r?.title,
        company_name: r?.company_name,
        url: r?.url,
        locations: r?.locations,
        category: r?.category,
        date_posted: r?.date_posted,
        active: r?.active,
        is_visible: r?.is_visible,
      }));
      cache = { at: Date.now(), rows };
      return rows;
    })().finally(() => {
      inflight = null;
    });
  }
  return inflight;
}

export const simplify2027: Provider = {
  id: 'simplify2027',
  label: 'Simplify · internships',
  group: 'feed',
  needsToken: false,
  note: 'Summer 2027 internship list, refreshed hourly. No key.',
  async fetch() {
    const rows = await listings();
    // The scanner's default cap is 2,000; that would drop two thirds of the
    // active list. This adapter deliberately returns up to 6,000 and lets the
    // scanner batch the writes.
    const cap = Math.max(100, Math.min(8000, Number(process.env.SIMPLIFY_MAX || 6000)));
    const seen = new Set<string>();
    const out: JobInput[] = [];
    for (const row of rows) {
      const job = mapSimplifyListing(row);
      if (!job || seen.has(job.externalId)) continue;
      seen.add(job.externalId);
      out.push(job);
    }
    out.sort((a, b) => (b.postedAt || '').localeCompare(a.postedAt || ''));
    return out.slice(0, cap);
  },
};
