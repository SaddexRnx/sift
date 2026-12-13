/**
 * Open feeds: national and community boards that publish their listings
 * without an account and without a secret key.
 *
 *   arbeitsagentur  the Bundesagentur für Arbeit, Germany's largest job
 *                   database. The header key it wants is published on its own
 *                   developer page (jobsuche.api.bund.dev), so it is not a
 *                   secret; no rate limit is documented, so the adapter keeps
 *                   its page count and detail fetches bounded.
 *   jobseveryhour   employer-direct listings as plain JSON feeds, no key, a
 *                   directory of 26k facet feeds read a rotating slice at a time.
 *   nofluffjobs     public search endpoint of the EU tech board. The listing
 *                   rows carry salary, seniority and place; bodies are not
 *                   open, so these land as listing rows and get enriched the
 *                   first time a person opens one.
 *
 * Overlap with the ATS layer is expected and welcome: the dedupe layer folds
 * proven duplicates, and the surviving row keeps every source it was seen on.
 */
import { fetchJson, sleep } from '../core/fetch.ts';
import { clean, countryFromJob, parseSalary, stripHtml } from '../core/normalize.ts';
import type { Provider } from './types.ts';

// ─── Bundesagentur für Arbeit ───────────────────────────────────────────────

const BA_BASE = 'https://rest.arbeitsagentur.de/jobboerse/jobsuche-service';
const BA_KEY = 'jobboerse-jobsuche'; // published key, not a secret

/** Jobsuche detail text, fetched for a bounded slice of each sweep. */
async function baDetail(refnr: string): Promise<string> {
  const b64 = Buffer.from(refnr, 'utf8').toString('base64');
  try {
    const res = await fetch(`${BA_BASE}/pc/v4/jobdetails/${b64}`, {
      headers: { 'X-API-Key': BA_KEY, accept: 'application/json' },
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) return '';
    const data = await res.json();
    return stripHtml(String(data?.stellenangebotsBeschreibung || ''));
  } catch {
    return '';
  }
}

export const arbeitsagentur: Provider = {
  id: 'arbeitsagentur',
  label: 'Bundesagentur für Arbeit',
  group: 'feed',
  needsToken: false,
  minGapMs: 400,
  async fetch({ limit, detailCap }) {
    // The service answers the newest postings first, so the first pages are the
    // fresh head and the budget stays small: 1M+ rows live there and no index
    // needs a full copy of a national database.
    const budget = Math.min(limit, 1500);
    const pageSize = 100;
    const pages = Math.ceil(budget / pageSize);
    const rows: any[] = [];
    const seen = new Set<string>();
    for (let page = 1; page <= pages && rows.length < budget; page++) {
      const data = await fetchJson(`${BA_BASE}/pc/v6/jobs?size=${pageSize}&page=${page}`, {
        timeout: 30_000,
        minGapMs: 450,
        headers: { 'X-API-Key': BA_KEY },
      }).catch(() => null);
      const list = data?.ergebnisliste || [];
      if (!list.length) break;
      for (const j of list) {
        const ref = String(j.referenznummer || '');
        if (!ref || seen.has(ref)) continue;
        seen.add(ref);
        rows.push(j);
      }
    }

    // Detail text for the head of the batch only. The rest land as listing
    // rows; they still dedupe, score on title, place and salary, and open fine.
    const withBody = Math.min(Math.max(detailCap || 0, 0), 120, rows.length);
    for (let i = 0; i < withBody; i++) {
      rows[i].descriptionText = await baDetail(String(rows[i].referenznummer));
      await sleep(350);
    }

    return rows.slice(0, budget).map((j: any) => {
      const place = j.stellenlokationen?.[0]?.adresse || {};
      const where = [place.ort, place.region].filter(Boolean).join(', ');
      const description = String(j.descriptionText || '');
      return {
        provider: 'arbeitsagentur',
        externalId: String(j.referenznummer),
        title: clean(j.stellenangebotsTitel, 200),
        company: clean(j.firma || 'Arbeitgeber nicht genannt', 160),
        location: clean(where || 'Deutschland', 160),
        url: `https://www.arbeitsagentur.de/jobsuche/jobdetail/${Buffer.from(String(j.referenznummer), 'utf8').toString('base64')}`,
        description,
        postedAt: j.datumErsteVeroeffentlichung || null,
        employmentType: j.arbeitszeitVollzeit ? 'Vollzeit' : j.arbeitszeitTeilzeitFlexibel || j.arbeitszeitTeilzeitAbend ? 'Teilzeit' : null,
        department: clean(j.hauptberuf, 120) || null,
        country: 'DE',
        remote: j.homeofficemoeglich === true,
      };
    });
  },
};

// ─── Jobs Every Hour ────────────────────────────────────────────────────────

type JeFeed = { name?: string; feed: string; total?: number };

export const jobseveryhour: Provider = {
  id: 'jobseveryhour',
  label: 'Jobs Every Hour',
  group: 'feed',
  needsToken: false,
  minGapMs: 250,
  async fetch({ limit }) {
    const budget = Math.min(limit, 2000);
    const byUrl = new Map<string, any>();

    const take = (rows: any[]) => {
      for (const j of rows || []) {
        const url = String(j.url || '');
        if (!url || byUrl.has(url)) continue;
        byUrl.set(url, j);
      }
    };

    // The two headline feeds are always read fresh; the 26k facet feeds rotate
    // a slice at a time, so the whole directory passes through over a week.
    for (const head of ['https://jobseveryhour.com/api/v1/latest.json', 'https://jobseveryhour.com/api/v1/remote.json']) {
      const data = await fetchJson(head, { timeout: 30_000 }).catch(() => null);
      take(data?.jobs || []);
    }

    const directory = await fetchJson<{ feeds?: JeFeed[] }>('https://jobseveryhour.com/api/v1/index.json', {
      timeout: 60_000,
    }).catch(() => null);
    const feeds = (directory?.feeds || []).filter((f) => (f.total || 0) >= 40 && /skills|categories/.test(f.feed));
    if (feeds.length) {
      const window = Math.floor(Date.now() / (6 * 60 * 60_000));
      const slice = 140;
      for (let i = 0; i < slice && byUrl.size < budget; i++) {
        const feed = feeds[(window * slice + i) % feeds.length];
        const data = await fetchJson(feed.feed, { timeout: 30_000 }).catch(() => null);
        take(data?.jobs || []);
      }
    }

    return [...byUrl.values()].slice(0, budget).map((j: any) => {
      const pay = parseSalary(String(j.salary || ''));
      return {
        provider: 'jobseveryhour',
        externalId: String(j.url),
        title: clean(j.title, 200),
        company: clean(j.company || 'Unknown employer', 160),
        location: clean(j.location || '', 160),
        url: String(j.url),
        description: '',
        postedAt: j.posted || null,
        department: clean(j.category, 120) || null,
        remote: j.remote === true,
        salaryMin: pay.min ?? null,
        salaryMax: pay.max ?? null,
        currency: pay.currency || null,
        country: countryFromJob(String(j.title || ''), String(j.location || ''), ''),
      };
    });
  },
};

// ─── NoFluffJobs ────────────────────────────────────────────────────────────

/** The search endpoint reports countries as alpha-3; the index filters on alpha-2. */
const A3_TO_A2: Record<string, string> = {
  POL: 'PL', DEU: 'DE', ESP: 'ES', FRA: 'FR', GBR: 'GB', NLD: 'NL', BEL: 'BE', CZE: 'CZ',
  SVK: 'SK', AUT: 'AT', CHE: 'CH', PRT: 'PT', ITA: 'IT', ROU: 'RO', HUN: 'HU', BGR: 'BG',
  GRC: 'GR', HRV: 'HR', SVN: 'SI', IRL: 'IE', LUX: 'LU', EST: 'EE', LVA: 'LV', LTU: 'LT',
  UKR: 'UA', MLT: 'MT', CYP: 'CY', FIN: 'FI', SWE: 'SE', DNK: 'DK', NOR: 'NO', ISL: 'IS',
  USA: 'US', CAN: 'CA', TUR: 'TR',
};

/** NFJ publishes pay per month; the index compares annual figures. */
function annualize(from: number | null, to: number | null, period: string | undefined) {
  const factor = /month/i.test(String(period)) ? 12 : /week/i.test(String(period)) ? 52 : 1;
  return { min: from != null ? Math.round(from * factor) : null, max: to != null ? Math.round(to * factor) : null };
}

export const nofluffjobs: Provider = {
  id: 'nofluffjobs',
  label: 'NoFluffJobs',
  group: 'feed',
  needsToken: false,
  minGapMs: 300,
  async fetch({ limit }) {
    const budget = Math.min(limit, 2000);
    const byId = new Map<string, any>();
    for (const currency of ['EUR', 'PLN']) {
      const data = await fetchJson(
        `https://nofluffjobs.com/api/joboffers/main?salaryCurrency=${currency}&salaryPeriod=month`,
        { timeout: 45_000 }
      ).catch(() => null);
      for (const p of data?.postings || []) {
        if (byId.has(String(p.id))) continue;
        byId.set(String(p.id), p);
        if (byId.size >= budget) break;
      }
    }

    return [...byId.values()].slice(0, budget).map((p: any) => {
      const places = (p.location?.places || []).slice(0, 3);
      const where = places.map((pl: any) => pl.city).filter(Boolean).join(', ');
      const code3 = places[0]?.country?.code || null;
      const country = code3 ? A3_TO_A2[code3.toUpperCase()] || null : null;
      const pay = annualize(p.salary?.from ?? null, p.salary?.to ?? null, p.salary?.period);
      const remote = p.location?.fullyRemote === true || p.location?.type === 'remote' || /Remote$/i.test(String(p.id));
      return {
        provider: 'nofluffjobs',
        externalId: String(p.id),
        title: clean(p.title, 200),
        company: clean(p.name, 160),
        location: clean(where || (remote ? 'Remote' : ''), 160),
        url: `https://nofluffjobs.com/job/${p.url || p.id}`,
        description: '',
        postedAt: p.posted ? new Date(Number(p.posted)).toISOString() : null,
        department: clean(p.category || p.technology, 120) || null,
        country,
        remote,
        salaryMin: pay.min,
        salaryMax: pay.max,
        currency: p.salary?.currency || null,
      };
    });
  },
};

// ─── DevITjobs UK ───────────────────────────────────────────────────────────

/** IT postings with a stated salary range, as one public JSON list. */
export function devItJob(j: any) {
  const tech = (Array.isArray(j.technologies) ? j.technologies : []).map((t: unknown) => clean(String(t), 40)).filter(Boolean);
  return {
    provider: 'devitjobs',
    externalId: String(j._id),
    title: clean(j.name, 200),
    company: clean(j.company, 160),
    location: clean([j.actualCity, 'United Kingdom'].filter(Boolean).join(', '), 160),
    url: `https://devitjobs.uk/jobs/${encodeURIComponent(j.jobUrl)}`,
    applyUrl: /^https:\/\//.test(String(j.redirectJobUrl || '')) ? j.redirectJobUrl : null,
    // The list carries no body; the technologies are what it does say.
    description: tech.length ? `Technologies: ${tech.join(', ')}` : '',
    postedAt: j.activeFrom || null,
    salaryMin: Number(j.annualSalaryFrom) || null,
    salaryMax: Number(j.annualSalaryTo) || null,
    currency: Number(j.annualSalaryFrom) ? 'GBP' : null,
    remote: j.workplace === 'remote',
  };
}

export const devitjobs: Provider = {
  id: 'devitjobs',
  label: 'DevITjobs UK',
  group: 'feed',
  needsToken: false,
  minGapMs: 500,
  async fetch({ limit }) {
    const rows = await fetchJson<any[]>('https://devitjobs.uk/api/jobsLight', { timeout: 45_000 });
    return (Array.isArray(rows) ? rows : [])
      .filter((j) => j && j._id && j.name && j.company && j.jobUrl && !j.isPaused)
      .slice(0, limit)
      .map(devItJob);
  },
};

export const OPEN_FEED_PROVIDERS: Provider[] = [arbeitsagentur, jobseveryhour, nofluffjobs, devitjobs];
