/**
 * Re-derive fields that a normaliser fix changes, without a full re-crawl.
 *
 * `node server/src/cli.ts repair` walks the corpus and recomputes salaries,
 * remote flags, countries and quality from the stored text. Cheap enough to
 * run on every upgrade; safe to run twice.
 */
import { DatabaseSync } from 'node:sqlite';
import { resolve } from 'node:path';
import { parseSalary, detectRemote, countryFromJob, qualityScore, fingerprint } from './normalize.ts';

export function repairDerived(dbPath?: string) {
  const path = dbPath || resolve(process.env.DATA_DIR || './data', 'sift.db');
  const db = new DatabaseSync(path);

  const rows = db
    .prepare('SELECT id, company, title, location, description, salary_min, salary_max, remote, country, fingerprint FROM jobs')
    .all() as any[];
  const update = db.prepare(
    `UPDATE jobs SET salary_min = ?, salary_max = ?, currency = COALESCE(currency, ?),
       remote = ?, country = COALESCE(?, country), quality = ?, fingerprint = ? WHERE id = ?`
  );
  let changed = 0;
  db.exec('BEGIN');
  try {
    for (const r of rows) {
      const s = parseSalary(r.description || '');
      const remote = detectRemote(r.location || '', r.description || '') ? 1 : 0;
      const country = countryFromJob(r.title || '', r.location || '', r.description || '');
      const quality = qualityScore({
        description: r.description,
        salary_min: s.min ?? null,
        location: r.location,
        apply_url: 'x',
        posted_at: '2024-01-01',
        employment_type: 'x',
      });
      const fp = fingerprint(r.company, r.title, r.location || '');
      // A derived country replaces a bad one (223 "San Francisco, CA" rows were
      // stored as Canada); an empty derivation keeps whatever the source said.
      if (s.min !== r.salary_min || remote !== r.remote || country !== r.country || fp !== r.fingerprint) {
        update.run(s.min ?? null, s.max ?? null, s.currency ?? null, remote, country, quality, fp, r.id);
        changed++;
      }
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  db.close();
  return { scanned: rows.length, changed };
}

/**
 * Merge postings that are the same job, after the fact.
 *
 * The insert-time rules keep new duplicates out; this cleans up everything
 * that was already in the index before those rules existed, or that arrived
 * while a board was mid-repost. Two rows fold when they share a fingerprint
 * and their bodies are near-identical. The survivor is the richer row; the
 * loser's sources and its per-user state move across before it is deleted.
 */
export function dedupeCorpus(dbPath?: string) {
  const { hamming } = require_ham();
  const path = dbPath || resolve(process.env.DATA_DIR || './data', 'sift.db');
  const db = new DatabaseSync(path);

  const rows = db
    .prepare('SELECT id, fingerprint, simhash, title, location, quality, description FROM jobs ORDER BY fingerprint, quality DESC')
    .all() as any[];

  const groups = new Map<string, any[]>();
  for (const r of rows) {
    const list = groups.get(r.fingerprint) || [];
    list.push(r);
    groups.set(r.fingerprint, list);
  }

  const moveSources = db.prepare('INSERT OR IGNORE INTO job_sources (job_id, provider, external_id, url, seen_at) SELECT ?, provider, external_id, url, seen_at FROM job_sources WHERE job_id = ?');
  const moveUserJobs = db.prepare('INSERT OR IGNORE INTO user_jobs (user_id, job_id, state, score, score_json, note, updated_at) SELECT user_id, ?, state, score, score_json, note, updated_at FROM user_jobs WHERE job_id = ?');
  const dropSources = db.prepare('DELETE FROM job_sources WHERE job_id = ?');
  const dropUserJobs = db.prepare('DELETE FROM user_jobs WHERE job_id = ?');
  const dropJob = db.prepare('DELETE FROM jobs WHERE id = ?');

  let merged = 0;
  db.exec('BEGIN');
  try {
    for (const list of groups.values()) {
      if (list.length < 2) continue;
      const kept: any[] = [];
      for (const cand of list) {
        // Two listing-only rows with the same company, title and place are the
        // same posting seen twice — there is no body to tell them apart.
        const target = kept.find((k) => {
          if (k.simhash && cand.simhash)
            return hamming(k.simhash, cand.simhash) <= 4 && titleOverlap(k.title, cand.title) >= 0.6;
          if (!k.simhash && !cand.simhash)
            return (
              titleOverlap(k.title, cand.title) >= 0.9 &&
              String(k.location || '').toLowerCase() === String(cand.location || '').toLowerCase()
            );
          return false;
        });
        if (!target) {
          kept.push(cand);
          continue;
        }
        moveSources.run(target.id, cand.id);
        moveUserJobs.run(target.id, cand.id);
        dropSources.run(cand.id);
        dropUserJobs.run(cand.id);
        dropJob.run(cand.id);
        merged++;
      }
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  db.close();
  return { merged, scanned: rows.length };
}

function titleOverlap(a: string, b: string): number {
  const norm = (s: string) =>
    new Set(
      s
        .toLowerCase()
        .replace(/[^\p{L}\p{N}+#.\s]/gu, ' ')
        .split(/\s+/)
        .filter((w) => w.length > 2)
    );
  const A = norm(a);
  const B = norm(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  return inter / (A.size + B.size - inter);
}

function require_ham() {
  // Imported lazily to keep the module's top-level imports minimal.
  return { hamming: hammingLocal };
}

function hammingLocal(a: string, b: string): number {
  if (!a || !b || a.length !== b.length) return 64;
  let d = 0;
  for (let i = 0; i < a.length; i++) {
    let x = parseInt(a[i], 16) ^ parseInt(b[i], 16);
    while (x) { d += x & 1; x >>= 1; }
  }
  return d;
}
