/**
 * Tailoring, without a model.
 *
 * A letter assembled from your own achievements is not a weaker version of an
 * LLM's — for a recruiter it is a stronger one, because every claim maps to a
 * line you can defend in the interview. So the local path is the default and
 * the model is the upgrade, not the other way round.
 *
 * The rules here are the same as everywhere else in this app: quote the CV,
 * never invent, and say plainly when something is missing.
 */
import type { Profile } from './rules.ts';
import type { JobRow } from './upsert.ts';
import type { CvFacts, CvSkill } from './cv.ts';
import { cvCoverage } from './cv.ts';
import { SKILL_LIST, SKILL_ALIASES } from './catalog.ts';
import { softenDashes } from './text.ts';

export type TailorAnalysis = {
  coverage: number;
  matched: CvSkill[];
  missing: string[];
  posture: 'strong' | 'close' | 'stretch';
  notes: string[];
  /** False when the posting is not in English: coverage is not a fair verdict. */
  english: boolean;
  /** True when the board published a listing row with no body to read. */
  thin: boolean;
};

/**
 * The skills a posting actually asks for, in the posting's order of emphasis.
 *
 * Only vocabulary skills count. "senior", "platform" and "build" are not skills,
 * and treating them as such produces a letter that apologises for not knowing
 * the word "senior".
 */
export function postingSkills(job: JobRow, limit = 14): string[] {
  const hay = `${job.title}
${job.description.slice(0, 20_000)}`.toLowerCase();
  const title = job.title.toLowerCase();

  const hits: Array<{ skill: string; count: number; inTitle: number; first: number }> = [];
  for (const skill of SKILL_LIST) {
    const forms = [skill, ...(SKILL_ALIASES[skill] || [])];
    let count = 0;
    let first = -1;
    let inTitle = 0;
    for (const form of forms) {
      const re = new RegExp(boundary(form.toLowerCase()), 'g');
      const found = hay.match(re);
      if (found) {
        count += found.length;
        const at = hay.indexOf(form.toLowerCase());
        if (at >= 0 && (first < 0 || at < first)) first = at;
      }
      if (new RegExp(boundary(form.toLowerCase())).test(title)) inTitle = 1;
    }
    if (count) hits.push({ skill, count, inTitle, first });
  }

  return hits
    .sort((a, b) => b.inTitle - a.inTitle || b.count - a.count || a.first - b.first)
    .slice(0, limit)
    .map((h) => h.skill);
}

/** A token with the boundaries that survive "C++", "C#", ".NET" and "Node.js". */
function boundary(text: string): string {
  const escaped = text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const left = /^[a-z0-9]/.test(text) ? '(?<![a-z0-9])' : '';
  const right = /[a-z0-9+#.]$/.test(text) ? '(?![a-z0-9+#])' : '';
  return `${left}${escaped}${right}`;
}

const NOT_ENGLISH = /(und|oder|der|die|das|für|mit|deine|dein|wir|sie|bei|als|aus|nicht|eine|einen|pour|avec|nous|vous|des|les|und|de|la|el|los|con|para)/gi;

/** Rough share of a text that is English function words, 0..1. */
function englishShare(text: string): number {
  const words = text.toLowerCase().split(/[^a-zà-ÿ]+/).filter((w) => w.length > 2);
  if (!words.length) return 1;
  const english = new Set(['the', 'and', 'for', 'with', 'you', 'your', 'our', 'will', 'have', 'experience', 'work', 'team', 'role', 'we', 'are', 'is', 'to', 'of', 'in', 'on']);
  const hits = words.filter((w) => english.has(w)).length;
  const foreign = (text.match(NOT_ENGLISH) || []).length;
  return Math.max(0, Math.min(1, hits / Math.max(8, words.length * 0.12) - foreign / Math.max(40, words.length)));
}

export function analyse(profile: Profile, job: JobRow): TailorAnalysis {
  const facts = profile.cv_facts || null;
  const terms = postingSkills(job, 16);
  const { matched, missing } = cvCoverage(facts, terms);
  // A body shorter than a paragraph is a listing row, not a posting. Guessing a
  // language from a title and then declaring 0% coverage is a lie either way.
  const thin = String(job.description || '').trim().length < 200;
  const english = thin ? true : englishShare(`${job.title} ${job.description.slice(0, 2500)}`) >= 0.35;

  const coverage = terms.length ? Math.round((matched.length / terms.length) * 100) : 0;
  const posture: TailorAnalysis['posture'] = coverage >= 55 ? 'strong' : coverage >= 30 ? 'close' : 'stretch';

  const notes: string[] = [];
  const titleWords = new Set(job.title.toLowerCase().split(/\W+/).filter((w) => w.length > 3));
  const cvTitles = (facts?.titles || []).join(' ').toLowerCase();
  const aligned = [...titleWords].filter((w) => cvTitles.includes(w)).length;
  if (facts?.titles?.length) {
    notes.push(
      aligned
        ? `Your CV already uses this job's title vocabulary (${[...titleWords].slice(0, 3).join(', ')}) — lead with it.`
        : `Your CV titles do not repeat "${job.title}". Use the posting's words in your summary, not new ones.`
    );
  }
  if (facts?.years) {
    notes.push(`Dated history reads as ${facts.years} years of experience; the scorer uses that figure, not a guess.`);
  }
  if (thin) {
    notes.push(
      'This board published a listing row without the posting text, so there is nothing here to tailor against. Open the original before writing — the title is all this row knows.'
    );
  } else if (!english) {
    // Translation is the model's job, not this one's. Say what is true.
    notes.push(
      'This posting is not in English, so the term list below is short and the coverage figure is not a fair verdict. Read the posting yourself before trusting the percentage.'
    );
  } else if (missing.length) {
    const small = missing.slice(0, 4).join(', ');
    notes.push(
      `Not evidenced anywhere in your CV: ${small}. Either add a line to the CV that proves it, or leave it out of the letter — do not claim it.`
    );
  } else if (terms.length) {
    notes.push('Every term the posting emphasises has a line behind it in your CV.');
  }
  if (!facts) notes.push('No CV on file, so nothing here can be evidenced. Upload it first.');

  return { coverage, matched, missing: english && !thin ? missing : [], posture, notes: notes.map(softenDashes), english, thin };
}

export type LetterOpts = { tone?: string; length?: 'short' | 'standard'; emphasis?: string[] };

/**
 * A letter built from three ingredients only: the posting's language, the CV's
 * own sentences, and the analysis above.
 */
export function draftLocalLetter(profile: Profile, job: JobRow, opts: LetterOpts = {}): string {
  const facts = profile.cv_facts || null;
  const analysis = analyse(profile, job);
  const tone = opts.tone === 'warm' ? 'warm' : 'direct';
  const short = opts.length === 'short';

  const company = clean(job.company || 'your team');
  const role = clean(job.title || 'this role');
  const greeting = `Dear ${company} hiring team,`;

  // Only evidence the CV can actually support belongs in the opener. The
  // posting's unmatched terms go in the honest gap note below, not a claim.
  const postingWords = analysis.matched.slice(0, 3).map((m) => m.skill);
  const openers = short
    ? [
        `I am applying for ${role}.`,
        `I would like to apply for ${role}.`,
      ]
    : [
        postingWords.length
          ? `I am applying for ${role}. The parts of it that matter most — ${listWords(postingWords)} — are where I have spent the last few years.`
          : `I am applying for ${role}, and I will keep this short because the posting does not say much.`,
        postingWords.length
          ? `I am writing about ${role}. What the posting describes is close to the work I do now: ${listWords(postingWords)}.`
          : `I am writing about ${role}.`,
      ];

  const evidence = pickEvidence(facts, job, short ? 2 : 3);
  const evidenceLines = evidence.map((e) => `- ${e}`);

  const skills = analysis.matched.slice(0, short ? 4 : 6).map((s) => s.skill);
  const emphasis = (opts.emphasis || []).filter(Boolean).slice(0, 6);
  const skillLine = skills.length
    ? `You will find ${listWords(skills)} in my day-to-day work, not just on a list${emphasis.length ? `, and ${listWords(emphasis)} is where I want to go deeper` : ''}.`
    : '';

  const closing =
    tone === 'warm'
      ? `I would be glad to talk about how this maps to what ${company} is building. Thank you for reading.`
      : `Happy to walk through any of this in more detail. Thank you for your time.`;

  const gap = analysis.missing.length && !short
    ? `A note on fit: ${listWords(analysis.missing.slice(0, 2))} are not evidenced in the CV I have shared, so I will not claim them here. The experience I can point to is ${listWords(skills.slice(0, 2))}.`
    : '';

  const letter = [
    greeting,
    '',
    openers[0],
    '',
    ...(evidenceLines.length ? ['A few things I have actually done:', ...evidenceLines, ''] : []),
    ...(skillLine ? [skillLine, ''] : []),
    ...(gap ? [gap, ''] : []),
    closing,
    '',
    profile.headline ? `${profile.headline}` : '',
    profile.location ? `${profile.location}` : '',
  ]
    .filter((line, i, arr) => !(line === '' && arr[i - 1] === ''))
    .join('\n')
    .trim();

  return softenDashes(letter);
}

/** Two sentences for the top of a tailored CV. */
export function tailoredSummary(profile: Profile, job: JobRow): string {
  const facts = profile.cv_facts || null;
  const analysis = analyse(profile, job);
  const role = clean(job.title || 'engineer');
  const years = facts?.years ? `${facts.years} years` : profile.years ? `${profile.years} years` : null;
  const skills = analysis.matched.slice(0, 4).map((s) => s.skill);
  // The posting's title as the subject read as a claim about the candidate
  // ("Senior Backend Engineer, Storage Platform with 12.5 years…"). Lead with
  // the person applying, not with the advert.
  const who =
    profile.headline && !profile.headline.toLowerCase().includes(role.toLowerCase())
      ? `${capitalise(profile.headline)} applying for ${role}`
      : `Applying for ${role}`;
  const first = `${who}${years ? `, with ${years} of experience` : ''}`;

  const second = skills.length
    ? `The posting leans on ${listWords(skills)}, and ${analysis.matched[0] ? `a line in the CV backs the first of them: "${trim(analysis.matched[0].quote, 110)}"` : 'the CV below covers them'}.`
    : "The CV below lists the work this role draws on; the posting's own terms are not in it yet.";

  return `${capitalise(first)}. ${second}`;
}

// ─── helpers ────────────────────────────────────────────────────────────────

/** CV lines with a number in them: the only ones worth quoting in a letter. */
function pickEvidence(facts: CvFacts | null, job: JobRow, count: number): string[] {
  if (!facts) return [];
  const terms = postingSkills(job, 10);
  const scored = facts.metrics
    .map((m) => {
      const lower = m.quote.toLowerCase();
      const hits = terms.filter((t) => lower.includes(t)).length;
      const numeric = /\d/.test(lower) ? 2 : 0;
      return { quote: m.quote, score: hits * 3 + numeric };
    })
    .filter((m) => m.quote.length > 24)
    .sort((a, b) => b.score - a.score);

  // A bare skills list is not an achievement. "A few things I have actually
  // done: - HSE management, risk assessment, ..." reads like a keyword dump and
  // wastes the one paragraph the reader will remember.
  const isList = (line: string) => {
    const parts = line.replace(/\.$/, '').split(/,\s*|;\s*/).filter(Boolean);
    if (parts.length < 4) return false;
    const short = parts.filter((part) => part.trim().split(/\s+/).length <= 3).length;
    return short / parts.length >= 0.8;
  };
  const useful = (line: string) => line.length > 24 && !isList(line);

  const out = scored
    .map((m) => sentence(m.quote))
    .filter(useful)
    .slice(0, count);
  if (out.length < count) {
    for (const s of facts.skills) {
      if (out.length >= count) break;
      const line = sentence(s.quote);
      if (useful(line) && !out.includes(line)) out.push(line);
    }
  }
  return out;
}

function sentence(text: string): string {
  const t = text.replace(/\s+/g, ' ').replace(/^[-•*·]\s*/, '').trim();
  const clipped = trim(t.replace(/[.;]+$/, ''), 170);
  return `${clipped.charAt(0).toUpperCase()}${clipped.slice(1)}.`;
}

function listWords(items: string[]): string {
  const clean = items.map((i) => i.trim()).filter(Boolean);
  if (clean.length <= 1) return clean[0] || '';
  if (clean.length === 2) return `${clean[0]} and ${clean[1]}`;
  return `${clean.slice(0, -1).join(', ')} and ${clean[clean.length - 1]}`;
}

function trim(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function clean(text: string): string {
  return String(text || '').replace(/\s+/g, ' ').trim();
}
