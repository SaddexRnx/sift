/**
 * The two things every draft in this folder needs from the CV: the lines worth
 * quoting, and the numbers to talk about money with. Kept in one place so a
 * letter, an email, a pitch and an interview kit all cite the same evidence.
 */
import type { Profile } from './rules.ts';
import type { JobRow } from './upsert.ts';
import { postingSkills } from './tailor.ts';

export type EvidenceLine = { line: number; quote: string };

/** CV lines with numbers and a posting term, best first. Never invented. */
export function evidenceLines(profile: Profile, job: JobRow, count = 3): EvidenceLine[] {
  const facts = profile.cv_facts;
  if (!facts) return [];
  const terms = postingSkills(job, 10).map((t) => t.toLowerCase());
  const scored = facts.metrics
    .map((m) => {
      const lower = m.quote.toLowerCase();
      const hits = terms.filter((t) => lower.includes(t)).length;
      return { line: m.line, quote: m.quote, score: hits * 3 + (/\d/.test(lower) ? 2 : 0) + Math.min(2, m.quote.length / 120) };
    })
    .filter((m) => m.quote.length >= 24)
    .sort((a, b) => b.score - a.score);

  const out: EvidenceLine[] = [];
  for (const m of scored) {
    if (out.length >= count) break;
    if (out.some((o) => o.quote === m.quote)) continue;
    out.push({ line: m.line, quote: m.quote });
  }
  if (out.length < count) {
    for (const s of facts.skills) {
      if (out.length >= count) break;
      if (out.some((o) => o.line === s.line)) continue;
      out.push({ line: s.line, quote: s.quote });
    }
  }
  return out;
}

/** Board feeds suffix the language ("Wolt - English"); the company is "Wolt". */
export function companyName(job: JobRow): string {
  const raw = String(job.company || '').replace(/\s+/g, ' ').trim();
  const cleaned = raw.replace(/\s*[-–—]\s*(english|german|deutsch|french|spanish|polish|swedish|dutch|italian|portuguese|danish|finnish|norwegian)\s*$/i, '');
  return (cleaned || raw || 'the company').trim();
}

export function money(amount: number | null | undefined, currency: string | null | undefined): string | null {
  if (amount == null || !Number.isFinite(amount)) return null;
  const n = Math.round(amount).toLocaleString('en-US');
  return `${currency ? `${currency.toUpperCase()} ` : ''}${n}`;
}

export function jobSalary(job: JobRow): { min: number | null; max: number | null; currency: string | null } {
  return { min: job.salary_min ?? null, max: job.salary_max ?? null, currency: job.currency ?? null };
}

/** A short, quotable version of a long achievement line. */
export function sentence(quote: string, max = 180): string {
  const t = quote.replace(/\s+/g, ' ').trim().replace(/^[-•*]\s*/, '');
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const at = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('; '));
  return at > max * 0.5 ? cut.slice(0, at + 1) : `${cut.replace(/[,;\s]+\S*$/, '')}…`;
}
