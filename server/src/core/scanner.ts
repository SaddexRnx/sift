/**
 * The crawl orchestrator.
 *
 * One instance crawls for everyone. A scan walks the global feeds, then every
 * enabled company board, writes through the dedupe layer, records per-provider
 * health, and finally re-ranks each user who has a profile. Progress lives in
 * memory so the UI can follow it without polling the database.
 */
import { getDb, nowIso, setting, setSetting, prune, withBusyRetry } from '../db.ts';
import { upsertMany } from './upsert.ts';
import { scheduleSnapshot } from './snapshot.ts';
import { ingestOpportunitiesIfStale } from './opportunities.ts';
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

/** Give the HTTP server a turn between two heavy synchronous DB operations. */
const yieldLoop = () => new Promise<void>((resolve) => setImmediate(resolve));

/**
 * The server has one thread: a synchronous write longer than a few hundred
 * milliseconds is a frozen page. Set SIFT_SLOW_MS=300 to make the sweep say out
 * loud which step crossed the line, instead of guessing from request timings.
 */
const slowLimit = Number(process.env.SIFT_SLOW_MS || 0);

// What the sweep is doing right now. The lag watchdog in index.ts prints it, so
// a frozen second has a name ("fetch+parse Himalayas") instead of a guess.
const phases: Array<{ at: number; phase: string }> = [{ at: Date.now(), phase: 'idle' }];
function setPhase(phase: string): void {
  if (phase === phases[phases.length - 1].phase) return;
  phases.push({ at: Date.now(), phase });
  if (phases.length > 60) phases.shift();
}
/** The phase that was running at `at` — a block began before the timer fired. */
export function scanPhaseAt(at: number): string {
  let phase = 'idle';
  for (const entry of phases) if (entry.at <= at + 5) phase = entry.phase;
  return phase;
}
function slow(label: string, startedAt: number): void {
  const ms = Date.now() - startedAt;
  if (slowLimit && ms >= slowLimit) console.log(`[slow] ${label} ${ms}ms`);
}

function limitPerProvider(): number {
  return Math.max(50, Math.min(5000, Number(process.env.SCAN_PAGE_CAP || setting('scan_page_cap') || 2000)));
}

function recordHealth(
  provider: string,
  ok: boolean,
  found: number,
  inserted: number,
  ms: number,
  error?: string,
  sweepTotals?: { found: number; inserted: number }
) {
  const db = getDb();
  if (ok) {
    db.prepare(
      `UPDATE provider_health SET last_run_at = ?, last_ok_at = ?, last_error = NULL,
        consecutive_failures = 0,
        total_found = total_found + ?, total_inserted = total_inserted + ?,
        last_found = ?, last_new = ?,
        avg_ms = CASE WHEN avg_ms = 0 THEN ? ELSE (avg_ms * 3 + ?) / 4 END
       WHERE provider = ?`
    ).run(
      nowIso(), nowIso(), found, inserted,
      sweepTotals?.found ?? found, sweepTotals?.inserted ?? inserted,
      Math.round(ms), Math.round(ms), provider
    );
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
      if (p.disabled) {
        db.prepare(
          `UPDATE provider_health SET last_run_at = ?, last_error = ?, consecutive_failures = 0,
             last_found = 0, last_new = 0 WHERE provider = ?`
        ).run(nowIso(), p.note || 'Retired upstream', p.id);
        continue;
      }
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

    // A provider with eight company boards is one line in the UI, so the counts
    // accumulate across its boards. They are written when the last board of
    // that provider finishes instead of zeroing every row up front: a sweep
    // that dies halfway must not leave the whole Sources table reading "0".
    const sweepFound = new Map<string, number>();
    const sweepNew = new Map<string, number>();

    // Feeds and boards interleave; the fetch layer handles per-host politeness.
    const concurrency = Math.max(1, Math.min(12, Number(process.env.SCAN_CONCURRENCY || 6)));
    await mapLimit(targets, concurrency, async ({ providerId, company }) => {
      const provider = PROVIDERS_BY_ID.get(providerId);
      if (!provider) return;
      const label = company ? `${provider.label} · ${company.name}` : provider.label;
      progress.current = label;
      const t0 = Date.now();
      try {
        setPhase(`fetch+parse ${label}`);
        const tFetch = Date.now();
        const jobs = await provider.fetch({
          company,
          limit: limitPerProvider(),
          detailCap: Number(setting('detail_cap') || 80),
        });
        slow(`fetch+parse ${label} ${jobs.length} rows`, tFetch);
        // The write below is synchronous and can take a second on a board with
        // thousands of postings. Let queued page requests through first, or a
        // sweep turns the whole app into a white screen.
        await yieldLoop();
        progress.found += jobs.length;
        let inserted = 0;
        let merged = 0;
        if (jobs.length) {
          // Write in short slices with a breather between them. One feed can
          // hand back 700 postings; upserting them in a single synchronous
          // call froze every page for seconds while the sweep ran.
          const step = Math.max(10, Math.min(250, Number(process.env.UPSERT_CHUNK || 25)));
          for (let at = 0; at < jobs.length; at += step) {
            const slice = jobs.slice(at, at + step);
            // Another process (a CLI sweep, a backup) can hold the writer for
            // a moment; retry instead of recording a whole board as failed.
            setPhase(`upsert ${providerId}`);
            const tWrite = Date.now();
            const res = await withBusyRetry(() => upsertMany(slice as JobInput[], providerId));
            slow(`upsert ${providerId} ${slice.length} rows`, tWrite);
            inserted += res.inserted;
            merged += res.merged;
            await yieldLoop();
          }
        }
        await yieldLoop();
        progress.inserted += inserted;
        progress.duplicates += merged;
        const foundSoFar = (sweepFound.get(providerId) || 0) + jobs.length;
        const newSoFar = (sweepNew.get(providerId) || 0) + inserted;
        sweepFound.set(providerId, foundSoFar);
        sweepNew.set(providerId, newSoFar);
        recordHealth(providerId, true, jobs.length, inserted, Date.now() - t0, undefined, {
          found: foundSoFar,
          inserted: newSoFar,
        });
      } catch (e: any) {
        progress.errors++;
        progress.lastError = `${label}: ${e?.message || e}`;
        recordHealth(providerId, false, 0, 0, Date.now() - t0, e?.message || String(e));
        // A board the ATS itself says does not exist is stale directory data.
        // Retrying it every rotation only fills the log; switching it off keeps
        // the row, and the Sources page can turn it back on.
        if (company?.id && /HTTP (404|410)\b/.test(String(e?.message || ''))) {
          db.prepare('UPDATE companies SET enabled = 0 WHERE id = ?').run(company.id);
        }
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
    setPhase('rank');
    if (opts.rank !== false) await rankAllUsers();

    // Pruning scans the whole index; once a day is plenty, and never in the
    // first minutes of a sweep where it competes with the writing pages.
    const lastPrune = setting('last_prune_at');
    if (!lastPrune || Date.now() - Date.parse(lastPrune) > 864e5) {
      progress.current = 'pruning';
      setPhase('prune');
      await yieldLoop();
      try {
        await prune(Number(setting('prune_days') || 45));
        setSetting('last_prune_at', nowIso());
      } catch (e: any) {
        console.error('[prune]', e?.message || e);
      }
    }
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
    // Scholarships share the sweep's clock but not its tables. A failed feed
  // must never turn a good job sweep into a partial one.
  progress.current = 'opportunities';
  setPhase('opportunities');
  try {
    await ingestOpportunitiesIfStale(12);
  } catch (e: any) {
    console.error('[opportunities]', e?.message || e);
  }
  setSetting('last_scan_at', nowIso());
    // The facet counts only move when postings arrive, so the sweep is the one
    // sensible moment to recompute them — never inside a page request.
    scheduleSnapshot();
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
    // Or every later freeze is blamed on whatever the sweep did last.
    setPhase('idle');
  }
}

/**
 * Score every recent posting for every user with a usable profile.
 * Bounded: the newest N postings only, so a 100k-row index stays instant.
 */
export async function rankAllUsers(): Promise<number> {
  const db = getDb();
  // Only people who are still signed in somewhere. Scoring the index for an
  // account nobody uses costs the same as for one somebody does.
  const users = db
    .prepare('SELECT id FROM users u WHERE EXISTS (SELECT 1 FROM sessions s WHERE s.user_id = u.id AND s.expires_at > ?)')
    .all(nowIso()) as Array<{ id: number }>;
  let written = 0;
  for (const u of users) {
    written += await rankUser(u.id);
    await yieldLoop();
  }
  return written;
}

/**
 * Score the recent corpus for one person.
 *
 * Split out from the all-users sweep so that saving a profile costs one person's
 * ranking, not the whole instance's — on a shared server that difference is
 * seconds of a blocked request.
 */
export async function rankUser(userId: number, opts: { full?: boolean } = {}): Promise<number> {
  const db = getDb();
  let written = 0;
  // Each scored row rewrites three indexes, and this disk absorbs about a
  // megabyte a second. Four thousand rows in one sweep kept the app blocked in
  // multi-second stretches. A smaller slice per sweep keeps the freeze short
  // and still chews through the legacy rows over a couple of days.
  const rankLimit = Math.min(1500, Number(setting('rank_limit') || 1500));
  {
    const profile = loadProfile(userId);
    if (!profileReady(profile)) return 0;
    // A sweep only has to score what changed since this person was last
    // scored. Re-scoring the full window every six hours burned minutes of
    // CPU for nothing and starved the pages while it ran. A profile edit does
    // ask for the full pass, because every score is now stale.
    //
    // Read and score in pages, not one shoot. Pulling 4000 rows with their
    // descriptions in a single statement read tens of megabytes and froze the
    // server for seconds before the first score was even written; paging by id
    // keeps every synchronous step small. The keyset (id < cursor) survives the
    // fact that scoring a row removes it from the "not yet scored" set.
    const sinceIso = new Date(Date.now() - 60 * 864e5).toISOString();

    // No state map up front: reading 62k rows from user_jobs to answer "what
    // state does this one have" blocked the loop for seconds. The insert below
    // keeps an existing row's state on conflict, so the only value it needs is
    // the one for a brand-new row.
    const upsert = db.prepare(
      `INSERT INTO user_jobs (user_id, job_id, state, score, score_json, vetoed, scored_hash, updated_at)
       VALUES (?,?,?,?,?,?,?,?)
       ON CONFLICT(user_id, job_id) DO UPDATE SET score = excluded.score, score_json = excluded.score_json,
         vetoed = excluded.vetoed, scored_hash = excluded.scored_hash, updated_at = excluded.updated_at`
    );

    // Score in short transactions. One 4000-row transaction held the writer
    // for seconds and made every other page wait for the sweep to finish.
    const page = Math.max(10, Math.min(400, Number(process.env.RANK_CHUNK || 24)));
    const pick = opts.full
      ? db.prepare('SELECT * FROM jobs INDEXED BY jobs_rank_scan WHERE last_seen_at > ? AND id < ? ORDER BY id DESC LIMIT ?')
      : db.prepare(
          `SELECT j.* FROM jobs j INDEXED BY jobs_rank_scan
            WHERE j.last_seen_at > ? AND j.id < ?
              AND NOT EXISTS (
                SELECT 1 FROM user_jobs uj
                 WHERE uj.user_id = ? AND uj.job_id = j.id AND uj.scored_hash = j.description_hash
              )
            ORDER BY j.id DESC LIMIT ?`
        );
    // Above any id this index will ever reach, and an integer literal so the
    // range scan stays on the integer comparison.
    let cursor = 2_000_000_000;
    let remaining = rankLimit;
    while (remaining > 0) {
      const take = Math.min(page, remaining);
      const rows = (
        opts.full
          ? pick.all(sinceIso, cursor, take)
          : pick.all(sinceIso, cursor, userId, take)
      ) as any[];
      if (!rows.length) break;
      cursor = Number(rows[rows.length - 1].id);
      remaining -= rows.length;
      setPhase(`rank user ${userId}`);
      const tPage = Date.now();
      db.exec('BEGIN');
      try {
        for (const job of rows) {
          // Never overwrite a human decision's row state; only refresh the score.
          const verdict = scoreJob(job, profile);
          upsert.run(
            userId,
            job.id,
            'new',
            verdict.score,
            // The explanation is rebuilt when a posting is opened. Storing it
            // for every row was most of what a sweep wrote to disk.
            null,
            verdict.gates.some((g) => g.status === 'fail') ? 1 : 0,
            job.description_hash || null,
            nowIso()
          );
          written++;
        }
        db.exec('COMMIT');
      } catch {
        db.exec('ROLLBACK');
      }
      slow(`rank ${userId} ${rows.length} rows`, tPage);
      // A timer, not setImmediate: it lets a queued HTTP request in between two
      // write bursts instead of letting the next burst start immediately.
      await new Promise<void>((resolve) => setTimeout(resolve, 15));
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
    `INSERT INTO user_jobs (user_id, job_id, state, score, score_json, vetoed, scored_hash, updated_at)
     VALUES (?,?,?,?,?,?,?,?)
     ON CONFLICT(user_id, job_id) DO UPDATE SET score = excluded.score, score_json = excluded.score_json,
       vetoed = excluded.vetoed, scored_hash = excluded.scored_hash, updated_at = excluded.updated_at`
  ).run(userId, jobId, 'new', verdict.score, JSON.stringify(verdict), verdict.gates.some((g) => g.status === 'fail') ? 1 : 0, job.description_hash || null, nowIso());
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
