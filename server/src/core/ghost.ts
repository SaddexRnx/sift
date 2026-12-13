/**
 * Ghost-job detection. A posting's own dates say a lot: boards keep listings
 * up for months after the hire is paused or filled, and scrapers re-post the
 * same body for weeks. Roughly a third of listings are dead; competitors do
 * not tell you which. Sift does — from data it already stores, so this is
 * nearly free and needs no model.
 *
 * The rule, deliberately conservative so it only speaks when it is likely
 * right:
 *   reposted — the board's own date is far older than the day we first saw it
 *              here: the body is copied verbatim from an older listing.
 *   stale    — open past 60 days.
 *   aging    — open past 30 days; not a verdict, just a shade.
 *   fresh    — everything else.
 */
export type Ghost = {
  level: 'fresh' | 'aging' | 'stale' | 'reposted';
  ageDays: number;
  repost: boolean;
};

const DAY = 864e5;

export function ghostOf(job: { posted_at?: string | null; first_seen_at?: string | null }): Ghost {
  const seen = Date.parse(job.first_seen_at || '') || NaN;
  const posted = Date.parse(job.posted_at || '') || NaN;
  const anchor = Number.isNaN(posted) ? seen : posted;
  const ageDays = Number.isNaN(anchor) ? 0 : Math.max(0, Math.floor((Date.now() - anchor) / DAY));
  const repost = !Number.isNaN(posted) && !Number.isNaN(seen) && seen - posted > 45 * DAY;
  if (repost) return { level: 'reposted', ageDays, repost: true };
  if (ageDays > 60) return { level: 'stale', ageDays, repost: false };
  if (ageDays > 30) return { level: 'aging', ageDays, repost: false };
  return { level: 'fresh', ageDays, repost: false };
}

export function ghostNote(g: Ghost): string {
  const d = g.ageDays >= 30 ? `${Math.floor(g.ageDays / 30)} month${g.ageDays >= 60 ? 's' : ''}` : `${g.ageDays} day${g.ageDays === 1 ? '' : 's'}`;
  if (g.repost)
    return `First listed about ${d} before this copy appeared. The body is usually copied verbatim from an older listing, so the seat may be long filled.`;
  if (g.level === 'stale')
    return `Open for ${d}. Listings past two months often stay up while the hire is paused or already made. Weigh it, don't skip it.`;
  if (g.level === 'aging') return `Open for ${d}. Getting on in the tooth, so apply soon or move on.`;
  return '';
}

/** SQL clause that hides stale and reposted listings, for the feed filter. */
export function freshClause(): { sql: string; param: string } {
  return {
    sql: `(COALESCE(j.posted_at, j.first_seen_at) >= ?) AND (j.posted_at IS NULL OR (unixepoch(j.first_seen_at) - unixepoch(j.posted_at)) <= ${45 * 86400})`,
    param: new Date(Date.now() - 60 * DAY).toISOString(),
  };
}

/**
 * The main noun of a posting title, for salary truth: "Senior Fullstack
 * Engineer (F/H)" → engineer. One word, the highest one that matches, with a
 * plain fallback for titles the list does not know.
 */
const ROLE_WORDS = [
  'engineer', 'developer', 'designer', 'manager', 'analyst', 'consultant',
  'scientist', 'architect', 'administrator', 'accountant', 'technician',
  'intern', 'marketing', 'recruiter', 'teacher', 'nurse', 'driver', 'chef',
  'lawyer', 'journalist', 'devops', 'data', 'product', 'sales', 'support',
];

export function roleWordOf(title: string): string {
  const t = (title || '').toLowerCase();
  for (const w of ROLE_WORDS) if (t.includes(w)) return w;
  const words = t.replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter((w) => w.length > 2);
  return words[words.length - 1] || t || 'role';
}

/** Annual-salary sanity bounds; the parser already uses the same ones. */
export const SALARY_FLOOR = 12_000;
export const SALARY_CEIL = 900_000;

/**
 * Percentiles, not min–max. One remote US posting at 675k total comp would
 * otherwise make every European market look like a lie.
 */
export function aggregateSalary(
  rows: Array<{ salary_min: number | null; salary_max: number | null; currency: string | null }>,
): Array<{ currency: string; n: number; p25: number; median: number; p75: number; min: number; max: number }> {
  const byCur = new Map<string, number[]>();
  for (const r of rows) {
    const lo = r.salary_min ?? r.salary_max;
    const hi = r.salary_max ?? r.salary_min;
    if (lo == null || hi == null || lo < SALARY_FLOOR || hi > SALARY_CEIL) continue;
    const cur = (r.currency || '').toUpperCase() || '?';
    const mid = (Number(lo) + Number(hi)) / 2;
    if (!byCur.has(cur)) byCur.set(cur, []);
    byCur.get(cur)!.push(mid);
  }
  const out = [];
  const pct = (a: number[], p: number) => a[Math.min(a.length - 1, Math.floor(a.length * p))];
  for (const [currency, mids] of byCur) {
    mids.sort((a, b) => a - b);
    out.push({
      currency,
      n: mids.length,
      p25: Math.round(pct(mids, 0.25)),
      median: Math.round(pct(mids, 0.5)),
      p75: Math.round(pct(mids, 0.75)),
      min: Math.round(mids[0]),
      max: Math.round(mids[mids.length - 1]),
    });
  }
  return out.sort((a, b) => b.n - a.n);
}
