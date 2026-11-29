/**
 * Writing postings: normalise → identify → merge or insert.
 *
 * The hard part is not fetching, it is deciding what counts as "the same job".
 * Two mistakes are possible and they cost differently:
 *
 *   • Too loose  → one row per source. The feed fills with the same role three
 *                  times and the user stops trusting it.
 *   • Too strict → one row per title+city. A company hiring five backend
 *                  engineers in Berlin silently loses four of them.
 *
 * Sift uses a two-key identity:
 *
 *   identity    = provider + that board's own posting id. Never merged away.
 *                 This is what guarantees a board's 636 postings stay 636.
 *   fingerprint = company + normalised title + city. The *group key* used to
 *                 look for the same role carried by a different board.
 *
 * A cross-board match only merges when the bodies agree (simhash distance and
 * title overlap). Same-board matches never merge unless the posting id is
 * identical — two reqs on one board are two jobs, full stop.
 */
import { getDb, nowIso } from '../db.ts';
import { createHash } from 'node:crypto';
import {
  canonicalUrl,
  clean,
  countryFromJob,
  descriptionHash,
  detectEmployment,
  detectRemote,
  detectSeniority,
  fingerprint,
  hamming,
  normCompany,
  normLocation,
  normTitle,
  parseDate,
  parseSalary,
  qualityScore,
  simhash,
  stripHtml,
} from './normalize.ts';

export type JobInputShape = {
  provider: string;
  externalId: string;
  title: string;
  company: string;
  location?: string;
  url: string;
  applyUrl?: string;
  description?: string;
  postedAt?: string | null;
  salaryMin?: number | null;
  salaryMax?: number | null;
  currency?: string | null;
  employmentType?: string | null;
  department?: string | null;
  country?: string | null;
  remote?: boolean | null;
  raw?: unknown;
};
export type { JobInputShape as JobInput };

export type JobRow = {
  id: number;
  identity: string;
  fingerprint: string;
  title: string;
  company: string;
  company_norm: string;
  location: string;
  country: string | null;
  remote: number;
  employment_type: string | null;
  department: string | null;
  seniority: string | null;
  description: string;
  salary_min: number | null;
  salary_max: number | null;
  currency: string | null;
  posted_at: string | null;
  first_seen_at: string;
  last_seen_at: string;
  canonical_url: string;
  apply_url: string | null;
  source: string;
  quality: number;
  liveness: string;
  simhash: string | null;
};

const NEAR_HAMMING = 10;
const NEAR_WINDOW_DAYS = 75;

function titleTokens(title: string): Set<string> {
  return new Set(normTitle(title).split(/\s+/).filter((w) => w.length > 2));
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

export function jobIdentity(provider: string, externalId: string): string {
  return createHash('sha1').update(`${provider}|${externalId}`).digest('hex');
}

export function prepare(input: JobInputShape) {
  const title = clean(input.title, 220);
  const company = clean(input.company, 160);
  const location = clean(input.location, 160);
  const description = input.description ? stripHtml(input.description).slice(0, 40_000) : '';
  const url = canonicalUrl(input.url || '');
  const applyUrl = input.applyUrl ? canonicalUrl(input.applyUrl) : url;

  const salaryFromText = parseSalary(`${input.description || ''}`.slice(0, 3000));
  const salaryMin = input.salaryMin ?? salaryFromText.min ?? null;
  const salaryMax = input.salaryMax ?? salaryFromText.max ?? null;
  const currency = input.currency || salaryFromText.currency || null;

  const remote =
    input.remote === true ? true : input.remote === false ? false : detectRemote(location, description);
  const postedAt = parseDate(input.postedAt);

  return {
    identity: jobIdentity(input.provider, input.externalId || url),
    fingerprint: fingerprint(company, title, location),
    simhash: description.length > 240 ? simhash(description) : null,
    title,
    company,
    company_norm: normCompany(company),
    location,
    country: input.country || countryFromJob(title, location, description || ''),
    remote: remote ? 1 : 0,
    employment_type: detectEmployment(`${title} ${description.slice(0, 600)}`, input.employmentType || undefined),
    department: input.department ? clean(input.department, 120) : null,
    seniority: detectSeniority(title),
    description,
    description_hash: descriptionHash(description),
    salary_min: salaryMin,
    salary_max: salaryMax,
    currency,
    posted_at: postedAt,
    canonical_url: url,
    apply_url: applyUrl,
    quality: qualityScore({
      description,
      salary_min: salaryMin,
      location,
      apply_url: applyUrl,
      posted_at: postedAt,
      employment_type: input.employmentType,
    }),
  };
}

type MergeDecision = { merge: boolean; reason: string };

function canMerge(existing: any, incoming: ReturnType<typeof prepare>, providerId: string): MergeDecision {
  const sameProvider = existing.source === providerId;
  if (existing.company_norm !== incoming.company_norm) return { merge: false, reason: 'different company' };

  const tj = jaccard(titleTokens(existing.title), titleTokens(incoming.title));
  if (existing.simhash && incoming.simhash) {
    const d = hamming(existing.simhash, incoming.simhash);
    // Two reqs on one board are two jobs — unless the bodies are practically
    // identical, which is what a repost looks like.
    if (sameProvider) {
      return d <= 4 && tj >= 0.6
        ? { merge: true, reason: `repost on the same board (${d})` }
        : { merge: false, reason: 'same board, different posting id' };
    }
    if (d <= NEAR_HAMMING && tj >= 0.5) return { merge: true, reason: `near-identical body (${d})` };
    return { merge: false, reason: `different body (${d}), title overlap ${tj.toFixed(2)}` };
  }
  // Neither side carries a body (some boards publish a listing row only).
  // Same company, same title, same place with two ids is the same posting seen
  // twice: nothing distinguishes them, so keep the older row.
  const noBody = !existing.simhash && !incoming.simhash;
  if (noBody && tj >= 0.9 && normLocation(existing.location) === normLocation(incoming.location))
    return { merge: true, reason: 'identical listing, no body either side' };
  if (sameProvider) return { merge: false, reason: 'same board, different posting id' };
  // One side has no body: only merge when the titles really are the same role.
  if (tj >= 0.7) return { merge: true, reason: 'same title, one side without a body' };
  return { merge: false, reason: 'insufficient evidence' };
}

export function upsertMany(
  inputs: JobInputShape[],
  providerId: string
): { inserted: number; merged: number; skipped: number; ids: number[] } {
  const db = getDb();
  const now = nowIso();
  let inserted = 0;
  let merged = 0;
  let skipped = 0;
  const ids: number[] = [];

  const byIdentity = db.prepare('SELECT * FROM jobs WHERE identity = ?');
  const byAlias = db.prepare('SELECT job_id FROM job_sources WHERE provider = ? AND external_id = ?');
  const byFp = db.prepare('SELECT * FROM jobs WHERE fingerprint = ? ORDER BY quality DESC LIMIT 6');
  const nearCandidates = db.prepare(
    `SELECT * FROM jobs WHERE company_norm = ? AND last_seen_at > ? AND simhash IS NOT NULL
      ORDER BY last_seen_at DESC LIMIT 300`
  );
  const insertJob = db.prepare(
    `INSERT INTO jobs (identity, fingerprint, simhash, title, company, company_norm, location, country, remote,
      employment_type, department, seniority, description, description_hash, salary_min, salary_max,
      currency, posted_at, first_seen_at, last_seen_at, canonical_url, apply_url, source, quality)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
  );
  const enrich = db.prepare(
    `UPDATE jobs SET
       description = CASE WHEN ? > 0 THEN ? ELSE description END,
       description_hash = CASE WHEN ? > 0 THEN ? ELSE description_hash END,
       simhash = COALESCE(?, simhash),
       salary_min = COALESCE(salary_min, ?),
       salary_max = COALESCE(salary_max, ?),
       currency = COALESCE(currency, ?),
       location = CASE WHEN location = '' THEN ? ELSE location END,
       country = COALESCE(country, ?),
       apply_url = CASE WHEN apply_url IS NULL OR apply_url = '' THEN ? ELSE apply_url END,
       posted_at = CASE
         WHEN posted_at IS NULL THEN ?
         WHEN ? IS NOT NULL AND ? < posted_at THEN ?
         ELSE posted_at END,
       quality = MAX(quality, ?),
       last_seen_at = ?
     WHERE id = ?`
  );
  const addSource = db.prepare(
    'INSERT OR IGNORE INTO job_sources (job_id, provider, external_id, url, seen_at) VALUES (?,?,?,?,?)'
  );

  const mergeInto = (targetId: number, r: ReturnType<typeof prepare>, input: JobInputShape, existingQuality: number) => {
    const better = r.description.length > 400 && r.quality > existingQuality ? 1 : 0;
    enrich.run(
      better, r.description, better, r.description_hash, r.simhash,
      r.salary_min, r.salary_max, r.currency, r.location, r.country, r.apply_url,
      r.posted_at, r.posted_at, r.posted_at, r.posted_at,
      r.quality, now, targetId
    );
    addSource.run(targetId, providerId, input.externalId || r.canonical_url, r.canonical_url, now);
    ids.push(targetId);
    merged++;
  };

  // Keep every write transaction short. A single 2,000-posting board can
  // otherwise hold the write lock long enough to make a sign-in or a note
  // wait on SQLite. Chunks are idempotent, so a later failure keeps the
  // postings that already landed.
  for (let offset = 0; offset < inputs.length; offset += 250) {
    const chunk = inputs.slice(offset, offset + 250);
    db.exec('BEGIN');
    try {
      for (const input of chunk) {
        const r = prepare(input);
        if (!r.title || !r.company || !r.canonical_url) {
          skipped++;
          continue;
        }
  
        // 1. Exact same posting seen before (same board, same id).
        const alias = byAlias.get(providerId, input.externalId || r.canonical_url) as any;
        if (alias) {
          const row = byIdentity.get(r.identity) as any;
          mergeInto(Number(alias.job_id), r, input, Number(row?.quality || 0));
          continue;
        }
  
        // 2. Same identity but the alias row is missing (e.g. first run after an import).
        const same = byIdentity.get(r.identity) as any;
        if (same) {
          mergeInto(Number(same.id), r, input, Number(same.quality || 0));
          continue;
        }
  
        // 3. Same role, different board.
        const fpCandidates = byFp.all(r.fingerprint) as any[];
        let target: any = null;
        for (const cand of fpCandidates) {
          if (canMerge(cand, r, providerId).merge) {
            target = cand;
            break;
          }
        }
  
        // 4. Retitled by the same company (title changed between boards).
        if (!target && r.simhash) {
          const since = new Date(Date.now() - NEAR_WINDOW_DAYS * 864e5).toISOString();
          for (const cand of nearCandidates.all(r.company_norm, since) as any[]) {
            if (cand.simhash && hamming(r.simhash, cand.simhash) <= 6) {
              if (canMerge(cand, r, providerId).merge) {
                target = cand;
                break;
              }
            }
          }
        }
  
        if (target) {
          mergeInto(Number(target.id), r, input, Number(target.quality || 0));
          continue;
        }
  
        const info = insertJob.run(
          r.identity, r.fingerprint, r.simhash, r.title, r.company, r.company_norm, r.location, r.country,
          r.remote, r.employment_type, r.department, r.seniority, r.description, r.description_hash,
          r.salary_min, r.salary_max, r.currency, r.posted_at, now, now, r.canonical_url, r.apply_url,
          providerId, r.quality
        );
        const id = Number(info.lastInsertRowid);
        addSource.run(id, providerId, input.externalId || r.canonical_url, r.canonical_url, now);
        ids.push(id);
        inserted++;
      }
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }

  return { inserted, merged, skipped, ids };
}

export function sourceCount(jobId: number): number {
  const row = getDb().prepare('SELECT COUNT(*) AS n FROM job_sources WHERE job_id = ?').get(jobId) as any;
  return Number(row?.n || 0);
}
