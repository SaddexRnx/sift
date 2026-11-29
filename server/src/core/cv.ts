/**
 * Read a CV into facts, with the line each fact came from.
 *
 * The point is not to be clever — it is to make every score traceable. When the
 * app says "Kubernetes counts for this role", it can point at the line in your
 * CV that said so, and when it cannot, it says nothing instead of guessing.
 *
 * Everything here is deterministic. No model is consulted.
 */
import { SKILL_LIST, SKILL_ALIASES, LANGUAGES, TITLES } from './catalog.ts';
import { detectSeniority } from './normalize.ts';

export type CvSkill = { skill: string; line: number; quote: string };
export type CvMetric = { line: number; quote: string };

export type CvFacts = {
  skills: CvSkill[];
  titles: string[];
  seniority: string | null;
  years: number | null;
  languages: Array<{ lang: string; level: string }>;
  metrics: CvMetric[];
  lines: number;
  chars: number;
  readAt: string;
};

const LEVEL_WORDS: Array<[RegExp, string]> = [
  [/\b(native|muttersprache|mother tongue)\b/i, 'native'],
  [/\b(fluent|fließend|fliessend|verhandlungssicher|c1|c2)\b/i, 'fluent'],
  [/\b(advanced|fortgeschritten|b2)\b/i, 'advanced'],
  [/\b(intermediate|mittelstufe|b1)\b/i, 'intermediate'],
  [/\b(basic|grundkenntnisse|a1|a2)\b/i, 'basic'],
];

/** A skill token with boundaries that survive "C++", "C#", ".NET" and "Node.js". */
function skillPattern(skill: string): RegExp {
  const escaped = skill.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const left = /^[A-Za-z0-9]/.test(skill) ? '(?<![A-Za-z0-9])' : '';
  const right = /[A-Za-z0-9+#.]$/.test(skill) ? '(?![A-Za-z0-9+#])' : '';
  return new RegExp(`${left}${escaped}${right}`, 'i');
}

export function extractCvFacts(cvText: string): CvFacts {
  const raw = String(cvText || '').replace(/\r\n?/g, '\n');
  const lines = raw.split('\n').map((l) => l.trim());
  const numbered = lines.map((text, i) => ({ text, line: i + 1 })).filter((l) => l.text.length > 1);

  const skills: CvSkill[] = [];
  const seen = new Set<string>();
  for (const skill of SKILL_LIST) {
    const forms = [skill, ...(SKILL_ALIASES[skill] || [])];
    const patterns = forms.map(skillPattern);
    const hit = numbered.find((l) => patterns.some((re) => re.test(l.text)));
    if (!hit || seen.has(skill.toLowerCase())) continue;
    seen.add(skill.toLowerCase());
    skills.push({ skill, line: hit.line, quote: clip(hit.text, 160) });
  }

  const titles = findTitles(raw);
  const years = estimateYears(raw);
  const languages = findLanguages(raw);
  const metrics = numbered
    .filter((l) => /\d/.test(l.text) && /(%|\buser|customers?|revenue|latency|uptime|events?\/|requests?|saved|reduced|increased|improved|led \d|team of \d|budget|hours|man-?hours|incidents?)/i.test(l.text))
    .slice(0, 12)
    .map((l) => ({ line: l.line, quote: clip(l.text, 180) }));

  // The headline title wins. Taking the highest rank instead reported a CV
  // headed "Junior Web & Database Developer" as mid-level because the same
  // text also contained the plain "Web Developer".
  const levels = titles.map((t) => detectSeniority(t));
  const explicit = levels.find((l) => l && l !== 'mid') || null;
  const seniority = explicit || (titles.length ? 'mid' : null);

  return {
    skills,
    titles,
    seniority: seniority && seniority !== 'mid' ? seniority : seniority,
    years,
    languages,
    metrics,
    lines: lines.length,
    chars: raw.length,
    readAt: new Date().toISOString(),
  };
}

const RANK: Record<string, number> = { intern: 0, junior: 1, mid: 2, senior: 3, staff: 4, lead: 5, principal: 6, exec: 7 };
const rank = (s: string) => RANK[s] ?? -1;

function clip(text: string, max: number): string {
  const t = text.replace(/\s+/g, ' ');
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/** Job titles as they actually appear, newest-looking first. */
function findTitles(raw: string): string[] {
  const found: Array<{ title: string; at: number }> = [];
  const PREFIX = '(?:senior|sr\.?|staff|lead|principal|junior|jr\.?|head of|director of|vp of|chief)\s+';
  for (const title of TITLES) {
    // A CV says "Senior Backend Engineer"; the catalog says "Backend Engineer".
    const withPrefix = raw.match(new RegExp(`${PREFIX}${escapeRe(title)}`, 'i'));
    const plain = raw.match(new RegExp(escapeRe(title), 'i'));
    const hit = withPrefix || plain;
    if (hit) found.push({ title: tidyCase(hit[0]), at: hit.index ?? 0 });
  }

  // The catalogue cannot list every phrasing. "Junior Web & Database Developer"
  // is a real title that matches nothing in it, so read the header lines for a
  // role noun with its leading words instead of returning no titles at all.
  found.push(...scanTitlePhrases(raw));

  // "Senior Backend Engineer" also matches "Backend Engineer"; keep the longer.
  const kept: Array<{ title: string; at: number }> = [];
  for (const cand of found.sort((a, b) => b.title.length - a.title.length)) {
    if (kept.some((k) => k.title.toLowerCase().includes(cand.title.toLowerCase()))) continue;
    kept.push(cand);
  }
  return kept.sort((a, b) => a.at - b.at).map((c) => c.title).slice(0, 8);
}

function escapeRe(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const ROLE_NOUN = /^(engineer|developer|analyst|manager|designer|administrator|technician|consultant|specialist|officer|scientist|architect|coordinator|supervisor|inspector|programmer|lead)$/i;
const ROLE_MOD = /^(senior|sr|junior|jr|staff|lead|principal|head|chief|director|vp|graduate|entry|trainee|intern)$/i;
const JOINER = /^(and|of|&|\/)$/i;
const ROLE_SKIP = /^(the|a|an|in|at|for|with|to|my|our|seeking|looking)$/i;

/** "Junior Web & Database Developer", "Full-Stack Developer" — read from a line. */
function scanTitlePhrases(raw: string): Array<{ title: string; at: number }> {
  const out: Array<{ title: string; at: number }> = [];
  const lines = raw.split('\n');
  let offset = 0;
  for (const line of lines.slice(0, 30)) {
    const at = raw.indexOf(line, offset);
    offset = at + line.length;
    if (!line.trim()) continue;
    const tokens = line.split(/\s+/);
    for (let i = 0; i < tokens.length; i++) {
      const bare = tokens[i].replace(/[^A-Za-z]/g, '');
      if (!bare || !ROLE_NOUN.test(bare)) continue;
      // A role noun in a title line is capitalised; "developer tools" is prose.
      if (!/^[A-Z]/.test(bare)) continue;
      const parts = [bare];
      for (let j = i - 1; j >= 0 && parts.length < 5; j--) {
        const token = tokens[j].replace(/^[([{"']+/, '');
        if (!token || /[|\u2022;:()\[\]{}",]/.test(token) || /\d/.test(token)) break;
        if (JOINER.test(token)) {
          parts.unshift(token);
          continue;
        }
        const word = token.replace(/[^A-Za-z+#.&-]/g, '');
        if (!word || ROLE_SKIP.test(word)) break;
        if (!/^[A-Z]/.test(word) && !ROLE_MOD.test(word)) break;
        parts.unshift(word);
        if (ROLE_MOD.test(word)) break; // the modifier is the left edge
      }
      const phrase = parts.join(' ').replace(/\s+/g, ' ').trim();
      if (parts.length < 2 || phrase.length > 48) continue;
      if (!/[A-Za-z]{3,}/.test(phrase)) continue;
      out.push({ title: tidyCase(phrase), at: Math.max(0, at) });
    }
  }
  return out;
}

function tidyCase(text: string): string {
  return text
    .split(/\s+/)
    .map((w) => (/^(of|and|the)$/i.test(w) ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ');
}

/**
 * Years of experience from date ranges.
 *
 * Overlapping spans are merged, so two concurrent jobs in 2020 do not add up to
 * four years. "Present" counts to today. A CV with no dates returns null and the
 * caller falls back to whatever the user typed.
 */
function withoutEducation(raw: string): string {
  const lines = raw.split('\n');
  const out: string[] = [];
  let skipping = false;
  for (const line of lines) {
    const heading = line.trim();
    // Section headings are short and mostly letters; a bullet or a sentence is not.
    const looksLikeHeading = heading.length > 2 && heading.length <= 40 && /^[A-Za-zÄÖÜäöüß][A-Za-zÄÖÜäöüß /&,+()-]{2,39}$/.test(heading);
    if (looksLikeHeading && /^(education|academic|ausbildung|studium|bildung|degrees?)\b/i.test(heading)) {
      skipping = true;
      continue;
    }
    if (skipping) {
      // A study period is not a job. Counting 2014–2018 as experience reported a
      // 2018 graduate with eight years on the clock as a twelve-year veteran.
      if (looksLikeHeading && /^(experience|employment|work|berufserfahrung|praxis|projects?|skills?|kenntnisse|sprachen|languages?|certificat|publications|volunteer|awards?)\b/i.test(heading)) {
        skipping = false;
      } else continue;
    }
    out.push(line);
  }
  return out.join('\n');
}

function estimateYears(raw: string): number | null {
  const now = new Date();
  const MONTHS: Record<string, number> = {
    jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
  };

  const toDate = (m: { y: string; mo?: string }): number => {
    const year = Number(m.y);
    const month = m.mo ? MONTHS[m.mo.slice(0, 3).toLowerCase()] ?? 0 : 0;
    return new Date(year, month, 1).getTime();
  };

  const re =
    /(?:^|[^\d])(?:(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+)?(\d{4})\s*(?:-|–|—|to|bis|until|\/)\s*(?:(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+)?(\d{4}|present|current|now|heute|aktuell)/gi;

  const collect = (text: string): Array<[number, number]> => {
    const found: Array<[number, number]> = [];
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      const start = toDate({ y: m[2], mo: m[1] });
      const endRaw = m[4];
      const end = /present|current|now|heute|aktuell/i.test(endRaw)
        ? now.getTime()
        : toDate({ y: endRaw, mo: m[3] });
      if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
      if (end < start) continue;
      if (end - start > 40 * 365 * 864e5) continue;
      found.push([start, end]);
    }
    return found;
  };

  // Roles first. A CV with no dated roles still gets a number from the whole
  // document rather than nothing — the caller can always override it.
  let spans = collect(withoutEducation(raw));
  if (!spans.length) spans = collect(raw);

  // "since 2021" with no range
  if (!spans.length) {
    const since = raw.match(/\b(?:since|seit)\s+(\d{4})\b/i);
    if (since) {
      const start = new Date(Number(since[1]), 0, 1).getTime();
      if (now.getTime() > start) spans.push([start, now.getTime()]);
    }
  }

  if (!spans.length) return null;
  spans.sort((a, b) => a[0] - b[0]);
  let total = 0;
  let [cs, ce] = spans[0];
  for (const [s, e] of spans.slice(1)) {
    if (s <= ce) ce = Math.max(ce, e);
    else {
      total += ce - cs;
      cs = s;
      ce = e;
    }
  }
  total += ce - cs;
  const years = total / (365.25 * 864e5);
  if (years <= 0) return null;
  return Math.round(Math.min(years, 45) * 2) / 2;
}

function findLanguages(raw: string): Array<{ lang: string; level: string }> {
  const out: Array<{ lang: string; level: string }> = [];
  for (const lang of LANGUAGES) {
    const re = new RegExp(`\\b${lang}\\b`, 'i');
    const line = raw.split('\n').find((l) => re.test(l));
    if (!line) continue;
    // Only the text after the language name counts, so "English (fluent),
    // German (B2)" does not report both as fluent.
    const at = line.search(re);
    const after = line.slice(at + lang.length, at + lang.length + 40);
    const level = LEVEL_WORDS.find(([re2]) => re2.test(after))?.[1] || '';
    out.push({ lang, level });
  }
  return out.slice(0, 8);
}

/** Which of the posting's terms your CV already covers, and where. */
export function cvCoverage(
  facts: CvFacts | null | undefined,
  terms: string[]
): { matched: CvSkill[]; missing: string[] } {
  if (!facts) return { matched: [], missing: terms };
  const have = new Map(facts.skills.map((s) => [s.skill.toLowerCase(), s]));
  const matched: CvSkill[] = [];
  const missing: string[] = [];
  for (const term of terms) {
    const hit = have.get(term.toLowerCase());
    if (hit) matched.push(hit);
    else missing.push(term);
  }
  return { matched, missing };
}
