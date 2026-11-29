/**
 * The crawl orchestrator.
 *
 * One instance crawls for everyone. A scan walks the global feeds, then every
 * enabled company board, writes through the dedupe layer, records per-provider
 * health, and finally re-ranks each user who has a profile. Progress lives in
 * memory so the UI can follow it without polling the database.
 */
import { getDb, nowIso, setting, setSetting, prune } from '../db.ts';
import { upsertMany } from './upsert.ts';
import type { JobInput } from './upsert.ts';
import { PROVIDERS_BY_ID, ALL_PROVIDERS, seedCompanies } from '../providers/index.ts';
import { loadProfile } from './profile.ts';
import { scoreJob, profileReady } from './rules.ts';
import { mapLimit } from './fetch.ts';
import type { Company } from '../providers/types.ts';

export type ScanProgress = {
  running: boolean;
  scope: string;
  startedAt: string | null;
  finishedAt: string | null;
  providersTotal: number;
  providersDone: number;
  current: string;
  found: number;
  inserted: number;
  duplicates: number;
  errors: number;
  lastError: string | null;
};

let progress: ScanProgress = {
  running: false,
  scope: 'all',
  startedAt: null,
  finishedAt: null,
  providersTotal: 0,
  providersDone: 0,
  current: '',
  found: 0,
  inserted: 0,
  duplicates: 0,
  errors: 0,
  lastError: null,
};

export function scanProgress(): ScanProgress {
  return { ...progress };
}

export function ensureSeeded() {
  const db = getDb();
  // Provider rows follow the registry on every boot: adding an adapter must not
  // need a database reset to appear in Sources.
  for (const p of ALL_PROVIDERS) {
    db.prepare(
      `INSERT INTO provider_health (provider, label, group_name) VALUES (?,?,?)
       ON CONFLICT(provider) DO UPDATE SET label = excluded.label, group_name = excluded.group_name`
    ).run(p.id, p.label, p.group);
  }

  const seeded = setting('seeded');
  const count = (db.prepare('SELECT COUNT(*) AS n FROM companies').get() as any).n as number;
  if (seeded && count > 0) return;
  const insert = db.prepare(
    `INSERT OR IGNORE INTO companies (name, ats, token, careers_url, created_at) VALUES (?,?,?,?,?)`
  );
  db.exec('BEGIN');
  try {
    for (const c of seedCompanies()) {
      insert.run(c.name, c.ats, c.token, null, nowIso());
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  setSetting('seeded', nowIso());
}

function limitPerProvider(): number {
  return Math.max(50, Math.min(5000, Number(process.env.SCAN_PAGE_CAP || setting('scan_page_cap') || 2000)));
}

function recordHealth(provider: string, ok: boolean, found: number, inserted: number, ms: number, error?: string) {
  const db = getDb();
  if (ok) {
    db.prepare(
      `UPDATE provider_health SET last_run_at = ?, last_ok_at = ?, last_error = NULL,
        consecutive_failures = 0,
        total_found = total_found + ?, total_inserted = total_inserted + ?,
        last_found = last_found + ?, last_new = last_new + ?,
        avg_ms = CASE WHEN avg_ms = 0 THEN ? ELSE (avg_ms * 3 + ?) / 4 END
       WHERE provider = ?`
    ).run(nowIso(), nowIso(), found, inserted, found, inserted, Math.round(ms), Math.round(ms), provider);
  } else {
    db.prepare(
      `UPDATE provider_health SET last_run_at = ?, last_error = ?, consecutive_failures = consecutive_failures + 1
       WHERE provider = ?`
    ).run(nowIso(), String(error || 'unknown error').slice(0, 300), provider);
  }
}

export type ScanOpts = {
  scope?: string; // 'all' | 'feeds' | provider id
  triggeredBy?: number | null;
  rank?: boolean;
};

export async function runScan(opts: ScanOpts = {}): Promise<{ started: boolean; reason?: string }> {
  if (progress.running) return { started: false, reason: 'A scan is already running' };
  ensureSeeded();

  const scope = opts.scope || 'all';
  const db = getDb();
  progress = {
    running: true,
    scope,
    startedAt: nowIso(),
    finishedAt: null,
    providersTotal: 0,
    providersDone: 0,
    current: 'starting',
    found: 0,
    inserted: 0,
    duplicates: 0,
    errors: 0,
    lastError: null,
  };

  const runInfo = db
    .prepare('INSERT INTO runs (started_at, status, provider, triggered_by) VALUES (?,?,?,?)')
    .run(nowIso(), 'running', scope, opts.triggeredBy ?? null);
  const runId = Number(runInfo.lastInsertRowid);

  try {
    const targets: Array<{ providerId: string; company?: Company }> = [];
    // A directory can hold thousands of boards. Scanning all of them every
    // six hours would be rude to the ATS hosts and slow for everyone, so a
    // full sweep takes the boards that have waited longest, then rotates on.
    const boardCap = Math.max(100, Math.min(6000, Number(process.env.BOARDS_PER_SCAN || setting('boards_per_scan') || 1200)));
    const companies = (scope === 'feeds'
      ? []
      : scope === 'all'
        ? db.prepare(
            `SELECT * FROM companies WHERE enabled = 1
             ORDER BY (last_scan_at IS NULL) DESC, last_scan_at ASC, id ASC LIMIT ?`
          ).all(boardCap)
        : db.prepare('SELECT * FROM companies WHERE enabled = 1 ORDER BY id').all()) as unknown as Company[];

    for (const p of ALL_PROVIDERS) {
      if (scope !== 'all' && scope !== 'feeds' && scope !== p.id) continue;
      if (scope === 'feeds' && p.group !== 'feed') continue;
      const missing = (p.env || []).filter((v) => !process.env[v]);
      if (missing.length) {
        db.prepare(
          `UPDATE provider_health SET last_run_at = ?, last_error = ?, consecutive_failures = 0 WHERE provider = ?`
        ).run(nowIso(), `Needs a free key: ${missing.join(' + ')}`, p.id);
        if (scope === p.id) progress.lastError = `${p.label} needs ${missing.join(' + ')}`;
        continue;
      }
      if (!p.needsToken) targets.push({ providerId: p.id });
      else {
        for (const c of companies.filter((c) => c.ats === p.id)) targets.push({ providerId: p.id, company: c });
      }
    }

    progress.providersTotal = targets.length;

    // Per-sweep counters start clean; the lifetime totals are kept separately.
    // A provider with eight company boards is one line in the UI, so the counts
    // accumulate across its boards instead of showing whichever ran last.
    db.prepare('UPDATE provider_health SET last_found = 0, last_new = 0').run();

    // Feeds and boards interleave; the fetch layer handles per-host politeness.
    const concurrency = Math.max(1, Math.min(12, Number(process.env.SCAN_CONCURRENCY || 6)));
    await mapLimit(targets, concurrency, async ({ providerId, company }) => {
      const provider = PROVIDERS_BY_ID.get(providerId);
      if (!provider) return;
      const label = company ? `${provider.label} · ${company.name}` : provider.label;
      progress.current = label;
      const t0 = Date.now();
      try {
        const jobs = await provider.fetch({
          company,
          limit: limitPerProvider(),
          detailCap: Number(setting('detail_cap') || 80),
        });
        progress.found += jobs.length;
        let inserted = 0;
        let merged = 0;
        if (jobs.length) {
          const res = upsertMany(jobs as JobInput[], providerId);
          inserted = res.inserted;
          merged = res.merged;
        }
        progress.inserted += inserted;
        progress.duplicates += merged;
        recordHealth(providerId, true, jobs.length, inserted, Date.now() - t0);
      } catch (e: any) {
        progress.errors++;
        progress.lastError = `${label}: ${e?.message || e}`;
        recordHealth(providerId, false, 0, 0, Date.now() - t0, e?.message || String(e));
      } finally {
        // Mark the attempt, not only the success: a board that has gone dark
        // must not sit at the head of the queue on every sweep.
        if (company?.id) {
          db.prepare('UPDATE companies SET last_scan_at = ? WHERE id = ?').run(nowIso(), company.id);
        }
        progress.providersDone++;
      }
    });

    progress.current = 'ranking';
    if (opts.rank !== false) rankAllUsers();

    prune(Number(setting('prune_days') || 45));
    db.prepare(
      `UPDATE runs SET finished_at = ?, status = ?, found = ?, inserted = ?, duplicates = ?, errors = ?, detail = ?
       WHERE id = ?`
    ).run(
      nowIso(),
      progress.errors > 0 ? 'partial' : 'ok',
      progress.found,
      progress.inserted,
      progress.duplicates,
      progress.errors,
      progress.lastError,
      runId
    );
    setSetting('last_scan_at', nowIso());
    return { started: true };
  } catch (e: any) {
    db.prepare('UPDATE runs SET finished_at = ?, status = ?, detail = ? WHERE id = ?').run(
      nowIso(),
      'failed',
      String(e?.message || e).slice(0, 400),
      runId
    );
    progress.lastError = String(e?.message || e);
    return { started: false, reason: progress.lastError };
  } finally {
    progress.running = false;
    progress.finishedAt = nowIso();
  }
}

/**
 * Score every recent posting for every user with a usable profile.
 * Bounded: the newest N postings only, so a 100k-row index stays instant.
 */
export function rankAllUsers(): number {
  const db = getDb();
  const users = db.prepare('SELECT id FROM users').all() as Array<{ id: number }>;
  let written = 0;
  for (const u of users) written += rankUser(u.id);
  return written;
}

/**
 * Score the recent corpus for one person.
 *
 * Split out from the all-users sweep so that saving a profile costs one person's
 * ranking, not the whole instance's — on a shared server that difference is
 * seconds of a blocked request.
 */
export function rankUser(userId: number): number {
  const db = getDb();
  let written = 0;
  const rankLimit = Number(setting('rank_limit') || 4000);
  {
    const profile = loadProfile(userId);
    if (!profileReady(profile)) return 0;
    const jobs = db
      .prepare(
        `SELECT * FROM jobs WHERE last_seen_at > ? ORDER BY id DESC LIMIT ?`
      )
      .all(new Date(Date.now() - 60 * 864e5).toISOString(), rankLimit) as any[];

    const existing = new Map<number, string>();
    for (const row of db.prepare('SELECT job_id, state FROM user_jobs WHERE user_id = ?').all(userId) as any[]) {
      existing.set(Number(row.job_id), row.state);
    }

    const upsert = db.prepare(
      `INSERT INTO user_jobs (user_id, job_id, state, score, score_json, vetoed, updated_at)
       VALUES (?,?,?,?,?,?,?)
       ON CONFLICT(user_id, job_id) DO UPDATE SET score = excluded.score, score_json = excluded.score_json,
         vetoed = excluded.vetoed, updated_at = excluded.updated_at`
    );

    db.exec('BEGIN');
    try {
      for (const job of jobs) {
        // Never overwrite a human decision's row state; only refresh the score.
        const verdict = scoreJob(job, profile);
        upsert.run(
          userId,
          job.id,
          existing.get(Number(job.id)) || 'new',
          verdict.score,
          JSON.stringify(verdict),
          verdict.gates.some((g) => g.status === 'fail') ? 1 : 0,
          nowIso()
        );
        written++;
      }
      db.exec('COMMIT');
    } catch {
      db.exec('ROLLBACK');
    }
  }
  return written;
}

export function rankOne(userId: number, jobId: number) {
  const db = getDb();
  const profile = loadProfile(userId);
  if (!profileReady(profile)) return null;
  const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(jobId) as any;
  if (!job) return null;
  const verdict = scoreJob(job, profile);
  db.prepare(
    `INSERT INTO user_jobs (user_id, job_id, state, score, score_json, vetoed, updated_at)
     VALUES (?,?,?,?,?,?,?)
     ON CONFLICT(user_id, job_id) DO UPDATE SET score = excluded.score, score_json = excluded.score_json,
       vetoed = excluded.vetoed, updated_at = excluded.updated_at`
  ).run(userId, jobId, 'new', verdict.score, JSON.stringify(verdict), verdict.gates.some((g) => g.status === 'fail') ? 1 : 0, nowIso());
  return verdict;
}

export function startScheduler() {
  const hours = Number(process.env.SCAN_EVERY_HOURS ?? setting('scan_every_hours') ?? 6);
  if (!hours || hours <= 0) return () => {};
  const every = Math.max(15, hours * 60) * 60_000;
  let timer: NodeJS.Timeout | null = null;
  const tick = () => {
    const last = setting('last_scan_at');
    const due = !last || Date.now() - Date.parse(last) > every;
    if (due) runScan({ scope: 'all' }).catch((e) => console.error('scheduled scan failed', e));
  };
  // First scan thirty seconds after boot, so a fresh install fills itself.
  const first = setTimeout(tick, 30_000);
  timer = setInterval(tick, Math.min(every, 3_600_000));
  return () => {
    clearTimeout(first);
    if (timer) clearInterval(timer);
  };
}
