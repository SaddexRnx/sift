/**
 * Aggregators and national job APIs.
 *
 * These are the sources that answer "why not Indeed, Glassdoor or LinkedIn?".
 * Those three have no public job API for this use, and scraping them is what
 * gets accounts banned — their inventory also reaches you through aggregators
 * that *do* license it (Adzuna, Jooble), and through the official state APIs
 * (France Travail). Same postings, no fight with a bot wall.
 *
 * Every provider here that needs credentials declares them in `env`, so the
 * scheduler skips it with a clear reason instead of failing the sweep. Adding a
 * key is a copy-paste into `.env`, nothing else changes.
 */
import { fetchJson, mapLimit } from '../core/fetch.ts';
import { clean } from '../core/normalize.ts';
import type { JobInput } from '../core/upsert.ts';
import type { Provider } from './types.ts';

const strip = (html: unknown, max = 12_000): string =>
  clean(String(html || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' '), max);

const daysAgo = (iso: unknown): string | null => {
  const t = iso ? Date.parse(String(iso)) : NaN;
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
};

/**
 * JobTech writes Swedish wall-clock time with no zone. Read as the server's own
 * time it came out an hour or two late, so the zone is applied by name.
 */
export function stockholmTime(value: unknown): string | null {
  const text = String(value || '').trim();
  const m = /^(\d{4})-(\d\d)-(\d\d)[T ](\d\d):(\d\d)(?::(\d\d))?(?:\.\d+)?$/.exec(text);
  if (!m) return daysAgo(text);
  const wall = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
  const format = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Europe/Stockholm', hourCycle: 'h23',
    year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
  });
  const offset = (at: number) => {
    const p = Object.fromEntries(format.formatToParts(at).map((part) => [part.type, Number(part.value)]));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - at;
  };
  // Twice, so an hour next to a clock change lands on the right side of it.
  return new Date(wall - offset(wall - offset(wall))).toISOString();
}

/**
 * JobTech Dev — Sweden's public employment service, open data, no key.
 *
 * Swedish-language postings mostly, which is the point: it covers the market
 * the English-language remote feeds never see.
 */
export const jobtech: Provider = {
  id: 'jobtech',
  label: 'JobTech (Sweden)',
  group: 'feed',
  needsToken: false,
  minGapMs: 400,
  note: 'Open data from Arbetsförmedlingen. No key needed.',
  async fetch({ limit }) {
    const out: JobInput[] = [];
    const pages = Math.min(4, Math.ceil(limit / 100));
    for (let page = 0; page < pages; page++) {
      const data = await fetchJson(
        `https://jobsearch.api.jobtechdev.se/search?limit=100&offset=${page * 100}&sort=pubdate-desc`,
        { timeout: 30_000 }
      ).catch(() => null);
      const hits = (data?.hits || []) as any[];
      if (!hits.length) break;
      for (const h of hits) {
        const place = [h.workplace_address?.city, h.workplace_address?.municipality, h.workplace_address?.region]
          .filter(Boolean)
          .join(', ');
        out.push({
          provider: 'jobtech',
          externalId: String(h.id),
          title: clean(h.headline, 200),
          company: clean(h.employer?.name, 160),
          location: clean(`${place || 'Sweden'}, Sweden`, 160),
          url: h.webpage_url || h.application_details?.url || null,
          description: strip(h.description?.text),
          postedAt: stockholmTime(h.publication_date),
          employmentType: h.employment_type?.label || null,
          remote: /distans|remote/i.test(String(h.workplace_model?.label || '')),
        });
        if (out.length >= limit) break;
      }
    }
    return out;
  },
};

/**
 * France Travail — the French state employment service.
 *
 * Free credentials, ~1M offers, and the only source in this index that is
 * actually authoritative for France. Register at
 * https://francetravail.io (an app with the "Offres d'emploi v2" scope).
 */
let ftToken: { token: string; expires: number } | null = null;

async function franceTravailToken(id: string, secret: string): Promise<string> {
  if (ftToken && ftToken.expires > Date.now() + 30_000) return ftToken.token;
  const body = new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: id,
    client_secret: secret,
    scope: 'api_offresdemploiv2 oauth2',
  });
  const data = await fetchJson(
    'https://entreprise.francetravail.fr/connexion/oauth2/access_token?realm=%2Fpartenaire',
    { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: body.toString(), timeout: 25_000 }
  );
  const token = String(data?.access_token || '');
  if (!token) throw new Error('France Travail refused the credentials');
  ftToken = { token, expires: Date.now() + Number(data?.expires_in || 900) * 1000 };
  return token;
}

export const franctravail: Provider = {
  id: 'francetravail',
  label: 'France Travail',
  group: 'feed',
  needsToken: false,
  env: ['FT_CLIENT_ID', 'FT_CLIENT_SECRET'],
  minGapMs: 400,
  note: 'Official French state job board. Free key: francetravail.io → Offres d\u2019emploi v2.',
  async fetch({ limit }) {
    const id = process.env.FT_CLIENT_ID || '';
    const secret = process.env.FT_CLIENT_SECRET || '';
    const token = await franceTravailToken(id, secret);
    const out: JobInput[] = [];
    const pages = Math.min(4, Math.ceil(limit / 150));
    for (let page = 0; page < pages; page++) {
      const from = page * 150;
      const data = await fetchJson(
        `https://api.francetravail.fr/partenaire/offresdemploi/v2/offres/search?range=${from}-${from + 149}`,
        { headers: { authorization: `Bearer ${token}` }, timeout: 30_000 }
      ).catch(() => null);
      const rows = (data?.resultats || []) as any[];
      if (!rows.length) break;
      for (const j of rows) {
        const place = [j.lieuTravail?.libelle, j.lieuTravail?.commune].filter(Boolean).join(', ');
        out.push({
          provider: 'francetravail',
          externalId: String(j.id),
          title: clean(j.intitule, 200),
          company: clean(j.entreprise?.nom, 160) || 'Entreprise non précisée',
          location: clean(place || 'France', 160),
          url: j.origineOffre?.urlOrigine || `https://candidat.francetravail.fr/offres/recherche/detail/${j.id}`,
          description: strip(j.description),
          postedAt: daysAgo(j.dateCreation),
          employmentType: j.typeContratLibelle || j.natureContrat || null,
          salaryMin: j.salaire?.nombre ? Number(j.salaire.nombre) : null,
          currency: 'EUR',
          country: 'FR',
        });
        if (out.length >= limit) break;
      }
    }
    return out;
  },
};

/**
 * Adzuna — a licensed aggregator covering 16 countries.
 *
 * This is the honest answer to "add Indeed": Adzuna carries much of the same
 * inventory legally, with a free key (developer.adzuna.com). Set
 * ADZUNA_APP_ID + ADZUNA_APP_KEY, and ADZUNA_COUNTRIES (default "fr,de,gb,nl").
 */
export const adzuna: Provider = {
  id: 'adzuna',
  label: 'Adzuna',
  group: 'feed',
  needsToken: false,
  env: ['ADZUNA_APP_ID', 'ADZUNA_APP_KEY'],
  minGapMs: 500,
  note: 'Aggregator, 16 countries. Free key: developer.adzuna.com. Set ADZUNA_COUNTRIES.',
  async fetch({ limit }) {
    const appId = process.env.ADZUNA_APP_ID || '';
    const appKey = process.env.ADZUNA_APP_KEY || '';
    const countries = (process.env.ADZUNA_COUNTRIES || 'fr,de,gb,nl')
      .split(',')
      .map((c) => c.trim().toLowerCase())
      .filter(Boolean);
    const perCountry = Math.max(20, Math.ceil(limit / Math.max(1, countries.length)));
    const out: JobInput[] = [];

    await mapLimit(countries, 2, async (cc) => {
      const pages = Math.max(1, Math.ceil(Math.min(perCountry, 200) / 50));
      for (let page = 1; page <= pages; page++) {
        const url =
          `https://api.adzuna.com/v1/api/jobs/${cc}/search/${page}?` +
          new URLSearchParams({
            app_id: appId,
            app_key: appKey,
            results_per_page: '50',
            sort_by: 'date',
            content_type: 'application/json',
          }).toString();
        const data = await fetchJson(url, { timeout: 30_000 }).catch(() => null);
        const rows = (data?.results || []) as any[];
        if (!rows.length) break;
        for (const j of rows) {
          out.push({
            provider: 'adzuna',
            externalId: String(j.id),
            title: clean(j.title, 200),
            company: clean(j.company?.display_name, 160),
            location: clean(j.location?.display_name, 160),
            url: j.redirect_url || null,
            description: strip(j.description),
            postedAt: daysAgo(j.created),
            salaryMin: j.salary_min ? Math.round(Number(j.salary_min)) : null,
            salaryMax: j.salary_max ? Math.round(Number(j.salary_max)) : null,
            employmentType: j.contract_time || j.contract_type || null,
          });
        }
      }
    });
    return out.slice(0, limit);
  },
};

/**
 * Jooble — another licensed aggregator, 69 countries.
 *
 * Free key (jooble.org/api/about). Set JOOBLE_KEY; list countries in
 * JOOBLE_LOCATIONS (default "France,Germany").
 */
export const jooble: Provider = {
  id: 'jooble',
  label: 'Jooble',
  group: 'feed',
  needsToken: false,
  env: ['JOOBLE_KEY'],
  minGapMs: 600,
  note: 'Aggregator, 69 countries. Free key: jooble.org/api/about. Set JOOBLE_LOCATIONS.',
  async fetch({ limit }) {
    const key = process.env.JOOBLE_KEY || '';
    const places = (process.env.JOOBLE_LOCATIONS || 'France,Germany')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const out: JobInput[] = [];

    await mapLimit(places, 2, async (place) => {
      const data = await fetchJson(`https://jooble.org/api/${encodeURIComponent(key)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ keywords: '', location: place, page: '1' }),
        timeout: 30_000,
      }).catch(() => null);
      for (const j of ((data?.jobs || []) as any[]).slice(0, Math.ceil(limit / places.length))) {
        out.push({
          provider: 'jooble',
          externalId: String(j.id || j.link),
          title: clean(j.title, 200),
          company: clean(j.company, 160),
          location: clean(j.location || place, 160),
          url: j.link || null,
          description: strip(j.snippet),
          postedAt: daysAgo(j.updated),
          employmentType: j.type || null,
        });
      }
    });
    return out.slice(0, limit);
  },
};

export const AGGREGATOR_PROVIDERS: Provider[] = [jobtech, franctravail, adzuna, jooble];
