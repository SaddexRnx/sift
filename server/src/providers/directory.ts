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
import { prettyToken } from './index.ts';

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

// ─── Open lists ─────────────────────────────────────────────────────────────

/**
 * A second, larger import from two MIT-licensed lists:
 *   github.com/veresk06/open-ats-feed    boards and how many roles each had open
 *   github.com/kalil0321/ats-scrapers    the company names behind those boards
 * Only boards with something open are taken, and only for adapters that give a
 * publish date and a description.
 */
export const OPEN_BOARDS_URL = 'https://raw.githubusercontent.com/veresk06/open-ats-feed/main/docs/data/all.csv';
export const OPEN_NAMES_URL = (ats: string) => `https://raw.githubusercontent.com/kalil0321/ats-scrapers/main/ats-companies/${ats}.csv`;
const OPEN_ATS = [...SUPPORTED, 'teamtailor'];

/** The lists are other people's files, so a token is checked before it is kept. */
export function openBoards(csv: string, names: Map<string, string>): Board[] {
  const seen = new Set<string>();
  const out: Board[] = [];
  for (const row of parseDirectoryCsv(csv)) {
    const ats = (row.provider || '').toLowerCase();
    const token = row.token || '';
    const openJobs = Number(row.open_postings) || 0;
    if (!OPEN_ATS.includes(ats) || openJobs < 1 || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(token)) continue;
    const key = `${ats}:${token.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const name = (names.get(key) || '').replace(/[\u0000-\u001f]/g, ' ').trim();
    out.push({
      ats,
      token,
      name: (name || prettyToken(token)).slice(0, 160),
      careersUrl: /^https:\/\//.test(row.board_url || '') ? row.board_url : null,
      openJobs,
    });
  }
  return out;
}

export async function syncOpenBoards(opts: { dryRun?: boolean } = {}) {
  const get = (url: string) => fetchText(url, { timeout: 90_000, minGapMs: 500, accept: 'text/csv, text/plain, */*' });
  const names = new Map<string, string>();
  for (const ats of OPEN_ATS) {
    for (const row of parseDirectoryCsv(await get(OPEN_NAMES_URL(ats)))) {
      if (row.slug && row.name) names.set(`${ats}:${row.slug.toLowerCase()}`, row.name);
    }
  }
  const boards = openBoards(await get(OPEN_BOARDS_URL), names);
  const db = getDb();
  const known = new Set(
    (db.prepare('SELECT ats, token FROM companies').all() as any[]).map((c) => `${c.ats}:${String(c.token).toLowerCase()}`)
  );
  const fresh = boards.filter((b) => !known.has(`${b.ats}:${b.token.toLowerCase()}`));
  const byAts: Record<string, number> = {};
  for (const b of fresh) byAts[b.ats] = (byAts[b.ats] || 0) + 1;
  if (!opts.dryRun) {
    const insert = db.prepare(
      'INSERT OR IGNORE INTO companies (name, ats, token, careers_url, enabled, created_at) VALUES (?,?,?,?,1,?)'
    );
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const b of fresh) insert.run(b.name, b.ats, b.token, b.careersUrl, nowIso());
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  return { listed: boards.length, added: fresh.length, byAts, named: fresh.filter((b) => names.has(`${b.ats}:${b.token.toLowerCase()}`)).length };
}
