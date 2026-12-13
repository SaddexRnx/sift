/**
 * The index at a glance: one row of numbers every page leans on.
 *
 * Total postings, how many arrived today and in the last three days, the
 * country/city/seniority rail, the per-source split. Written the obvious way,
 * each of those is a GROUP BY over 146k rows — a few hundred milliseconds with
 * a warm cache, but this disk gives about a megabyte a second, so a cold one is
 * ten seconds and it used to run inside a page request. The whole app is one
 * thread: a ten-second query is a ten-second app.
 *
 * So the numbers are computed once, off the request path — at boot and when a
 * sweep finishes — and kept as one JSON row. Every page reads that row. The
 * figures can be a few hours old; they only move when a sweep brings postings.
 */
import type { DatabaseSync } from 'node:sqlite';
import { getDb, setting, setSetting, withBusyRetry } from '../db.ts';
import { readSnapshot } from './reads.ts';

export interface IndexSnapshot {
  at: string;
  jobs: number;
  open: number;
  companies: number;
  sourceCount: number;
  sources: Array<{ id: string; n: number }>;
  facets: {
    total: number;
    countries: Array<{ code: string; n: number }>;
    cities: Array<{ location: string; country: string | null; n: number }>;
    seniorities: Array<{ seniority: string; n: number }>;
    remote: number;
    salary: number;
  };
  fresh24h: number;
  fresh3d: number;
}

const KEY = 'index_snapshot';
let current: IndexSnapshot | null = null;

export function computeSnapshot(db: DatabaseSync): IndexSnapshot {
  const n = (sql: string, ...params: any[]) => Number((db.prepare(sql).get(...params) as any)?.n || 0);
  const dayAgo = new Date(Date.now() - 864e5).toISOString();
  const threeDaysAgo = new Date(Date.now() - 3 * 864e5).toISOString();
  const open = n("SELECT COUNT(*) AS n FROM jobs WHERE liveness <> 'gone'");
  const cities = db
    .prepare(
      `SELECT location, country, COUNT(*) AS n FROM jobs INDEXED BY jobs_place
        WHERE location IS NOT NULL AND location <> '' GROUP BY location, country ORDER BY n DESC LIMIT 400`
    )
    .all() as any[];
  const sources = db
    .prepare("SELECT source AS id, COUNT(*) AS n FROM jobs WHERE liveness <> 'gone' GROUP BY source ORDER BY n DESC")
    .all() as any[];
  return {
    at: new Date().toISOString(),
    jobs: n('SELECT COUNT(*) AS n FROM jobs'),
    open,
    companies: n('SELECT COUNT(DISTINCT company_norm) AS n FROM jobs'),
    sourceCount: n('SELECT COUNT(DISTINCT source) AS n FROM jobs'),
    sources: sources.map((s) => ({ id: String(s.id || ''), n: Number(s.n) })),
    facets: {
      total: open,
      countries: db
        .prepare(
          "SELECT country AS code, COUNT(*) AS n FROM jobs WHERE liveness <> 'gone' AND country IS NOT NULL AND country <> '' GROUP BY country ORDER BY n DESC"
        )
        .all() as any[],
      cities: cities.slice(0, 300) as any[],
      seniorities: db
        .prepare(
          "SELECT seniority, COUNT(*) AS n FROM jobs WHERE liveness <> 'gone' AND seniority IS NOT NULL AND seniority <> '' GROUP BY seniority ORDER BY n DESC"
        )
        .all() as any[],
      remote: n("SELECT COUNT(*) AS n FROM jobs WHERE liveness <> 'gone' AND remote = 1"),
      salary: n("SELECT COUNT(*) AS n FROM jobs WHERE liveness <> 'gone' AND COALESCE(salary_max, salary_min, 0) > 0"),
    },
    fresh24h: n('SELECT COUNT(*) AS n FROM jobs WHERE first_seen_at >= ?', dayAgo),
    fresh3d: n('SELECT COUNT(*) AS n FROM jobs WHERE posted_at >= ?', threeDaysAgo),
  };
}

/** The snapshot, loaded from disk once. Cheap enough to call per request. */
export function snapshot(): IndexSnapshot {
  if (current) return current;
  const stored = setting(KEY);
  if (stored) {
    try {
      current = JSON.parse(stored) as IndexSnapshot;
      return current;
    } catch {
      /* fall through to a fresh count */
    }
  }
  // Only a database that has never stored one gets here: a fresh install.
  current = computeSnapshot(getDb());
  try {
    setSetting(KEY, JSON.stringify(current));
  } catch {
    /* readable is enough */
  }
  return current;
}

const listeners: Array<() => void> = [];
/** Run something whenever the numbers have just been recomputed. */
export function onSnapshot(listener: () => void): void {
  listeners.push(listener);
}

/** Recompute off the serving thread and persist. Called at boot and after a sweep. */
export async function refreshSnapshot(): Promise<IndexSnapshot> {
  const next = await readSnapshot<IndexSnapshot>();
  current = next;
  await withBusyRetry(() => setSetting(KEY, JSON.stringify(next)));
  for (const listener of listeners) listener();
  return next;
}

/** Fire and forget, so the caller (the scheduler) does not wait on a disk scan. */
export function scheduleSnapshot(): void {
  refreshSnapshot().catch((err) => console.error('snapshot refresh failed:', err));
}