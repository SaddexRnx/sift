/**
 * Scholarships, fellowships and funded programmes.
 *
 * These are read from five public WordPress feeds, mapped to one row each, and
 * kept in their own table: a scholarship has a deadline, not a start date, and
 * must never enter the scored job feed. The feeds publish ten items at a time;
 * rows accumulate across sweeps and are refreshed twice a day.
 */
import { getDb, setting, setSetting, nowIso } from '../db.ts';
import { fetchText, parseFeed } from './fetch.ts';
import { clean, decodeEntities, stripHtml } from './normalize.ts';

export type OpportunityFeed = { id: string; label: string; url: string };

export const OPPORTUNITY_FEEDS: OpportunityFeed[] = [
  { id: 'scholars4dev', label: 'Scholars4Dev', url: 'https://www.scholars4dev.com/feed/' },
  { id: 'scholarshipscorner', label: 'Scholarships Corner', url: 'https://scholarshipscorner.website/feed/' },
  { id: 'opportunitiescircle', label: 'Opportunities Circle', url: 'https://opportunitiescircle.com/feed/' },
  { id: 'opportunitiesforafricans', label: 'Opportunities for Africans', url: 'https://opportunitiesforafricans.com/feed/' },
  { id: 'opportunitydesk', label: 'Opportunity Desk', url: 'https://opportunitydesk.org/feed/' },
  // opportunitiesforyouth.org refuses non-browser clients with 403; it is
  // deliberately absent rather than left failing on every sweep.
];

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
  may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8,
  sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};

const monthNumber = (name: string): number | null => MONTHS[name.toLowerCase().replace(/\.$/, '')] || null;

function isoDate(year: number, month: number, day: number): string | null {
  if (year < 2020 || year > 2035 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  return d.toISOString().slice(0, 10);
}

/**
 * A deadline only counts when the sentence names it. Feeds are full of dates
 * that are programme starts, intake years, or the date an article was written;
 * guessing from a bare date puts the wrong stamp on a card.
 */
export function parseDeadline(text: string): string | null {
  if (!text) return null;
  const flat = decodeEntities(text)
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#8211;|&#8212;|&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .slice(0, 1400);
  const cue = '(?:application deadline|closing date|applications? close|apply by|deadline|due date)';

  let m = new RegExp(cue + '[^0-9]{0,30}(\\d{4})-(\\d{2})-(\\d{2})', 'i').exec(flat);
  if (m) return isoDate(+m[1], +m[2], +m[3]);

  m = new RegExp(cue + '[^A-Za-z]{0,12}([A-Za-z]{3,9})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})', 'i').exec(flat);
  if (m) {
    const month = monthNumber(m[1]);
    if (month) return isoDate(+m[3], month, +m[2]);
  }

  m = new RegExp(cue + '[^0-9]{0,12}(\\d{1,2})(?:st|nd|rd|th)?\\s+([A-Za-z]{3,9})\\.?,?\\s+(\\d{4})', 'i').exec(flat);
  if (m) {
    const month = monthNumber(m[2]);
    if (month) return isoDate(+m[3], month, +m[1]);
  }

  m = new RegExp(cue + '[^0-9]{0,12}(\\d{1,2})[/.](\\d{1,2})[/.](\\d{4})', 'i').exec(flat);
  if (m) {
    const a = +m[1];
    const b = +m[2];
    // Day-first until the first number cannot be a day.
    return a > 12 ? isoDate(+m[3], b, a) : isoDate(+m[3], a, b);
  }
  return null;
}

export function levelFrom(text: string): string | null {
  const t = (text || '').toLowerCase();
  if (/\b(phd|doctoral|doctorate)\b/.test(t)) return 'PhD';
  if (/\b(postdoc|post-doc|fellowship)\b/.test(t)) return 'Fellowship';
  if (/\b(master|msc|mba|postgraduate)\b/.test(t)) return 'Master';
  if (/\b(bachelor|undergraduate|bsc)\b/.test(t)) return 'Bachelor';
  return null;
}

function identityOf(url: string): string | null {
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol)) return null;
    u.hash = '';
    for (const key of [...u.searchParams.keys()]) {
      if (/^(utm_|fbclid|gclid)/i.test(key)) u.searchParams.delete(key);
    }
    const path = u.pathname.replace(/\/+$/, '') || '/';
    return (u.host.toLowerCase() + path + (u.search || '')).slice(0, 500);
  } catch {
    return null;
  }
}

type FeedItem = { title: string; link: string; description: string; date?: string };

/** One feed item, or null when it cannot stand as a card. */
export function mapOpportunity(feed: OpportunityFeed, item: FeedItem): Record<string, any> | null {
  const url = typeof item.link === 'string' ? item.link.trim() : '';
  const identity = identityOf(url);
  const title = clean(decodeEntities(item.title || ''), 240);
  if (!identity || !title || title.length < 8) return null;
  const summary = clean(stripHtml(decodeEntities(item.description || '')), 700);
  const posted = item.date && !Number.isNaN(Date.parse(item.date)) ? new Date(item.date).toISOString() : null;
  return {
    identity,
    kind: 'scholarship',
    title,
    org: null,
    url,
    summary,
    deadline: parseDeadline(title + '. ' + summary),
    level: levelFrom(title + ' ' + summary),
    country: null,
    source: feed.id,
    posted_at: posted,
    first_seen_at: nowIso(),
    last_seen_at: nowIso(),
  };
}

export type IngestResult = { found: number; inserted: number; updated: number; failed: string[] };

export async function ingestOpportunities(): Promise<IngestResult> {
  const db = getDb();
  const seen = db.prepare('SELECT id FROM opportunities WHERE identity = ?');
  const upsert = db.prepare(
    `INSERT INTO opportunities (identity, kind, title, org, url, summary, deadline, level, country, source, posted_at, first_seen_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(identity) DO UPDATE SET
       title = excluded.title, summary = excluded.summary, deadline = excluded.deadline,
       level = excluded.level, posted_at = excluded.posted_at, last_seen_at = excluded.last_seen_at`,
  );
  const result: IngestResult = { found: 0, inserted: 0, updated: 0, failed: [] };

  // The five hosts are independent; a slow one must not hold the other four.
  const settled = await Promise.allSettled(
    OPPORTUNITY_FEEDS.map(async (feed) => {
      const xml = await fetchText(feed.url, { timeout: 25_000 });
      return { feed, items: parseFeed(xml) };
    }),
  );

  db.exec('BEGIN');
  try {
    for (let i = 0; i < settled.length; i++) {
      const res = settled[i];
      if (res.status === 'rejected') {
        result.failed.push(OPPORTUNITY_FEEDS[i].id);
        continue;
      }
      for (const item of res.value.items) {
        const row = mapOpportunity(res.value.feed, item);
        if (!row) continue;
        const exists = seen.get(row.identity);
        upsert.run(
          row.identity, row.kind, row.title, row.org, row.url, row.summary, row.deadline,
          row.level, row.country, row.source, row.posted_at, row.first_seen_at, row.last_seen_at,
        );
        result.found++;
        if (exists) result.updated++;
        else result.inserted++;
      }
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  setSetting('opportunities_at', nowIso());
  return result;
}

/** Refresh at most twice a day; the sweep calls this, a page request never does. */
export async function ingestOpportunitiesIfStale(hours = 12): Promise<IngestResult | null> {
  const last = setting('opportunities_at');
  if (last && Date.now() - Date.parse(last) < hours * 3600_000) return null;
  return ingestOpportunities();
}
