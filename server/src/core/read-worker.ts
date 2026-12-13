/**
 * The other end of core/reads.ts: one read-only connection on its own thread.
 *
 * A query that has to come off a cold disk can take tens of seconds. Here it
 * only keeps this thread waiting; the server goes on answering. It never calls
 * getDb(), which migrates, and it never writes.
 */
import { parentPort } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';
import { DB_PATH } from '../db.ts';
import { computeSnapshot } from './snapshot.ts';

let db: DatabaseSync | null = null;

function open(): DatabaseSync {
  if (db) return db;
  db = new DatabaseSync(DB_PATH, { readOnly: true });
  // A small private cache: the operating system's cache, shared with the main
  // thread through the memory map, is the one that matters.
  db.exec('PRAGMA busy_timeout = 15000; PRAGMA temp_store = MEMORY; PRAGMA cache_size = -65536; PRAGMA mmap_size = 536870912;');
  return db;
}

parentPort!.on('message', ({ id, kind, sql, params }) => {
  try {
    const value =
      kind === 'snapshot' ? computeSnapshot(open())
      : kind === 'get' ? open().prepare(sql).get(...params)
      : open().prepare(sql).all(...params);
    parentPort!.postMessage({ id, value });
  } catch (error: any) {
    parentPort!.postMessage({ id, error: String(error?.message || error) });
  }
});
