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
const DB_PATH = process.env.DB_PATH || resolve(DATA_DIR, 'sift.db');

let db: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (db) return db;
  mkdirSync(dirname(DB_PATH), { recursive: true });
  db = new DatabaseSync(DB_PATH);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    PRAGMA temp_store = MEMORY;
  `);
  migrate(db);
  return db;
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
CREATE INDEX IF NOT EXISTS jobs_first_seen ON jobs(first_seen_at DESC);
CREATE INDEX IF NOT EXISTS jobs_country ON jobs(country);
CREATE INDEX IF NOT EXISTS jobs_location ON jobs(location);
  CREATE INDEX IF NOT EXISTS jobs_place ON jobs(location, country);
CREATE INDEX IF NOT EXISTS jobs_seniority ON jobs(seniority);
CREATE INDEX IF NOT EXISTS jobs_fresh ON jobs(COALESCE(posted_at, first_seen_at) DESC);
  CREATE INDEX IF NOT EXISTS jobs_feed ON jobs(COALESCE(posted_at, first_seen_at) DESC, posted_at, first_seen_at);
CREATE INDEX IF NOT EXISTS jobs_salary ON jobs(COALESCE(salary_max, salary_min, 0));
  CREATE INDEX IF NOT EXISTS jobs_source ON jobs(source);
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
  CREATE INDEX IF NOT EXISTS uj_feed ON user_jobs(user_id, job_id, score DESC, state, vetoed);
  -- The scored feed orders by score and stops at the page size; this partial
  -- index lets SQLite walk the top scores without a temp b-tree over every
  -- scored row the user has.
  CREATE INDEX IF NOT EXISTS uj_score ON user_jobs(user_id, score DESC) WHERE score IS NOT NULL AND vetoed = 0;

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
  add('provider_health', 'last_found', 'last_found INTEGER NOT NULL DEFAULT 0');
  add('provider_health', 'last_new', 'last_new INTEGER NOT NULL DEFAULT 0');

}

export function nowIso(): string {
  return new Date().toISOString();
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

/** Wipe postings older than `days` that nobody has touched. Keeps the index lean. */
export function prune(days = 45): number {
  const cutoff = new Date(Date.now() - days * 864e5).toISOString();
  const r = getDb()
    .prepare(
      `DELETE FROM jobs
        WHERE last_seen_at < ?
          AND id NOT IN (SELECT job_id FROM user_jobs)`
    )
    .run(cutoff);
  return Number(r.changes || 0);
}
