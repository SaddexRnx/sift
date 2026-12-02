/**
 * Internship and new-grad lists.
 *
 * SimplifyJobs keeps one JSON file per list and updates it continuously. Each
 * file is 12–13 MB, so it is fetched at most once an hour and kept as a slim
 * array in memory; a request never pays for it.
 */
import { fetchText } from '../core/fetch.ts';
import { clean } from '../core/normalize.ts';
import type { JobInput } from '../core/upsert.ts';
import type { Provider } from './types.ts';

const INTERN_URL =
  'https://raw.githubusercontent.com/SimplifyJobs/Summer2027-Internships/dev/.github/scripts/listings.json';
const NEWGRAD_URL =
  'https://raw.githubusercontent.com/SimplifyJobs/New-Grad-Positions/dev/.github/scripts/listings.json';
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
export function mapSimplifyListing(
  row: Listing,
  provider = 'simplify2027',
  employmentType: string | null = 'Internship',
): JobInput | null {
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
    provider,
    externalId: String(row.id || url),
    title,
    company,
    location,
    url,
    description: '',
    postedAt: row.date_posted ? new Date(row.date_posted * 1000).toISOString() : null,
    employmentType,
    department: row.category ? clean(row.category, 120) : null,
    remote: /\bremote\b|anywhere/i.test(location),
  };
}

const caches = new Map<string, { at: number; rows: Listing[] }>();
const inflight = new Map<string, Promise<Listing[]>>();

async function listings(url: string): Promise<Listing[]> {
  const cached = caches.get(url);
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.rows;
  let pending = inflight.get(url);
  if (!pending) {
    pending = (async () => {
      const text = await fetchText(url, { timeout: 90_000 });
      const parsed = JSON.parse(text);
      if (!Array.isArray(parsed)) throw new Error('The Simplify list was not an array');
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
      caches.set(url, { at: Date.now(), rows });
      return rows;
    })().finally(() => {
      inflight.delete(url);
    });
    inflight.set(url, pending);
  }
  return pending;
}

function listProvider(
  id: string,
  label: string,
  url: string,
  employmentType: string | null,
  note: string,
): Provider {
  return {
    id,
    label,
    group: 'feed',
    needsToken: false,
    note,
    async fetch() {
      const rows = await listings(url);
      // The scanner's default cap is 2,000; that would drop part of each list.
      const cap = Math.max(100, Math.min(8000, Number(process.env.SIMPLIFY_MAX || 6000)));
      const seen = new Set<string>();
      const out: JobInput[] = [];
      for (const row of rows) {
        const job = mapSimplifyListing(row, id, employmentType);
        if (!job || seen.has(job.externalId)) continue;
        seen.add(job.externalId);
        out.push(job);
      }
      out.sort((a, b) => (b.postedAt || '').localeCompare(a.postedAt || ''));
      return out.slice(0, cap);
    },
  };
}

export const simplify2027 = listProvider(
  'simplify2027',
  'Simplify · internships',
  INTERN_URL,
  'Internship',
  'Summer 2027 internship list, refreshed hourly. No key.',
);

export const simplifyNewGrad = listProvider(
  'simplifynewgrad',
  'Simplify · new grad',
  NEWGRAD_URL,
  null,
  'New-grad and early-career list, refreshed hourly. No key.',
);
