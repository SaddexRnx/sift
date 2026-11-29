/**
 * Board directory import.
 *
 * The crawler only knows the boards someone typed in. This imports the public
 * StoreSignal ATS job boards directory (CC BY 4.0), filtered to the six ATS
 * adapters Sift can read without a key. It is a deliberate, one-command import
 * rather than an automatic boot download: an offline box must still start.
 *
 * Source: https://github.com/storesignalhq/ats-job-boards
 * Credit: StoreSignal ATS job boards directory, CC BY 4.0.
 */
import { fetchText } from '../core/fetch.ts';
import { getDb, nowIso } from '../db.ts';

export const DIRECTORY_URL = 'https://raw.githubusercontent.com/storesignalhq/ats-job-boards/main/boards.csv';
export const DIRECTORY_CREDIT = 'StoreSignal ATS job boards directory (CC BY 4.0)';

const SUPPORTED = new Set(['greenhouse', 'ashby', 'lever', 'workable', 'smartrecruiters', 'recruitee']);

export type DirectoryResult = {
  rows: number;
  boards: number;
  inserted: number;
  existing: number;
  skipped: number;
};

type Board = { ats: string; token: string; name: string; careersUrl: string | null; openJobs: number };

/** Small CSV reader for the directory: quoted commas and newlines included. */
export function parseDirectoryCsv(text: string): Array<Record<string, string>> {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; }
        else quoted = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"') { quoted = true; continue; }
    if (ch === ',') { row.push(cell); cell = ''; continue; }
    if (ch === '\n') {
      row.push(cell); rows.push(row); row = []; cell = '';
      continue;
    }
    if (ch === '\r') continue;
    cell += ch;
  }
  if (cell.length || row.length) { row.push(cell); rows.push(row); }
  if (!rows.length) return [];
  const head = rows[0].map((h) => h.replace(/^\uFEFF/, '').trim().toLowerCase());
  return rows.slice(1)
    .filter((r) => r.some((c) => c.trim()))
    .map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] || '').trim()])));
}

function boardsFromCsv(text: string): Board[] {
  const seen = new Set<string>();
  const out: Board[] = [];
  for (const row of parseDirectoryCsv(text)) {
    const ats = (row.ats || '').toLowerCase();
    const token = (row.slug || row.token || '').trim();
    if (!SUPPORTED.has(ats) || !token) continue;
    const key = ats + ':' + token;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      ats,
      token,
      name: (row.company_name || token).slice(0, 160),
      careersUrl: row.board_url || null,
      openJobs: Number(row.open_jobs) || 0,
    });
  }
  return out;
}

export async function syncBoardDirectory(opts: { limit?: number; url?: string } = {}): Promise<DirectoryResult> {
  const limit = Math.max(0, Math.min(20000, Math.floor(opts.limit || 0)));
  const csv = await fetchText(opts.url || DIRECTORY_URL, {
    timeout: 60_000,
    minGapMs: 500,
    accept: 'text/csv, text/plain, */*',
  });
  const boards = boardsFromCsv(csv);
  const chosen = limit ? boards.slice(0, limit) : boards;
  const db = getDb();
  const insert = db.prepare(
    `INSERT OR IGNORE INTO companies (name, ats, token, careers_url, enabled, created_at)
     VALUES (?,?,?,?,1,?)`
  );
  let inserted = 0;
  let existing = 0;
  db.exec('BEGIN');
  try {
    for (const b of chosen) {
      const res = insert.run(b.name, b.ats, b.token, b.careersUrl, nowIso());
      if (Number(res.changes) > 0) inserted++;
      else existing++;
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return { rows: boards.length, boards: chosen.length, inserted, existing, skipped: boards.length - chosen.length };
}
