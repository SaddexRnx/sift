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
import { statSync } from 'node:fs';
import { resolve } from 'node:path';
import { getDb, nowIso } from '../db.ts';
import { levelFor, visaOf } from './cardfacts.ts';

/** Size of the write-ahead log, for the slow-chunk log line only. */
function walBytes(): number {
  try {
    return statSync(resolve(process.env.DATA_DIR || './data', 'sift.db-wal')).size;
  } catch {
    return 0;
  }
}
import { hash as digest } from 'node:crypto';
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
  samePlace,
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
  /** The source gave the pay as a figure, so it replaces one read from the text. */
  payStated?: boolean;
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
  visa: string | null;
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
  return digest('sha1', `${provider}|${externalId}`, 'hex');
}

const DAY = 864e5;

/**
 * The same company and title on two different boards, near in time, in places
 * that can be one place. Never applied within a board: two ids there are two jobs.
 */
export function sameRole(
  a: { title: string; location: string; simhash?: string | null; posted_at?: string | null; first_seen_at?: string | null; source: string },
  b: { title: string; location: string; simhash?: string | null; posted_at?: string | null; first_seen_at?: string | null; source: string }
): boolean {
  if (a.source === b.source || normTitle(a.title) !== normTitle(b.title)) return false;
  if (!samePlace(a.location, b.location)) return false;
  const when = (x: typeof a) => Date.parse(x.posted_at || x.first_seen_at || '') || Date.now();
  if (Math.abs(when(a) - when(b)) > 30 * DAY) return false;
  return !a.simhash || !b.simhash || hamming(a.simhash, b.simhash) <= 14;
}

/** Whether two titles are close enough to trust a shared apply link. */
export function titlesAgree(a: string, b: string): boolean {
  return jaccard(titleTokens(a), titleTokens(b)) >= 0.6;
}

/**
 * Turn a provider record into the row Sift stores.
 *
 * `reuse` is the copy already on disk for this exact posting id. The simhash is
 * the expensive part (one md5 per word trigram: ~13 ms on a 4 KB ad) and it only
 * depends on the description, so when the text has not changed a sweep can hand
 * over the stored value instead of hashing the same paragraphs every six hours.
 */
export function prepare(
  input: JobInputShape,
  reuse?: { description_hash?: string | null; simhash?: string | null }
) {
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
  // A source's date in the future would sit at the top of every list until then.
  const parsed = parseDate(input.postedAt);
  const now = new Date().toISOString();
  const postedAt = parsed && parsed > now ? now : parsed;

  const descHash = descriptionHash(description);
  const reuseSim =
    reuse && reuse.description_hash === descHash && reuse.simhash !== undefined ? reuse.simhash : undefined;
  return {
    identity: jobIdentity(input.provider, input.externalId || url),
    fingerprint: fingerprint(company, title, location),
    simhash: description.length > 240 ? (reuseSim ?? simhash(description)) : null,
    title,
    company,
    company_norm: normCompany(company),
    location,
    country: input.country || countryFromJob(title, location, description || ''),
    remote: remote ? 1 : 0,
    employment_type: detectEmployment(`${title} ${description.slice(0, 600)}`, input.employmentType || undefined),
    department: input.department ? clean(input.department, 120) : null,
    seniority: levelFor(detectSeniority(title), description),
    visa: visaOf(description),
    description,
    description_hash: descHash,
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
  const slowLimit = Number(process.env.SIFT_SLOW_MS || 0);
  const startedAt = performance.now();
  let tPrepare = 0;
  let tInsert = 0;
  let tMerge = 0;
  let tBegin = 0;
  let tCommit = 0;
  let walFrom = 0;
  let walTo = 0;
  let inserted = 0;
  let merged = 0;
  let skipped = 0;
  const ids: number[] = [];

  // Only what a merge decision reads. This runs once per posting on every
  // sweep; `SELECT *` meant reading a full description (and rewriting the row
  // below) for postings that had not changed a character.
  const byIdentity = db.prepare('SELECT id, quality, last_seen_at, posted_at, salary_min, salary_max FROM jobs WHERE identity = ?');
  // The alias row plus just enough of the job row to decide the merge and to
  // reuse the stored simhash. No description is read: that is 10 KB a posting.
  const byAlias = db.prepare(
    `SELECT js.job_id AS id, j.quality, j.last_seen_at, j.posted_at, j.salary_min, j.salary_max, j.description_hash, j.simhash
       FROM job_sources js LEFT JOIN jobs j ON j.id = js.job_id
      WHERE js.provider = ? AND js.external_id = ?`
  );
  const byFp = db.prepare('SELECT * FROM jobs WHERE fingerprint = ? ORDER BY quality DESC LIMIT 6');
  // Only the columns the merge test reads. `SELECT *` pulled up to 300 full
  // descriptions (tens of MB for a big employer) for every posting written,
  // which is what made a 400-posting feed upsert take two seconds.
  const nearCandidates = db.prepare(
    `SELECT id, title, company_norm, location, simhash, source, quality, canonical_url, last_seen_at, posted_at, salary_min, salary_max
       FROM jobs WHERE company_norm = ? AND last_seen_at > ? AND simhash IS NOT NULL
      ORDER BY last_seen_at DESC LIMIT 300`
  );
  const byRole = db.prepare(
    `SELECT id, title, location, simhash, source, quality, last_seen_at, posted_at, first_seen_at, salary_min, salary_max
       FROM jobs WHERE company_norm = ? AND lower(title) = lower(?) AND source <> ? LIMIT 20`
  );
  // The apply link, followed both ways: an aggregator arriving after the
  // employer's own posting, and the employer's posting arriving after it.
  const LINKED = 'j.id, j.title, j.quality, j.last_seen_at, j.posted_at, j.salary_min, j.salary_max';
  const byApplyLink = db.prepare(
    `SELECT ${LINKED} FROM job_sources s JOIN jobs j ON j.id = s.job_id WHERE s.url = ? AND s.provider <> ? LIMIT 5`
  );
  const byLinkedFrom = db.prepare(
    `SELECT ${LINKED} FROM jobs j WHERE j.apply_url = ? AND j.apply_url <> j.canonical_url AND j.source <> ? LIMIT 5`
  );
  const insertJob = db.prepare(
    `INSERT INTO jobs (identity, fingerprint, simhash, title, company, company_norm, location, country, remote,
      employment_type, department, seniority, description, description_hash, salary_min, salary_max,
      currency, posted_at, first_seen_at, last_seen_at, canonical_url, apply_url, source, quality, visa)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
  );
  const enrich = db.prepare(
    `UPDATE jobs SET
       description = CASE WHEN ? > 0 THEN ? ELSE description END,
       description_hash = CASE WHEN ? > 0 THEN ? ELSE description_hash END,
       simhash = COALESCE(?, simhash),
       salary_min = CASE WHEN ? THEN ? ELSE COALESCE(salary_min, ?) END,
       salary_max = CASE WHEN ? THEN ? ELSE COALESCE(salary_max, ?) END,
       currency = CASE WHEN ? THEN ? ELSE COALESCE(currency, ?) END,
       location = CASE WHEN location = '' THEN ? ELSE location END,
       country = COALESCE(country, ?),
       apply_url = CASE WHEN apply_url IS NULL OR apply_url = '' THEN ? ELSE apply_url END,
       posted_at = CASE
         WHEN posted_at IS NULL THEN ?
         WHEN ? IS NOT NULL AND ? < posted_at THEN ?
         ELSE posted_at END,
       quality = MAX(quality, ?),
       visa = COALESCE(?, visa),
       last_seen_at = ?
     WHERE id = ?`
  );
  const addSource = db.prepare(
    'INSERT OR IGNORE INTO job_sources (job_id, provider, external_id, url, seen_at) VALUES (?,?,?,?,?)'
  );

  const SEEN_WRITE_WINDOW_MS = 20 * 3600_000;
  let mergeMs = 0;
  const mergeInto = (
    targetId: number,
    r: ReturnType<typeof prepare>,
    input: JobInputShape,
    existing: { quality?: number; last_seen_at?: string; posted_at?: string | null; salary_min?: number | null; salary_max?: number | null } | null
  ) => {
    const existingQuality = Number(existing?.quality || 0);
    const better = r.description.length > 400 && r.quality > existingQuality ? 1 : 0;
    // An UPDATE rewrites the whole row, description and all: 10 KB of disk for
    // a posting the board re-serves unchanged every sweep. When nothing about
    // the copy is better and the row was already stamped within the day, the
    // alias and the stamp can wait for the next sweep.
    const seenRecently =
      !!existing?.last_seen_at && Date.now() - Date.parse(existing.last_seen_at) < SEEN_WRITE_WINDOW_MS;
    const tMerge = performance.now();
    // The earliest date wins, and a real correction should not wait out the day.
    // Minutes are not worth rewriting a whole row for: the daily write takes those.
    const redated =
      !!r.posted_at &&
      (!existing?.posted_at || Date.parse(existing.posted_at) - Date.parse(r.posted_at) > 3600_000);
    const stated = input.payStated ? 1 : 0;
    const repaid = !!stated && (existing?.salary_min !== r.salary_min || existing?.salary_max !== r.salary_max);
    if (better === 0 && seenRecently && !redated && !repaid) {
      addSource.run(targetId, providerId, input.externalId || r.canonical_url, r.canonical_url, now);
      ids.push(targetId);
      merged++;
      mergeMs += performance.now() - tMerge;
      return;
    }
    enrich.run(
      better, r.description, better, r.description_hash, r.simhash,
      stated, r.salary_min, r.salary_min, stated, r.salary_max, r.salary_max, stated, r.currency, r.currency,
      r.location, r.country, r.apply_url,
      r.posted_at, r.posted_at, r.posted_at, r.posted_at,
      r.quality, r.visa, now, targetId
    );
    addSource.run(targetId, providerId, input.externalId || r.canonical_url, r.canonical_url, now);
    ids.push(targetId);
    merged++;
    mergeMs += performance.now() - tMerge;
  };

  // Keep every write transaction short. A single 2,000-posting board can
  // otherwise hold the write lock long enough to make a sign-in or a note
  // wait on SQLite. Chunks are idempotent, so a later failure keeps the
  // postings that already landed.
  for (let offset = 0; offset < inputs.length; offset += 250) {
    const chunk = inputs.slice(offset, offset + 250);
    walFrom = walBytes();
    const tB = performance.now();
    db.exec('BEGIN');
    tBegin += performance.now() - tB;
    try {
      for (const input of chunk) {
        // The alias key needs no normalisation, so look it up before prepare():
        // the row it finds is what lets prepare() skip the simhash.
        const alias = byAlias.get(providerId, input.externalId || canonicalUrl(input.url || '')) as any;
        const tPrep = performance.now();
        const r = prepare(input, alias || undefined);
        tPrepare += performance.now() - tPrep;
        if (!r.title || !r.company || !r.canonical_url) {
          skipped++;
          continue;
        }
  
        // 1. Exact same posting seen before (same board, same id).
        if (alias) {
          mergeInto(Number(alias.id), r, input, alias);
          continue;
        }
  
        // 2. Same identity but the alias row is missing (e.g. first run after an import).
        const same = byIdentity.get(r.identity) as any;
        if (same) {
          mergeInto(Number(same.id), r, input, same);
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
  
        // 5. Another board, same role, one of them only saying "Remote".
        if (!target) {
          const incoming = { ...r, source: providerId, first_seen_at: now };
          target = (byRole.all(r.company_norm, r.title, providerId) as any[]).find((cand) => sameRole(cand, incoming)) || null;
        }

        // 6. One board links to the other.
        if (!target) {
          const linked = [
            ...(r.apply_url !== r.canonical_url ? (byApplyLink.all(r.apply_url, providerId) as any[]) : []),
            ...(byLinkedFrom.all(r.canonical_url, providerId) as any[]),
          ];
          target = linked.find((cand) => titlesAgree(cand.title, r.title)) || null;
        }

        if (target) {
          mergeInto(Number(target.id), r, input, target);
          continue;
        }
  
        const tIns = performance.now();
        const info = insertJob.run(
          r.identity, r.fingerprint, r.simhash, r.title, r.company, r.company_norm, r.location, r.country,
          r.remote, r.employment_type, r.department, r.seniority, r.description, r.description_hash,
          r.salary_min, r.salary_max, r.currency, r.posted_at, now, now, r.canonical_url, r.apply_url,
          providerId, r.quality, r.visa
        );
        const id = Number(info.lastInsertRowid);
        addSource.run(id, providerId, input.externalId || r.canonical_url, r.canonical_url, now);
        tInsert += performance.now() - tIns;
        ids.push(id);
        inserted++;
      }
      const tC = performance.now();
      db.exec('COMMIT');
      tCommit += performance.now() - tC;
      walTo = walBytes();
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }

  const totalMs = performance.now() - startedAt;
  if (slowLimit && totalMs >= slowLimit) {
    console.log(
      `[slow] upsertMany ${providerId} ${inputs.length} rows ${totalMs.toFixed(0)}ms ` +
        `(prepare ${tPrepare.toFixed(0)} insert ${tInsert.toFixed(0)} merge ${mergeMs.toFixed(0)} ` +
        `begin ${tBegin.toFixed(0)} commit ${tCommit.toFixed(0)} wal ${((walTo - walFrom) / 1048576).toFixed(1)}MB)`
    );
  }
  return { inserted, merged, skipped, ids };
}

export function sourceCount(jobId: number): number {
  const row = getDb().prepare('SELECT COUNT(*) AS n FROM job_sources WHERE job_id = ?').get(jobId) as any;
  return Number(row?.n || 0);
}
