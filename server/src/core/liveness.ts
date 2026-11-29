/**
 * Is this posting still there?
 *
 * A board that returns 200 with "this job has expired" is the most common way
 * a job index lies: the row looks alive, the apply button leads to a form that
 * no longer exists. Checking costs one request per posting and turns an
 * unknown into a fact, so the app can rank the dead ones down instead of
 * wasting someone's afternoon.
 */
import { getDb, nowIso } from '../db.ts';

export type LivenessStatus = 'live' | 'gone' | 'unknown';

export type LivenessResult = {
  status: LivenessStatus;
  httpStatus: number | null;
  finalUrl: string;
  note: string;
  checkedAt: string;
};

const UA = 'Sift/0.1 (+https://github.com/sift; job liveness check)';

/** Phrases that mean the page is a tombstone even though it answered 200. */
const EXPIRED = [
  /no longer accepting applications/i,
  /this (?:job|position|role|posting) (?:has|is) (?:expired|closed|no longer available|been filled)/i,
  /position (?:has been|was) filled/i,
  /job (?:posting )?(?:is )?no longer available/i,
  /this opening (?:has been|is) closed/i,
  /applications? (?:are|is) (?:now )?closed/i,
  /nicht mehr verfügbar/i,
  /(?:stelle|stellenangebot) (?:wurde|ist) (?:besetzt|geschlossen|nicht mehr)/i,
  /bewerbungsfrist (?:ist )?abgelaufen/i,
  /offre (?:est )?(?:expirée|clôturée|n'est plus disponible)/i,
];

/** Strip the parts of an HTML page a human never sees. */
function visible(text: string): string {
  return text
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function expiredReason(pageText: string): string | null {
  const hay = pageText.slice(0, 120_000);
  for (const re of EXPIRED) {
    const m = hay.match(re);
    if (m) return m[0].slice(0, 120);
  }
  return null;
}

export async function checkJobUrl(rawUrl: string): Promise<LivenessResult> {
  const checkedAt = nowIso();
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return { status: 'unknown', httpStatus: null, finalUrl: rawUrl, note: 'The posting has no usable URL.', checkedAt };
  }
  if (!/^https?:$/.test(url.protocol)) {
    return { status: 'unknown', httpStatus: null, finalUrl: rawUrl, note: 'Only http(s) postings can be checked.', checkedAt };
  }

  try {
    const res = await fetch(url, {
      redirect: 'follow',
      headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml,*/*;q=0.8' },
      signal: AbortSignal.timeout(12_000),
    });
    const finalUrl = res.url || rawUrl;
    // A posting that 404s to the careers root is the classic Greenhouse/Lever
    // tombstone: the request succeeds, the posting does not. If the URL named
    // a posting id and the destination has neither that id nor any id of its
    // own, the destination is not the posting.
    const targetId = (rawUrl.match(/\/(\d{4,})(?:[/?#]|$)/) || [])[1];
    if (targetId && !finalUrl.includes(targetId)) {
      let finalPath = '';
      try {
        finalPath = new URL(finalUrl).pathname;
      } catch {
        finalPath = finalUrl;
      }
      if (!/\d{4,}/.test(finalPath)) {
        return { status: 'gone', httpStatus: res.status, finalUrl, note: `The link redirects to ${finalUrl} — the posting itself is gone.`, checkedAt };
      }
    }
    if (res.status === 404 || res.status === 410) {
      return { status: 'gone', httpStatus: res.status, finalUrl, note: `The page answered ${res.status} — the posting has been removed.`, checkedAt };
    }
    if (!res.ok) {
      return { status: 'unknown', httpStatus: res.status, finalUrl, note: `The page answered ${res.status}; that is not proof either way.`, checkedAt };
    }
    const type = res.headers.get('content-type') || '';
    if (!/html|text/i.test(type)) {
      // A PDF or an API response: alive, but there is no tombstone to read.
      return { status: 'live', httpStatus: res.status, finalUrl, note: 'The posting answers, but it is not an HTML page.', checkedAt };
    }
    const body = await res.text();
    const hit = expiredReason(visible(body));
    if (hit) return { status: 'gone', httpStatus: res.status, finalUrl, note: `The page says "${hit}".`, checkedAt };
    return { status: 'live', httpStatus: res.status, finalUrl, note: 'The posting page loads and carries no closure notice.', checkedAt };
  } catch (e: any) {
    const message = e?.name === 'TimeoutError' ? 'The site did not answer in 12 seconds.' : e?.message || String(e);
    return { status: 'unknown', httpStatus: null, finalUrl: rawUrl, note: message.slice(0, 200), checkedAt };
  }
}

export type VerifyOutcome = LivenessResult & { jobId: number; title: string; company: string; changed: boolean };

export async function verifyJob(jobId: number): Promise<VerifyOutcome> {
  const db = getDb();
  const job = db.prepare('SELECT id, title, company, canonical_url, apply_url, liveness FROM jobs WHERE id = ?').get(jobId) as any;
  if (!job) throw new Error('Job not found');
  const target = String(job.apply_url || job.canonical_url || '');
  const result = await checkJobUrl(target);
  const changed = job.liveness !== result.status;
  db.prepare('UPDATE jobs SET liveness = ?, liveness_checked_at = ? WHERE id = ?').run(result.status, result.checkedAt, jobId);
  return { jobId, title: job.title, company: job.company, changed, ...result };
}

/** Check the postings a person is actually working on, or every unchecked one. */
export async function verifyJobs(opts: { limit?: number; onlyActive?: boolean } = {}): Promise<{
  checked: number;
  gone: number;
  live: number;
  unknown: number;
  results: VerifyOutcome[];
}> {
  const db = getDb();
  const limit = Math.max(1, Math.min(500, opts.limit ?? 25));
  const rows = opts.onlyActive
    ? (db
        .prepare(
          `SELECT j.id FROM jobs j JOIN user_jobs uj ON uj.job_id = j.id
            WHERE uj.state IN ('saved','applied','interview','offer')
              AND (j.liveness_checked_at IS NULL OR j.liveness_checked_at < datetime('now', '-1 day'))
            ORDER BY j.id LIMIT ?`
        )
        .all(limit) as any[])
    : (db.prepare('SELECT id FROM jobs WHERE liveness_checked_at IS NULL OR liveness_checked_at < ? ORDER BY id LIMIT ?').all(new Date(Date.now() - 86_400_000).toISOString(), limit) as any[]);

  const results: VerifyOutcome[] = [];
  for (const row of rows) {
    try {
      results.push(await verifyJob(Number(row.id)));
    } catch {
      /* one dead row must not stop the rest */
    }
  }
  const count = (status: LivenessStatus) => results.filter((r) => r.status === status).length;
  return { checked: results.length, gone: count('gone'), live: count('live'), unknown: count('unknown'), results };
}
