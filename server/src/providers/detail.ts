/**
 * Lazy detail fetch. Some boards list postings without bodies, and paying for
 * thousands of detail requests during a scan is wasteful when a person will
 * read maybe thirty of them. So a thin row gets enriched the moment someone
 * opens it.
 *
 * The last resort is the page itself. Most careers pages embed a schema.org
 * JobPosting for Google Jobs — a body, a salary and a posting date in the
 * employer's own words, which beats every heuristic over rendered markup.
 */
import { fetchJson } from '../core/fetch.ts';
import { stripHtml, parseDate } from '../core/normalize.ts';
import { bestJobPosting } from '../core/jsonld.ts';
import { safeFetch } from '../core/guard.ts';
import { getDb, nowIso } from '../db.ts';

const UA = 'Sift/0.1 (+https://github.com/sift; posting detail)';

async function postingFromPage(url: string) {
  try {
    const res = await safeFetch(url, {
      headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml' },
      timeout: 15_000,
    });
    if (!res.ok) return null;
    const type = res.headers.get('content-type') || '';
    if (!/html/i.test(type)) return null;
    return bestJobPosting(await res.text());
  } catch {
    return null;
  }
}

export async function enrichIfThin(job: any): Promise<any> {
  if (job.description && job.description.length >= 400) return job;
  const url = job.canonical_url || job.apply_url || '';
  let text = '';
  try {
    if (job.source === 'smartrecruiters') {
      const m = url.match(/smartrecruiters\.com\/([^/]+)\/([^/?#]+)/i);
      if (m) {
        const d = await fetchJson(
          `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(m[1])}/postings/${encodeURIComponent(m[2])}`,
          { timeout: 20_000 }
        );
        const s = d?.jobAd?.sections || {};
        text = [s.companyDescription?.text, s.jobDescription?.text, s.qualifications?.text, s.additionalInformation?.text]
          .filter(Boolean)
          .join('\n\n');
      }
    } else if (job.source === 'bamboohr') {
      const m = url.match(/https?:\/\/([^.]+)\.bamboohr\.com\/careers\/(\d+)/i);
      if (m) {
        const d = await fetchJson(`https://${m[1]}.bamboohr.com/careers/${m[2]}/detail`, { timeout: 20_000 });
        text = d?.jobOpening?.description || '';
      }
    } else if (job.source === 'greenhouse' && url) {
      const m = url.match(/greenhouse\.io\/(?:embed\/job_board\?for=)?([^/?#&]+)/i);
      if (m) {
        const d = await fetchJson(`https://boards-api.greenhouse.io/v1/boards/${m[1]}/jobs/${job.id}`, { timeout: 15_000 }).catch(() => null);
        text = d?.content || '';
      }
    }
  } catch {
    /* fall through to the page */
  }

  const clean = stripHtml(text);
  if (clean.length >= 120) {
    getDb()
      .prepare('UPDATE jobs SET description = ?, quality = MAX(quality, 45), last_seen_at = ? WHERE id = ?')
      .run(clean.slice(0, 40_000), nowIso(), job.id);
    job.description = clean;
    return job;
  }

  if (!url) return job;
  const posting = await postingFromPage(url);
  if (!posting || posting.description.length < 120) return job;

  const db = getDb();
  const posted = posting.datePosted ? parseDate(posting.datePosted) : null;
  const annual = !posting.salary?.unit || /year|annual|annum/i.test(posting.salary.unit);
  const salaryMin = annual ? posting.salary?.min ?? null : null;
  const salaryMax = annual ? posting.salary?.max ?? null : null;
  db.prepare(
    `UPDATE jobs SET description = ?, quality = MAX(quality, 55), last_seen_at = ?,
        salary_min = COALESCE(salary_min, ?), salary_max = COALESCE(salary_max, ?),
        currency = COALESCE(currency, ?), posted_at = COALESCE(posted_at, ?)
      WHERE id = ?`
  ).run(
    posting.description.slice(0, 40_000),
    nowIso(),
    salaryMin,
    salaryMax,
    salaryMin != null ? posting.salary?.currency ?? null : null,
    posted,
    job.id
  );
  job.description = posting.description;
  if (job.salary_min == null && salaryMin != null) job.salary_min = salaryMin;
  if (job.salary_max == null && salaryMax != null) job.salary_max = salaryMax;
  return job;
}
