/**
 * Personal scoring — deterministic, free, and explainable.
 *
 * The order matters: hard gates run first and can veto a posting before a
 * single token is spent. Only what survives a gate is worth an LLM call.
 * Every number the UI shows traces to a rule in this file.
 */
import type { JobRow } from './upsert.ts';
import type { CvFacts, CvSkill } from './cv.ts';
import { SKILL_ALIASES } from './catalog.ts';

const str = (v: unknown): string => (v == null ? '' : String(v));

export type Profile = {
  headline: string;
  location: string;
  countries: string[];
  remote_ok: boolean;
  /** 'targets' = remote only inside the countries you listed. */
  remote_scope?: 'anywhere' | 'targets';
  languages: Array<{ lang: string; level: string }>;
  needs_sponsorship: boolean;
  years: number;
  seniority: string;
  titles: string[];
  skills: string[];
  exclude: string[];
  min_salary: number | null;
  currency: string;
  cv_text: string;
  /** Interface language. English is the source; French is a written catalog. */
  ui_lang: 'en' | 'fr';
  /** Opt-in only: translate a full posting with the user's model key. */
  translate_jobs: boolean;
  /** Derived from cv_text on save; never sent by the client. */
  cv_facts?: CvFacts | null;
};

export type Gate = { id: string; label: string; status: 'pass' | 'flag' | 'fail'; detail: string };
export type Dimension = { id: string; label: string; score: number; max: number; detail: string };

export type Verdict = {
  score: number;
  /** Each line traces to a rule or to a line of the CV. */
  evidence: Evidence[];
  band: 'strong' | 'good' | 'fair' | 'weak';
  gates: Gate[];
  dimensions: Dimension[];
  highlights: string[];
  gaps: string[];
};

export type Evidence = { kind: 'cv' | 'posting' | 'preference'; label: string; detail: string };

const LEVELS: Record<string, number> = {
  native: 5, fluent: 4, c2: 5, c1: 4, advanced: 4, b2: 3, intermediate: 3, b1: 2, basic: 2, a2: 1, a1: 1,
};

const SENIORITY_ORDER = ['intern', 'junior', 'mid', 'senior', 'lead', 'staff', 'exec'];

const STOP = new Set(
  'the and for with you your our are will have has from this that they their who what when where how all any can may not but out job role team work working experience years year able within across into more than other such using use used our its it is be as at on in of to a an or we'.split(
    ' '
  )
);

function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}+#.\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOP.has(w));
}

function stem(w: string): string {
  return w.replace(/(ing|ed|es|s)$/, '');
}

const LANG_NAMES: Record<string, RegExp> = {
  german: /\b(german|deutsch)\b/gi,
  english: /\b(english|englisch)\b/gi,
  french: /\b(french|français|francais)\b/gi,
  spanish: /\b(spanish|español|espanol)\b/gi,
  italian: /\b(italian|italiano)\b/gi,
  dutch: /\b(dutch|nederlands)\b/gi,
  portuguese: /\b(portuguese|português)\b/gi,
  polish: /\b(polish|polski)\b/gi,
  arabic: /\b(arabic|العربية)\b/gi,
  turkish: /\b(turkish|türkçe)\b/gi,
  russian: /\b(russian|русский)\b/gi,
  chinese: /\b(chinese|mandarin)\b/gi,
  japanese: /\b(japanese)\b/gi,
};

const REQUIRED_LEVEL =
  /\b(fluent|fluency|native|business[- ]level|c1|c2|b2\+?|verhandlungssicher|fließend|fliessend|muttersprache)\b/i;

/** A required language the person has not declared at all is a veto, not a deduction. */
function languageGate(profile: Profile, text: string): Gate {
  const declared = new Map(profile.languages.map((l) => [l.lang.toLowerCase(), (l.level || '').toLowerCase()]));
  const hits: string[] = [];
  for (const [lang, re] of Object.entries(LANG_NAMES)) {
    re.lastIndex = 0;
    const m = text.match(re);
    if (!m) continue;
    // Look at the sentence around the mention: "German is a plus" is not a gate.
    const idx = text.search(re);
    const window = text.slice(Math.max(0, idx - 120), idx + 120);
    if (!REQUIRED_LEVEL.test(window)) continue;
    if (!declared.has(lang)) hits.push(`${lang} required, not on your profile`);
    else {
      const have = LEVELS[declared.get(lang) || ''] ?? 2;
      const need = /c1|c2|native|muttersprache|fluent|fluency|fließend|fliessend|verhandlungssicher/i.test(window) ? 4 : 2;
      if (have + 1 < need) hits.push(`${lang}: posting asks ${need >= 4 ? 'fluent' : 'working'}, you list ${declared.get(lang)}`);
    }
  }
  if (!hits.length) return { id: 'language', label: 'Language', status: 'pass', detail: 'No unmet language requirement found' };
  return { id: 'language', label: 'Language', status: 'fail', detail: hits.join(' · ') };
}

function locationGate(profile: Profile, job: JobRow): Gate {
  const loc = (job.location || '').toLowerCase();
  const isRemote = job.remote === 1 || /\bremote|anywhere|worldwide\b/.test(loc);
  const countries = profile.countries.map((c) => c.toUpperCase());
  const jobCountry = (job.country || '').toUpperCase();
  const anywhere = profile.remote_scope !== 'targets';

  if (isRemote) {
    // "Remote (US only)" is not remote for someone in Berlin.
    const restricted = /\b(us|usa|united states|canada|uk|emea|apac|latam)\s*(only|-only)\b/i.test(job.location || '');
    if (restricted && countries.length && !countries.some((c) => (job.location || '').toUpperCase().includes(c))) {
      return { id: 'location', label: 'Location', status: 'flag', detail: `Remote but restricted: ${job.location}` };
    }
    // You asked for France; a remote posting tied to a US contract is not that,
    // unless you said "anywhere" when you set up your targets. A remote posting
    // with no country at all is not evidence of being in France either.
    if (!anywhere && countries.length && (!jobCountry || !countries.includes(jobCountry))) {
      return {
        id: 'location',
        label: 'Location',
        status: 'fail',
        detail: jobCountry
          ? `Remote in ${jobCountry} — outside the countries you chose (${countries.join(', ')})`
          : 'Remote, country not stated — switch Remote to "Anywhere" to see these',
      };
    }
    return { id: 'location', label: 'Location', status: 'pass', detail: jobCountry ? `Remote in ${jobCountry}` : 'Remote, country not stated' };
  }
  if (!jobCountry) {
    // "Nieuwegein" is in the Netherlands, but this index cannot prove it, and a
    // country filter that quietly lets unprovable rows through is not a filter.
    return countries.length
      ? {
          id: 'location',
          label: 'Location',
          status: 'fail',
          detail: `Cannot confirm ${job.location || 'this location'} is in ${countries.join(', ')}`,
        }
      : { id: 'location', label: 'Location', status: 'flag', detail: `Country unclear (${job.location || 'no location'})` };
  }
  if (!countries.length) return { id: 'location', label: 'Location', status: 'pass', detail: `Open to ${jobCountry}` };
  if (countries.includes(jobCountry)) return { id: 'location', label: 'Location', status: 'pass', detail: jobCountry };
  return { id: 'location', label: 'Location', status: 'fail', detail: `${jobCountry} is outside your list (${countries.join(', ')})` };
}

function seniorityGate(profile: Profile, job: JobRow): Gate {
  const want = SENIORITY_ORDER.indexOf(profile.seniority || '');
  const got = SENIORITY_ORDER.indexOf(job.seniority || '');
  if (want < 0 || got < 0) return { id: 'seniority', label: 'Seniority', status: 'pass', detail: 'Not stated' };
  const diff = got - want;
  if (diff <= -2)
    return {
      id: 'seniority',
      label: 'Seniority',
      status: 'flag',
      detail: `${job.seniority} is below your level`,
    };
  if (diff <= 1) return { id: 'seniority', label: 'Seniority', status: 'pass', detail: `${job.seniority}` };
  if (diff === 2) return { id: 'seniority', label: 'Seniority', status: 'flag', detail: `${job.seniority} is a stretch` };
  return { id: 'seniority', label: 'Seniority', status: 'fail', detail: `${job.seniority} is far above ${profile.seniority}` };
}

function yearsGate(profile: Profile, job: JobRow): Gate {
  // The CV's date spans beat a number the user typed from memory.
  const declared = Number(profile.years) || 0;
  const fromCv = profile.cv_facts?.years ?? null;
  const have = Math.max(declared, fromCv || 0);
  const text = `${job.title}\n${job.description.slice(0, 2500)}`;
  const m = text.match(/\b(\d{1,2})\s*\+?\s*(?:-|–|to)?\s*\d{0,2}\s*years?\b/i);
  if (!m) return { id: 'experience', label: 'Experience', status: 'pass', detail: 'No explicit years' };
  const required = Number(m[1]);
  if (!have) return { id: 'experience', label: 'Experience', status: 'flag', detail: `Asks ${required}+ years; your CV has no dated history` };
  const source = fromCv && fromCv >= declared ? 'your CV' : 'your profile';
  if (required <= have + 1) return { id: 'experience', label: 'Experience', status: 'pass', detail: `Asks ${required}+, ${source} shows ${have}` };
  return { id: 'experience', label: 'Experience', status: 'fail', detail: `Asks ${required}+, ${source} shows ${have}` };
}

function excludeGate(profile: Profile, job: JobRow): Gate {
  const hay = `${job.title} ${job.company} ${job.description.slice(0, 1500)}`.toLowerCase();
  for (const bad of profile.exclude) {
    const b = bad.trim().toLowerCase();
    if (b && hay.includes(b)) return { id: 'exclude', label: 'Excluded', status: 'fail', detail: `Contains "${bad}"` };
  }
  return { id: 'exclude', label: 'Excluded', status: 'pass', detail: 'No excluded terms' };
}

export function scoreJob(job: JobRow, profile: Profile): Verdict {
  const gates: Gate[] = [
    excludeGate(profile, job),
    locationGate(profile, job),
    languageGate(profile, `${job.title}\n${job.description.slice(0, 8000)}`),
    seniorityGate(profile, job),
    yearsGate(profile, job),
  ];

  // Role fit is what the posting *is*, not how many words it shares. Titles
  // like "Sales Engineer" and "HSE Engineer" share only "engineer", and that
  // one word used to earn nearly half the dimension. Compare the words that
  // actually name the job instead, and let an exact target title score full.
  const ROLE_NOISE = new Set([
    'senior', 'sr', 'junior', 'jr', 'staff', 'lead', 'principal', 'head', 'chief',
    'vp', 'director', 'manager', 'engineer', 'developer', 'specialist', 'analyst',
    'consultant', 'officer', 'associate', 'assistant', 'intern', 'trainee', 'i',
    'ii', 'iii', 'iv', 'the', 'of', 'and', 'for', 'a', 'an', 'in',
  ]);
  const roleWords = (t: string) =>
    new Set(words(t).map(stem).filter((w) => w.length > 2 && !ROLE_NOISE.has(w)));
  const jobTitle = str(job.title).toLowerCase();
  const targets = [...(profile.titles || []), profile.headline].map((t) => str(t).toLowerCase()).filter(Boolean);
  // Only in one direction: the posting must contain the title you asked for.
  // The reverse test let the posting "Engineer" match the target "HSE
  // Engineer" and score full marks on a job with no subject at all.
  const exactTitle = targets.some((t) => t.length > 3 && jobTitle.includes(t));
  const titleWords = roleWords(`${job.title} ${job.department || ''}`);
  const targetWords = new Set<string>();
  for (const t of targets) for (const w of roleWords(t)) targetWords.add(w);
  const overlap = [...titleWords].filter((w) => targetWords.has(w)).length;
  const roleRatio = titleWords.size ? overlap / titleWords.size : 0;
  // "HSE Manager" against the target "HSE Engineer" shares one word, but that
  // word is the whole subject. When a posting carries *every* meaningful word
  // from one of your target titles, it is the same line of work.
  const domainHit = (profile.titles || []).some((t) => {
    const parts = [...roleWords(String(t))];
    return parts.length > 0 && parts.every((w) => titleWords.has(w));
  });
  const roleFit = exactTitle
    ? 35
    : domainHit
      ? Math.min(32, 24 + Math.round(roleRatio * 10))
      : Math.min(35, Math.round(roleRatio * 30) + (overlap > 0 ? 3 : 0));
  const seniorityGateResult = gates.find((g) => g.id === 'seniority');
  // Seniority lives in its own gate. Adding a bonus here made a sales role score
  // 4/35 on "role fit" for having the right seniority and no matching words.
  const seniorityBonus = 0;
  // A role two levels below the target is not a bad match, it is a different
  // job. Rank it down without pretending the words do not fit.
  const seniorityDowngrade = seniorityGateResult?.status === 'flag' ? 6 : 0;

  const descWords = new Set(words(job.description.slice(0, 12_000)).map(stem));
  const skills = (profile.skills || []).map((s) => String(s).trim()).filter(Boolean);
  const facts = profile.cv_facts || null;
  const cvBySkill = new Map<string, CvSkill>((facts?.skills || []).map((f) => [f.skill.toLowerCase(), f]));

  // Match the posting's raw text, not a stemmed bag: "Postgres" and
  // "PostgreSQL" are the same skill, and "Go" is not the verb.
  const haystack = `${job.title}\n${job.description.slice(0, 14_000)}`.toLowerCase();
  const inPosting = (term: string) => {
    const forms = [term, ...(SKILL_ALIASES[term] || [])];
    return forms.some((form) => {
      const escaped = form.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const left = /^[a-z0-9]/.test(form) ? '(?<![a-z0-9])' : '';
      const right = /[a-z0-9+#.]$/.test(form) ? '(?![a-z0-9+#])' : '';
      return new RegExp(`${left}${escaped}${right}`).test(haystack);
    });
  };
  const namedInCv = (term: string) => cvBySkill.get(term.toLowerCase()) || null;
  // A phrase like "HSE management" or "risk assessment" rarely appears verbatim.
  // Every significant word being there is evidence enough — an HSE posting that
  // says "health, safety and risk" has met the requirement.
  const phraseish = (term: string) => {
    const parts = words(term).map(stem);
    if (parts.length < 2) return false;
    return parts.every((w) => descWords.has(w));
  };


  const matched = skills.filter((t) => inPosting(t) || phraseish(t));
  const evidenced = matched.filter((t) => namedInCv(t));
  // A skill the CV can point at is worth more than one that merely shares a word
  // with the posting: this is the difference between "you match" and "we think".
  const weighted = matched.length + evidenced.length * 0.5;
  const skillFit = skills.length ? Math.min(30, Math.round((weighted / skills.length) * 30)) : 0;

  const evidence: Evidence[] = [];
  for (const term of evidenced.slice(0, 4)) {
    const hit = namedInCv(term)!;
    evidence.push({
      kind: 'cv',
      label: term,
      detail: `your CV, line ${hit.line}: "${hit.quote}"`,
    });
  }
  if (skills.length && !evidenced.length && matched.length) {
    evidence.push({
      kind: 'posting',
      label: 'Skills',
      detail: `${matched.length} of your skills appear in the posting, but none are confirmed by your CV text`,
    });
  }

  const locGate = gates.find((g) => g.id === 'location')!;
  const remoteOutsideTargets =
    job.remote === 1 && profile.countries.length > 0 && job.country && !profile.countries.map((c) => c.toUpperCase()).includes(job.country.toUpperCase());
  const locationFit = locGate.status === 'pass' ? (remoteOutsideTargets ? 12 : 20) : locGate.status === 'flag' ? 10 : 0;

  let compFit = 5;
  let compNote = 'Not stated';
  if (profile.min_salary && job.salary_min) {
    if (job.salary_min >= profile.min_salary) {
      compFit = 10;
      compNote = `${Math.round(job.salary_min / 1000)}k meets your floor`;
    } else if (job.salary_max && job.salary_max >= profile.min_salary) {
      compFit = 7;
      compNote = 'Range straddles your floor';
    } else {
      compFit = 0;
      compNote = 'Below your floor';
    }
  } else if (job.salary_min) {
    compFit = 6;
    compNote = 'Published, but you set no floor to compare it to';
  }

  const ageDays = job.posted_at ? Math.max(0, Math.floor((Date.now() - Date.parse(job.posted_at)) / 864e5)) : null;
  const fresh = ageDays === null ? 3 : ageDays <= 3 ? 5 : ageDays <= 10 ? 4 : ageDays <= 21 ? 2 : 1;

  const dimensions: Dimension[] = [
    { id: 'role', label: 'Role fit', score: Math.max(0, Math.min(35, roleFit + seniorityBonus - seniorityDowngrade)), max: 35, detail: overlap ? `${overlap} matching title terms` : 'No title overlap with your targets' },
    { id: 'skills', label: 'Skills match', score: skillFit, max: 30, detail: skills.length
      ? `${matched.length}/${skills.length} in the posting${evidenced.length ? `, ${evidenced.length} confirmed by your CV` : ''}`
      : 'Add skills to profile' },
    { id: 'location', label: 'Location', score: locationFit, max: 20, detail: locGate.detail },
    { id: 'comp', label: 'Compensation', score: compFit, max: 10, detail: compNote },
    { id: 'fresh', label: 'Freshness', score: fresh, max: 5, detail: ageDays === null ? 'No date' : `${ageDays}d old` },
  ];

  let score = dimensions.reduce((n, d) => n + d.score, 0);
  // A posting that names neither your titles nor your skills is not a fair
  // match just because it is remote and pays a wage. Take the floor away.
  if (roleFit < 5 && skillFit < 10) score -= 8;
  if (gates.some((g) => g.status === 'fail')) score = Math.min(score, 35);
  if (
    profile.needs_sponsorship &&
    job.description &&
    /no (visa )?sponsorship|unable to sponsor|not able to sponsor|cannot sponsor|without sponsorship|not in a position to sponsor/i.test(job.description)
  ) {
    gates.push({ id: 'visa', label: 'Visa', status: 'fail', detail: 'Posting says no sponsorship' });
    score = Math.min(score, 25);
  } else if (profile.needs_sponsorship) {
    gates.push({
      id: 'visa',
      label: 'Visa',
      status: /sponsor|relocation|blue card|visa support/i.test(job.description) ? 'pass' : 'flag',
      detail: /sponsor|relocation|blue card|visa support/i.test(job.description) ? 'Mentions sponsorship/relocation' : 'No mention of sponsorship',
    });
  }

  const band: Verdict['band'] = score >= 75 ? 'strong' : score >= 55 ? 'good' : score >= 35 ? 'fair' : 'weak';
  const highlights: string[] = [];
  if (matched.length) highlights.push(`Matches ${matched.slice(0, 4).join(', ')}`);
  if (job.salary_min) highlights.push(`Pays from ${Math.round(job.salary_min / 1000)}k ${job.currency || ''}`.trim());
  if (job.remote === 1) highlights.push('Remote');
  if (ageDays !== null && ageDays <= 3) highlights.push('Posted in the last 3 days');
  const gaps = dimensions.filter((d) => d.score / d.max < 0.4).map((d) => `${d.label}: ${d.detail}`);
  for (const g of gates) if (g.status === 'fail') gaps.unshift(`${g.label}: ${g.detail}`);
  for (const g of gates) if (g.status === 'flag') gaps.push(`${g.label}: ${g.detail}`);

  return { score, band, gates, dimensions, evidence: evidence.slice(0, 5), highlights: highlights.slice(0, 4), gaps: gaps.slice(0, 5) };
}

/** Empty-profile guard: a score built on nothing is worse than no score. */
export function profileReady(p: Profile | null | undefined): boolean {
  return !!p && (p.titles.length > 0 || p.headline.length > 0 || p.skills.length > 0);
}
