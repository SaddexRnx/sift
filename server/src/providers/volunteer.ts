/**
 * VolunteerConnector — the structured volunteer lane (Canada).
 *
 * The API pages six results at a time and ignores limit/per_page, so a full
 * read is ~86 small requests. That is cached for a day; a warm sweep makes
 * zero requests.
 */
import { fetchJson } from '../core/fetch.ts';
import { clean, stripHtml } from '../core/normalize.ts';
import type { JobInput } from '../core/upsert.ts';
import type { Provider } from './types.ts';

const START = 'https://volunteerconnector.org/api/search/?cc=64';
const CACHE_MS = 24 * 60 * 60 * 1000;
const PAGE_GAP_MS = 250;
const MAX_PAGES = 120;

type Row = {
  id?: number;
  url?: string;
  title?: string;
  description?: string;
  remote_or_online?: boolean;
  organization?: { name?: string };
  activities?: string[] | string;
};

export function mapVolunteer(row: Row): JobInput | null {
  if (!row) return null;
  const title = clean(row.title, 200);
  const url = typeof row.url === 'string' ? row.url.trim() : '';
  if (!title || !url) return null;
  return {
    provider: 'volunteerconnector',
    externalId: String(row.id || url),
    title,
    company: clean(row.organization?.name, 160) || 'VolunteerConnector',
    // The feed is Canada-only and carries no city column; the organisation
    // profile holds the address, and chasing 515 profiles is not worth it.
    location: 'Canada',
    url,
    description: stripHtml(row.description || ''),
    postedAt: null,
    employmentType: 'Volunteer',
    department: Array.isArray(row.activities)
      ? clean(row.activities.join(' · '), 120)
      : typeof row.activities === 'string'
        ? clean(row.activities, 120)
        : null,
    remote: row.remote_or_online === true,
  };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let cache: { at: number; rows: Row[] } | null = null;
let inflight: Promise<Row[]> | null = null;

async function listings(): Promise<Row[]> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.rows;
  if (!inflight) {
    inflight = (async () => {
      const rows: Row[] = [];
      let url: string | null = START;
      for (let page = 0; url && page < MAX_PAGES; page++) {
        if (page) await sleep(PAGE_GAP_MS);
        const data = (await fetchJson(url, { timeout: 25_000 })) as any;
        const batch = Array.isArray(data?.results) ? (data.results as Row[]) : [];
        if (!batch.length) break;
        rows.push(...batch);
        url = typeof data?.next === 'string' ? data.next : null;
      }
      cache = { at: Date.now(), rows };
      return rows;
    })().finally(() => {
      inflight = null;
    });
  }
  return inflight;
}

export const volunteerconnector: Provider = {
  id: 'volunteerconnector',
  label: 'VolunteerConnector',
  group: 'feed',
  needsToken: false,
  minGapMs: PAGE_GAP_MS,
  note: 'Canadian volunteer listings; JSON, no key, cached for a day.',
  async fetch({ limit }) {
    const rows = await listings();
    return rows
      .map(mapVolunteer)
      .filter((job): job is JobInput => job !== null)
      .slice(0, Math.min(limit, 2000));
  },
};
