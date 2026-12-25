/**
 * Storage. One SQLite file, no ORM, no native modules — Node's built-in
 * `node:sqlite` so a VPS needs nothing but Node 22.18+.
 *
 * The shape that matters: `jobs` is global (shared by every account, deduped
 * once, enriched once) while `user_jobs` holds per-person state and scores.
 * Ten people on one instance cost one crawl, not ten.
 */
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const DATA_DIR = resolve(process.env.DATA_DIR || './data');
export const DB_PATH = process.env.DB_PATH || resolve(DATA_DIR, 'sift.db');

let db: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (db) return db;
  mkdirSync(dirname(DB_PATH), { recursive: true });
  db = timedDb(new DatabaseSync(DB_PATH));
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 15000;
    PRAGMA temp_store = MEMORY;
    -- A 1.5 GB index cannot fit the 2 MB default page cache. 256 MB of cache
    -- plus a memory-mapped read path hold the covering indexes the list pages
    -- walk, which is what made one click on a cold database take seconds.
    PRAGMA cache_size = -262144;
    PRAGMA mmap_size = 536870912;
    -- The default checkpoint is 1000 pages (4 MB). This disk writes about a
    -- megabyte a second, so that checkpoint is a four-second stall inside
    -- whatever COMMIT happens to trigger it — a page that hangs mid-sweep.
    -- Smaller, more frequent checkpoints cost the same total but cap the pause.
    PRAGMA wal_autocheckpoint = 256;
    PRAGMA journal_size_limit = 33554432;
  `);
  migrate(db);
  return db;
}

/**
 * Names the statement that froze the loop. node:sqlite has no profiler, so the
 * handle is wrapped: with SIFT_SLOW_MS set, any statement over that many
 * milliseconds prints its SQL, which is how a cold full-table read gets caught
 * instead of guessed at. Off by default — the wrapper costs a few microseconds.
 */
function timedDb(raw: DatabaseSync): DatabaseSync {
  const limit = Number(process.env.SIFT_SLOW_MS || 0);
  if (!limit) return raw;
  const wrapStmt = (stmt: any) =>
    new Proxy(stmt, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target);
        if (typeof value !== 'function') return value;
        if (prop !== 'all' && prop !== 'get' && prop !== 'run' && prop !== 'iterate') return value.bind(target);
        return (...args: unknown[]) => {
          const t0 = performance.now();
          const out = value.apply(target, args);
          const ms = performance.now() - t0;
          if (ms >= limit) {
            const sql = String(target.sourceSQL || '').replace(/\s+/g, ' ').slice(0, 110);
            console.error(`[slow] sql ${ms.toFixed(0)}ms ${sql}`);
          }
          return out;
        };
      },
    });
  return new Proxy(raw, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target);
      if (typeof value !== 'function') return value;
      if (prop === 'prepare') return (sql: string) => wrapStmt(value.call(target, sql));
      return value.bind(target);
    },
  }) as DatabaseSync;
}

function migrate(d: DatabaseSync) {
  d.exec(`
  CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL DEFAULT '',
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'member',
    created_at TEXT NOT NULL,
    last_seen_at TEXT
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    ip TEXT,
    ua TEXT
  );
  CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);

  CREATE TABLE IF NOT EXISTS invites (
    code TEXT PRIMARY KEY,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    used_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    used_at TEXT
  );

  CREATE TABLE IF NOT EXISTS profiles (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    headline TEXT NOT NULL DEFAULT '',
    location TEXT NOT NULL DEFAULT '',
    countries TEXT NOT NULL DEFAULT '[]',
    remote_ok INTEGER NOT NULL DEFAULT 1,
    languages TEXT NOT NULL DEFAULT '[]',
    needs_sponsorship INTEGER NOT NULL DEFAULT 0,
    years INTEGER NOT NULL DEFAULT 0,
    seniority TEXT NOT NULL DEFAULT '',
    titles TEXT NOT NULL DEFAULT '[]',
    skills TEXT NOT NULL DEFAULT '[]',
    exclude TEXT NOT NULL DEFAULT '[]',
    min_salary INTEGER,
    currency TEXT NOT NULL DEFAULT 'EUR',
    cv_text TEXT NOT NULL DEFAULT '',
    cv_facts TEXT NOT NULL DEFAULT '',
    ui_lang TEXT NOT NULL DEFAULT 'en',
    translate_jobs INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT
  );

  CREATE TABLE IF NOT EXISTS companies (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    ats TEXT NOT NULL,
    token TEXT NOT NULL,
    careers_url TEXT,
    country TEXT,
    enabled INTEGER NOT NULL DEFAULT 1,
    added_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    last_scan_at TEXT,
    UNIQUE (ats, token)
  );

  CREATE TABLE IF NOT EXISTS jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    identity TEXT NOT NULL UNIQUE,
    fingerprint TEXT NOT NULL,
    simhash TEXT,
    title TEXT NOT NULL,
    company TEXT NOT NULL,
    company_norm TEXT NOT NULL,
    location TEXT NOT NULL DEFAULT '',
    country TEXT,
    remote INTEGER NOT NULL DEFAULT 0,
    employment_type TEXT,
    department TEXT,
    seniority TEXT,
    description TEXT NOT NULL DEFAULT '',
    description_hash TEXT,
    salary_min INTEGER,
    salary_max INTEGER,
    currency TEXT,
    posted_at TEXT,
    first_seen_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL,
    canonical_url TEXT NOT NULL,
    apply_url TEXT,
    source TEXT NOT NULL,
    liveness TEXT NOT NULL DEFAULT 'unknown',
    liveness_checked_at TEXT,
    quality INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS jobs_fp ON jobs(fingerprint);
  CREATE INDEX IF NOT EXISTS jobs_company ON jobs(company_norm);
  CREATE INDEX IF NOT EXISTS jobs_posted ON jobs(posted_at DESC);
CREATE INDEX IF NOT EXISTS jobs_first_seen ON jobs(first_seen_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS jobs_country ON jobs(country);
CREATE INDEX IF NOT EXISTS jobs_location ON jobs(location);
  CREATE INDEX IF NOT EXISTS jobs_place ON jobs(location, country);
CREATE INDEX IF NOT EXISTS jobs_seniority ON jobs(seniority);
CREATE INDEX IF NOT EXISTS jobs_fresh ON jobs(COALESCE(posted_at, first_seen_at) DESC);
  -- Newest-first pages need the tie-break in the same key, or SQLite walks
  -- every posting and sorts in a temp b-tree to keep the first 24. With id in
  -- the index the whole feed page is one short index walk.
  CREATE INDEX IF NOT EXISTS jobs_new ON jobs(COALESCE(posted_at, first_seen_at) DESC, id DESC);
  CREATE INDEX IF NOT EXISTS jobs_feed ON jobs(COALESCE(posted_at, first_seen_at) DESC, posted_at, first_seen_at);
CREATE INDEX IF NOT EXISTS jobs_salary ON jobs(COALESCE(salary_max, salary_min, 0));
  CREATE INDEX IF NOT EXISTS jobs_source ON jobs(source);
  -- Sources counts postings per tracked board. Without (source, company_norm)
  -- that count walked every wide job row of the board's ATS (~117k for
  -- greenhouse) once per company, freezing the single-threaded server.
  CREATE INDEX IF NOT EXISTS jobs_source_company ON jobs(source, company_norm);
  -- Pruning filters on this; without it every prune scanned all 139k wide rows.
  CREATE INDEX IF NOT EXISTS jobs_last_seen ON jobs(last_seen_at);
  -- Every list page reads the same twenty small columns off a 1.5 GB table
  -- whose rows carry a full job description. Without this index each row was a
  -- random 10 KB read from disk: a 24-row page took seconds cold, a keyword
  -- search over 30k matches took half a minute. Covering the read path keeps
  -- the page in the index and never touches the wide row.
  -- Insights maps a person's own rows back to their board. Without this the
  -- join reads one fat job row (10 KB) per user_jobs row; the index carries the
  -- only column needed, so it is an index-only walk.
  CREATE INDEX IF NOT EXISTS jobs_id_source ON jobs(id, source);
  -- The rank loop walks recent postings newest-first and skips the ones this
  -- person already scored. Without this index every skipped row still read its
  -- 10 KB description off disk: fourteen seconds to pick 24 rows.
  CREATE INDEX IF NOT EXISTS jobs_rank_scan ON jobs(id, last_seen_at, description_hash);
  CREATE INDEX IF NOT EXISTS jobs_card ON jobs(id, title, company, location, country, remote,
    employment_type, seniority, salary_min, salary_max, currency, posted_at, first_seen_at,
    canonical_url, apply_url, source, quality, department, liveness, liveness_checked_at);
  CREATE INDEX IF NOT EXISTS jobs_remote ON jobs(remote);
-- The public reading room only reads open roles. Partial indexes keep its
-- aggregate counts off the wide job rows (descriptions and all) on a cold DB.
CREATE INDEX IF NOT EXISTS jobs_liveness ON jobs(liveness);
CREATE INDEX IF NOT EXISTS jobs_open_source ON jobs(source) WHERE liveness <> 'gone';
CREATE INDEX IF NOT EXISTS jobs_open_country ON jobs(country) WHERE liveness <> 'gone';
CREATE INDEX IF NOT EXISTS jobs_open_location ON jobs(location, country) WHERE liveness <> 'gone';
CREATE INDEX IF NOT EXISTS jobs_open_seniority ON jobs(seniority) WHERE liveness <> 'gone';
CREATE INDEX IF NOT EXISTS jobs_open_remote ON jobs(remote) WHERE liveness <> 'gone';
CREATE INDEX IF NOT EXISTS jobs_open_salary ON jobs(COALESCE(salary_max, salary_min, 0)) WHERE liveness <> 'gone';

  -- Page views, counted without identifying anyone. One row per (day, hour,
-- route, page kind); no address, no cookie and no user id is ever written.
-- See core/analytics.ts for the rule this table exists to keep.
CREATE TABLE IF NOT EXISTS page_views (
day TEXT NOT NULL,
hour INTEGER NOT NULL,
route TEXT NOT NULL,
kind TEXT NOT NULL,
views INTEGER NOT NULL DEFAULT 0,
PRIMARY KEY (day, hour, route, kind)
);

-- One row a day: the estimated distinct visitors, the pages seen, and the
-- 64 KiB bitmap of hashed addresses the estimate is computed from. The bitmap
-- is pruned with its day and cannot be reversed into an address.
CREATE TABLE IF NOT EXISTS visitor_estimates (
day TEXT PRIMARY KEY,
rows_seen INTEGER NOT NULL DEFAULT 0,
pages INTEGER NOT NULL DEFAULT 0, -- the visitor estimate for the day
bits BLOB,
updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS job_translations (
    job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    lang TEXT NOT NULL,
    source_hash TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    translated INTEGER NOT NULL DEFAULT 1,
    provider TEXT,
    created_at TEXT NOT NULL,
    PRIMARY KEY (job_id, lang)
  );

  CREATE TABLE IF NOT EXISTS job_sources (
    job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    provider TEXT NOT NULL,
    external_id TEXT,
    url TEXT,
    seen_at TEXT,
    PRIMARY KEY (job_id, provider, external_id)
  );
  CREATE INDEX IF NOT EXISTS job_sources_provider ON job_sources(provider);
  -- An aggregator's apply link is often the employer's own posting.
  CREATE INDEX IF NOT EXISTS job_sources_url ON job_sources(url);
  CREATE INDEX IF NOT EXISTS jobs_apply ON jobs(apply_url) WHERE apply_url <> canonical_url;
  -- Where a posting folded into another went, so an old link still opens it.
  CREATE TABLE IF NOT EXISTS job_merges (old_id INTEGER PRIMARY KEY, job_id INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS job_sources_lookup ON job_sources(provider, external_id);

  CREATE TABLE IF NOT EXISTS user_jobs (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    state TEXT NOT NULL DEFAULT 'new',
    score INTEGER,
    score_json TEXT,
    note TEXT,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, job_id)
  );
  CREATE INDEX IF NOT EXISTS uj_state ON user_jobs(user_id, state, score DESC);
  
-- Scholarships and programmes are not postings: they carry a deadline rather
-- than a start date, a funder rather than an employer, and they must never be
-- scored into the job feed. One table, one deadline index, no join to jobs.
CREATE TABLE IF NOT EXISTS opportunities (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  identity TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL DEFAULT 'scholarship',
  title TEXT NOT NULL,
  org TEXT,
  url TEXT NOT NULL,
  summary TEXT,
  deadline TEXT,
  level TEXT,
  country TEXT,
  source TEXT NOT NULL,
  posted_at TEXT,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS opportunities_deadline ON opportunities(kind, deadline);

  CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    job_id INTEGER,
    type TEXT NOT NULL,
    payload TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS events_user ON events(user_id, created_at DESC);

  CREATE TABLE IF NOT EXISTS answers (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    answer TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, key)
  );

  CREATE TABLE IF NOT EXISTS kits (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    content TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    PRIMARY KEY (user_id, job_id, kind)
  );

  CREATE TABLE IF NOT EXISTS application_documents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    version INTEGER NOT NULL,
    content TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft',
    created_at TEXT NOT NULL,
    UNIQUE (user_id, job_id, kind, version)
  );
  CREATE INDEX IF NOT EXISTS app_docs_user_job ON application_documents(user_id, job_id, kind, version DESC);

  CREATE TABLE IF NOT EXISTS application_activity (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    occurred_at TEXT NOT NULL,
    payload TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS app_activity_user_job ON application_activity(user_id, job_id, occurred_at, id);

  CREATE TABLE IF NOT EXISTS runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    started_at TEXT NOT NULL,
    finished_at TEXT,
    status TEXT NOT NULL DEFAULT 'running',
    provider TEXT,
    found INTEGER NOT NULL DEFAULT 0,
    inserted INTEGER NOT NULL DEFAULT 0,
    duplicates INTEGER NOT NULL DEFAULT 0,
    errors INTEGER NOT NULL DEFAULT 0,
    detail TEXT,
    triggered_by INTEGER
  );

  CREATE TABLE IF NOT EXISTS provider_health (
    provider TEXT PRIMARY KEY,
    label TEXT,
    group_name TEXT,
    last_run_at TEXT,
    last_ok_at TEXT,
    last_error TEXT,
    consecutive_failures INTEGER NOT NULL DEFAULT 0,
    total_found INTEGER NOT NULL DEFAULT 0,
    total_inserted INTEGER NOT NULL DEFAULT 0,
    last_found INTEGER NOT NULL DEFAULT 0,
    last_new INTEGER NOT NULL DEFAULT 0,
    avg_ms INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT
  );

  CREATE VIRTUAL TABLE IF NOT EXISTS jobs_fts USING fts5(
    title, company, location, description,
    content='jobs', content_rowid='id', tokenize='unicode61'
  );

  CREATE TRIGGER IF NOT EXISTS jobs_ai AFTER INSERT ON jobs BEGIN
    INSERT INTO jobs_fts(rowid, title, company, location, description)
    VALUES (new.id, new.title, new.company, new.location, new.description);
  END;
  CREATE TRIGGER IF NOT EXISTS jobs_ad AFTER DELETE ON jobs BEGIN
    INSERT INTO jobs_fts(jobs_fts, rowid, title, company, location, description)
    VALUES ('delete', old.id, old.title, old.company, old.location, old.description);
  END;
  CREATE TRIGGER IF NOT EXISTS jobs_au AFTER UPDATE ON jobs BEGIN
    INSERT INTO jobs_fts(jobs_fts, rowid, title, company, location, description)
    VALUES ('delete', old.id, old.title, old.company, old.location, old.description);
    INSERT INTO jobs_fts(rowid, title, company, location, description)
    VALUES (new.id, new.title, new.company, new.location, new.description);
  END;
  `);

  // The trigger above fires on any UPDATE, so bumping `last_seen_at` on a
  // posting the sweep has simply seen again rewrote its whole full-text
  // document. A sweep re-sees thousands of unchanged postings, which made the
  // index the sweep's own bottleneck. Only the indexed columns pay now.
  d.exec(`
  DROP TRIGGER IF EXISTS jobs_au;
  CREATE TRIGGER jobs_au AFTER UPDATE OF title, company, location, description ON jobs
  WHEN old.title IS NOT new.title OR old.company IS NOT new.company
    OR old.location IS NOT new.location OR old.description IS NOT new.description
  BEGIN
    INSERT INTO jobs_fts(jobs_fts, rowid, title, company, location, description)
    VALUES ('delete', old.id, old.title, old.company, old.location, old.description);
    INSERT INTO jobs_fts(rowid, title, company, location, description)
    VALUES (new.id, new.title, new.company, new.location, new.description);
  END;
  `);

  const cols = d.prepare(`PRAGMA user_version`).get() as any;
  if (!cols?.user_version) {
    d.exec(`PRAGMA user_version = 1`);
  }
  // Additive migrations. Older databases predate these columns; adding them
  // there is cheaper than asking anyone to re-crawl.
  const columns = (table: string) =>
    new Set((d.prepare(`PRAGMA table_info(${table})`).all() as any[]).map((c) => c.name));
  const add = (table: string, name: string, ddl: string) => {
    if (!columns(table).has(name)) d.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
  };
  add('profiles', 'cv_facts', "cv_facts TEXT NOT NULL DEFAULT ''");
  add('profiles', 'remote_scope', "remote_scope TEXT NOT NULL DEFAULT 'targets'");
  add('profiles', 'ui_lang', "ui_lang TEXT NOT NULL DEFAULT 'en'");
  add('profiles', 'translate_jobs', 'translate_jobs INTEGER NOT NULL DEFAULT 0');
  // A posting a gate vetoed is still scored (capped), but "matched to my CV"
  // should not include it: a job in the wrong country is not a match.
  add('user_jobs', 'vetoed', 'vetoed INTEGER NOT NULL DEFAULT 0');
  // The body hash a score was computed from. A sweep re-scores only postings
  // whose text actually changed, instead of the whole 4,000-row window.
  add('user_jobs', 'scored_hash', 'scored_hash TEXT');
d.exec(`
-- These three indexes name "vetoed", so they can only be created once the
-- column above exists; on a fresh database the schema block would run first.
CREATE INDEX IF NOT EXISTS uj_feed ON user_jobs(user_id, job_id, score DESC, state, vetoed);
  -- The scored feed orders by score and stops at the page size; this partial
  -- index lets SQLite walk the top scores without a temp b-tree over every
  -- scored row the user has.
  CREATE INDEX IF NOT EXISTS uj_score ON user_jobs(user_id, score DESC) WHERE score IS NOT NULL AND vetoed = 0;
  -- Today's shortlist sorts a user's scored postings and keeps a page. Sorting
  -- them meant reading ~29k user_jobs rows (and their text) on every visit; this
  -- index carries the sort keys and the ids, so the top 200 come off the index
  -- untouched. It is deliberately not partial: SQLite only uses a partial index
  -- when the query proves the predicate, and a plain index costs nothing here.
  CREATE INDEX IF NOT EXISTS uj_top ON user_jobs(user_id, score DESC, updated_at DESC, job_id, state);
  -- "N results" above the feed counts scored rows. Through uj_score that still
  -- meant one random table page per row (2.5 s on a cold cache); carrying the
  -- two predicate columns makes it an index-only walk.
  CREATE INDEX IF NOT EXISTS uj_count ON user_jobs(user_id, score, vetoed, state);
`);
  add('provider_health', 'last_found', 'last_found INTEGER NOT NULL DEFAULT 0');
  add('provider_health', 'last_new', 'last_new INTEGER NOT NULL DEFAULT 0');
  // 'yes' or 'no' when a posting says whether it helps with a visa.
  add('jobs', 'visa', 'visa TEXT');
  d.exec('CREATE INDEX IF NOT EXISTS jobs_visa ON jobs(visa, COALESCE(posted_at, first_seen_at)) WHERE visa IS NOT NULL');

  // A killed or crashed process leaves its run row at 'running' forever, which
  // makes the Sources page claim a sweep is still in flight. Close them on boot:
  // the process that owned them is gone by definition.
  d.prepare("UPDATE runs SET status = 'interrupted', finished_at = ? WHERE status = 'running'").run(nowIso());
}

export function nowIso(): string {
  return new Date().toISOString();
}

/** SQLite reports a blocked writer as a plain Error with this text. */
export function isBusyError(e: unknown): boolean {
  return /database is locked|database table is locked|SQLITE_BUSY/i.test(String((e as any)?.message || e || ''));
}

/**
 * Run a synchronous write and retry it while another process (a CLI sweep, a
 * backup) holds the writer. Chunked upserts are idempotent, so a retry is safe.
 */
export async function withBusyRetry<T>(fn: () => T, attempts = 4): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return fn();
    } catch (e) {
      if (i >= attempts - 1 || !isBusyError(e)) throw e;
      await new Promise((resolve) => setTimeout(resolve, 200 * (i + 1)));
    }
  }
}

export function setting(key: string, fallback: string | null = null): string | null {
  const row = getDb().prepare('SELECT value FROM settings WHERE key = ?').get(key) as any;
  return row?.value ?? fallback;
}

export function setSetting(key: string, value: string) {
  getDb()
    .prepare('INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, value);
}

/**
 * Wipe postings older than `days` that nobody has touched. Keeps the index lean.
 *
 * Async on purpose: a delete also removes the posting's full-text document, so
 * a 2,000-row sweep is seconds of work. It deletes in short batches with a
 * breather between them and gives up after a few seconds, because finishing
 * the crawl matters more than pruning every stale row today.
 */
export async function prune(days = 45, cap = 2000): Promise<number> {
  const cutoff = new Date(Date.now() - days * 864e5).toISOString();
  const db = getDb();
  // Indexed on last_seen_at and capped: the old full-table scan over 139k wide
  // rows held the write lock for a minute and failed the sweep with "database
  // is locked" while every page waited behind it.
  const pick = db.prepare(
    `SELECT j.id FROM jobs j
      WHERE j.last_seen_at < ?
        AND NOT EXISTS (SELECT 1 FROM user_jobs uj WHERE uj.job_id = j.id)
      LIMIT ?`
  );
  const del = db.prepare('DELETE FROM jobs WHERE id = ?');
  // Each batch is one synchronous transaction, full-text entries included, so it
  // is kept small and pages are let through between two of them.
  const batch = 25;
  const budget = Date.now() + 8_000;
  let removed = 0;
  while (removed < cap && Date.now() < budget) {
    const ids = pick.all(cutoff, Math.min(batch, cap - removed)) as Array<{ id: number }>;
    if (!ids.length) break;
    db.exec('BEGIN');
    try {
      for (const row of ids) removed += Number(del.run(row.id).changes || 0);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 15));
  }
  return removed;
}
