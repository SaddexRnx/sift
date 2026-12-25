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
import { sameRole, titlesAgree } from './upsert.ts';
import { levelFor, visaOf } from './cardfacts.ts';
import { ATS_IDS } from '../providers/index.ts';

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
 * Fold postings that two boards both carry and that are already in the index.
 *
 * Safe to run beside the live server: it reads no descriptions, commits a few
 * rows at a time, and pauses between. Run it between sweeps. What it removes is
 * recorded in job_merges, so old links keep working.
 */
export async function dedupeCorpus(opts: { dbPath?: string; dryRun?: boolean; batch?: number } = {}) {
  const path = opts.dbPath || resolve(process.env.DATA_DIR || './data', 'sift.db');
  const db = new DatabaseSync(path, opts.dryRun ? { readOnly: true } : {});
  db.exec('PRAGMA busy_timeout = 30000; PRAGMA foreign_keys = ON;');

  const merges = new Map<number, number>();
  const final = (id: number) => {
    while (merges.has(id)) id = merges.get(id)!;
    return id;
  };

  // 1. Same company and title on different boards.
  const groups = db
    .prepare('SELECT company_norm, lower(title) AS t FROM jobs GROUP BY company_norm, lower(title) HAVING COUNT(DISTINCT source) > 1')
    .all() as any[];
  const members = db.prepare(
    'SELECT id, title, location, simhash, source, quality, posted_at, first_seen_at FROM jobs WHERE company_norm = ? AND lower(title) = ?'
  );
  for (const group of groups) {
    const rows = members.all(group.company_norm, group.t) as any[];
    // The employer's own board first, then the fuller copy.
    rows.sort((x, y) => Number(ATS_IDS.has(y.source)) - Number(ATS_IDS.has(x.source)) || y.quality - x.quality || x.id - y.id);
    const kept: any[] = [];
    for (const row of rows) {
      const target = kept.find((k) => !k.taken.has(row.source) && sameRole(k, row));
      if (!target) {
        kept.push({ ...row, taken: new Set([row.source]) });
        continue;
      }
      // One posting per board folds into a survivor: two on one board are two jobs.
      target.taken.add(row.source);
      merges.set(Number(row.id), Number(target.id));
    }
  }
  const byRole = merges.size;

  // 2. An apply link that is another board's posting.
  const links = db
    .prepare(
      `SELECT a.id AS loser, a.title AS from_title, b.id AS winner, b.title AS to_title
         FROM jobs a JOIN job_sources s ON s.url = a.apply_url JOIN jobs b ON b.id = s.job_id
        WHERE a.apply_url <> a.canonical_url AND b.id <> a.id AND s.provider <> a.source`
    )
    .all() as any[];
  for (const link of links) {
    const loser = Number(link.loser);
    const winner = final(Number(link.winner));
    if (merges.has(loser) || winner === loser || !titlesAgree(link.from_title, link.to_title)) continue;
    merges.set(loser, winner);
  }

  const result = { groups: groups.length, byRole, byLink: merges.size - byRole, merged: merges.size };
  if (opts.dryRun) {
    db.close();
    return result;
  }

  const has = (table: string) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
  const carry = ['kits', 'application_documents', 'application_activity', 'events'].filter(has);
  const statements = [
    'INSERT OR IGNORE INTO job_sources (job_id, provider, external_id, url, seen_at) SELECT :to, provider, external_id, url, seen_at FROM job_sources WHERE job_id = :from',
    // What a person did with the copy outranks a row the ranker merely scored.
    "DELETE FROM user_jobs WHERE job_id = :to AND state = 'new' AND user_id IN (SELECT user_id FROM user_jobs WHERE job_id = :from AND state <> 'new')",
    'UPDATE OR IGNORE user_jobs SET job_id = :to WHERE job_id = :from',
    ...carry.map((table) => `UPDATE OR IGNORE ${table} SET job_id = :to WHERE job_id = :from`),
    // The role is as old as the first time anyone listed it.
    `UPDATE jobs SET posted_at = (SELECT MIN(posted_at) FROM jobs WHERE id IN (:to, :from)),
                     first_seen_at = (SELECT MIN(first_seen_at) FROM jobs WHERE id IN (:to, :from)),
                     salary_min = COALESCE(salary_min, (SELECT salary_min FROM jobs WHERE id = :from)),
                     salary_max = COALESCE(salary_max, (SELECT salary_max FROM jobs WHERE id = :from)),
                     currency = COALESCE(currency, (SELECT currency FROM jobs WHERE id = :from))
      WHERE id = :to`,
    'INSERT OR REPLACE INTO job_merges (old_id, job_id) VALUES (:from, :to)',
    'UPDATE job_merges SET job_id = :to WHERE job_id = :from',
    'DELETE FROM jobs WHERE id = :from',
  ].map((sql) => ({ run: db.prepare(sql), named: { to: /:to\b/.test(sql), from: /:from\b/.test(sql) } }));

  const pairs = [...merges.keys()].map((from) => [from, final(from)] as const);
  const batch = opts.batch || 25;
  for (let at = 0; at < pairs.length; at += batch) {
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const [from, to] of pairs.slice(at, at + batch)) {
        for (const s of statements) s.run.run({ ...(s.named.to ? { to } : {}), ...(s.named.from ? { from } : {}) });
      }
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    await new Promise((done) => setTimeout(done, 40));
  }
  db.close();
  return result;
}

/**
 * Fill the visa and level fields for postings stored before they were read from
 * the text. Only rows whose wording could matter are read, in short
 * transactions, so the server stays awake while it runs.
 */
export async function backfillFacts(opts: { dbPath?: string; dryRun?: boolean; batch?: number } = {}) {
  const path = opts.dbPath || resolve(process.env.DATA_DIR || './data', 'sift.db');
  const db = new DatabaseSync(path, opts.dryRun ? { readOnly: true } : {});
  db.exec('PRAGMA busy_timeout = 30000;');
  const batch = opts.batch || 200;
  // Only recent postings: older ones are leaving the lists, and reading the
  // whole corpus would take the one processor away from readers.
  const since = new Date(Date.now() - 60 * 864e5).toISOString();
  const ids = (match: string, extra = '') =>
    (db.prepare(
      `SELECT j.id FROM jobs_fts f JOIN jobs j ON j.id = f.rowid
        WHERE jobs_fts MATCH ? AND +j.first_seen_at >= ? ${extra}`
    ).all(match, since) as any[]).map((row) => Number(row.id));
  const read = db.prepare('SELECT description, seniority FROM jobs WHERE id = ?');
  const setVisa = opts.dryRun ? null : db.prepare('UPDATE jobs SET visa = ? WHERE id = ?');
  const setLevel = opts.dryRun ? null : db.prepare("UPDATE jobs SET seniority = 'senior' WHERE id = ?");
  const counts = { yes: 0, no: 0, senior: 0 };

  const walk = async (list: number[], visit: (id: number, row: any) => void) => {
    for (let i = 0; i < list.length; i += batch) {
      if (!opts.dryRun) db.exec('BEGIN');
      for (const id of list.slice(i, i + batch)) {
        const row = read.get(id) as any;
        if (row) visit(id, row);
      }
      if (!opts.dryRun) db.exec('COMMIT');
      await new Promise((done) => setTimeout(done, opts.dryRun ? 0 : 50));
    }
  };

  await walk(ids('description : (visa* OR sponsor*)'), (id, row) => {
    const visa = visaOf(row.description);
    if (!visa) return;
    counts[visa]++;
    setVisa?.run(visa, id);
  });
  await walk(ids('description : (experience OR erfahrung OR erfarenhet OR experiencia)', "AND j.seniority = 'mid'"), (id, row) => {
    if (row.seniority !== 'mid' || levelFor('mid', row.description) !== 'senior') return;
    counts.senior++;
    setLevel?.run(id);
  });
  db.close();
  return counts;
}
