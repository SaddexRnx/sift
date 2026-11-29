/**
 * Turn a CV into a document that can be typeset.
 *
 * A CV arrives as plain text, and every service in this space eventually wants
 * to print it: a PDF for the portal, a preview in the browser, a check against
 * the posting. Rendering raw lines works, but a parsed CV renders far better —
 * the dates line up on the right, bullets hang, headings are headings.
 *
 * The parser is deliberately conservative. When it cannot tell what a line is,
 * it keeps the line exactly as written in a text block, because a faithful CV
 * that looks plain beats a pretty one that moved a job to the wrong employer.
 * Nothing here invents a fact; tailoring only reorders what the CV already says.
 */
import type { Profile } from './rules.ts';
import type { JobRow } from './upsert.ts';
import { analyse, tailoredSummary } from './tailor.ts';
import { postingSkills } from './tailor.ts';

export type ResumeEntry = { title: string; org: string; dates: string; meta: string; bullets: string[] };

export type ResumeBlock =
  | { kind: 'paragraph'; text: string }
  | { kind: 'bullets'; items: string[] }
  | { kind: 'entry'; entry: ResumeEntry }
  | { kind: 'line'; text: string; strong?: boolean };

export type ResumeSection = { id: string; heading: string; blocks: ResumeBlock[] };
export type ResumeContact = { name: string; title: string; details: string[] };

export type ResumeDoc = {
  contact: ResumeContact;
  summary: { text: string; tailored: boolean } | null;
  sections: ResumeSection[];
  /** True when headings were found and the CV was parsed into entries. */
  structured: boolean;
  lineCount: number;
};

export type BuildOptions = { name?: string; job?: (JobRow & { id?: number }) | null; cvText?: string };

const MONTH = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?';
const YEAR = '(?:19|20)\\d{2}';
const POINT = `(?:${MONTH}\\s+)?${YEAR}`;
const RANGE_RE = new RegExp(`(${POINT})\\s*(?:[-\u2013\u2014]|to|until|bis)\\s*(present|current|now|today|${POINT})`, 'i');
const SINGLE_DATE_RE = new RegExp(`^${POINT}$`, 'i');
const BULLET_RE = /^\s*(?:[\u2022\u25aa\u2023\u2043\-\*\u2013\u2014>]|\d{1,2}[.)])\s+/;
const PHONE_RE = /(?:\+\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)[\s.-]?)?\d[\d\s.-]{6,}\d/;
const EMAIL_RE = /[\w.+-]+@[\w-]+\.[\w.-]+/;
const URL_RE = /(?:https?:\/\/|www\.|linkedin\.com\/|github\.com\/)[^\s|,;]+/i;

const HEADINGS: Array<{ re: RegExp; id: string; label: string }> = [
  { re: /^(?:professional\s+|career\s+)?(?:summary|profile|objective|about\s+me|about)$/i, id: 'summary', label: 'Summary' },
  { re: /^(?:work|professional|employment|relevant|industry)?\s*(?:experience|history|background)$/i, id: 'experience', label: 'Experience' },
  { re: /^(?:education|academic\s+background|qualifications?|training)$/i, id: 'education', label: 'Education' },
  { re: /^(?:technical\s+|core\s+|key\s+)?(?:skills?|competenc(?:y|ies)|expertise|stack|technologies|toolkit)$/i, id: 'skills', label: 'Skills' },
  { re: /^(?:projects?|portfolio|side\s+projects?|open\s*source)$/i, id: 'projects', label: 'Projects' },
  { re: /^(?:certifications?|certificates?|licen[cs]es?|courses?|credentials)$/i, id: 'certifications', label: 'Certifications' },
  { re: /^(?:languages?|language\s+skills)$/i, id: 'languages', label: 'Languages' },
  { re: /^(?:publications?|talks?|writing|articles?)$/i, id: 'publications', label: 'Publications' },
  { re: /^(?:awards?|honou?rs?|achievements?)$/i, id: 'awards', label: 'Awards' },
  { re: /^(?:volunteer(?:ing)?|community|social\s+impact)$/i, id: 'volunteering', label: 'Volunteering' },
  { re: /^(?:interests?|hobbies|beyond\s+work)$/i, id: 'interests', label: 'Interests' },
  { re: /^(?:references?|referees?)$/i, id: 'references', label: 'References' },
];

const clean = (text: string) => String(text || '').replace(/\s+/g, ' ').trim();
const stripBullet = (text: string) => text.replace(BULLET_RE, '').trim();
const clamp = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}\u2026` : text);

function headingFor(line: string): { id: string; label: string } | null {
  const text = clean(line).replace(/[:\uFF1A]$/, '');
  if (!text || text.length > 48) return null;
  if (text.split(/\s+/).length > 5) return null;
  if (/[.!?]$/.test(text)) return null;
  const hit = HEADINGS.find((h) => h.re.test(text));
  return hit ? { id: hit.id, label: hit.label } : null;
}

/**
 * Only "Title at Company" is split with confidence. "Acme \u2014 Engineer" and
 * "Engineer \u2014 Acme" are equally common and indistinguishable, so the line is
 * kept whole: one faithful line beats two confidently wrong fields.
 */
const ROLE_WORD = /\b(engineer|developer|designer|manager|director|lead|architect|scientist|analyst|consultant|specialist|intern|officer|founder|owner|administrator|coordinator|researcher|writer|producer)\b/i;

function splitRoleOrg(text: string): { title: string; org: string } {
  const value = clean(text).replace(/[,;|]+$/, '').trim();
  const at = value.match(/^(.{2,90}?)\s+(?:at|@)\s+(.{2,90})$/);
  if (at) return { title: at[1].trim(), org: at[2].trim() };
  // "Company \u2014 Role" is the other common shape. Only split when exactly one
  // side reads as a job title; otherwise the line stays as written.
  const dash = value.match(/^(.{2,90}?)\s*[\u2014\u2013|]\s*(.{2,90})$/);
  if (dash) {
    const leftTitle = ROLE_WORD.test(dash[1]);
    const rightTitle = ROLE_WORD.test(dash[2]);
    if (!leftTitle && rightTitle) return { title: dash[2].trim(), org: dash[1].trim() };
    if (leftTitle && !rightTitle) return { title: dash[1].trim(), org: dash[2].trim() };
  }
  return { title: value, org: '' };
}

/** The date range in a line, if any, and the line without it. */
export function readDates(line: string): { range: string; rest: string } | null {
  const text = clean(line);
  const range = text.match(RANGE_RE);
  if (range) {
    let rest = (text.slice(0, range.index) + ' ' + text.slice((range.index || 0) + range[0].length)).replace(/\s+/g, ' ').trim();
    rest = rest.replace(/^[\s|,\u2013\u2014-]+|[\s|,\u2013\u2014-]+$/g, '').trim();
    return { range: clean(range[0]), rest };
  }
  if (text.length <= 32 && SINGLE_DATE_RE.test(text)) return { range: text, rest: '' };
  return null;
}

function looksLikeName(line: string): boolean {
  const text = clean(line);
  if (text.length < 3 || text.length > 48) return false;
  if (/[@\d]/.test(text)) return false;
  if (headingFor(text)) return false;
  const words = text.replace(/[.,]/g, '').split(/\s+/);
  return words.length >= 2 && words.length <= 5 && words.every((w) => /^[A-Z\u00c0-\u024f][a-z\u00e0-\u024f'\u2019-]+$/.test(w));
}

function splitContactLine(line: string): string[] {
  return clean(line)
    .split(/\s*[|\u00b7\u2022]\s*/)
    .map((part) => part.trim())
    .filter(Boolean);
}

export function parseResume(cvText: string, fallbackName = 'Your name'): ResumeDoc {
  const raw = String(cvText || '').replace(/\r\n?/g, '\n');
  const lines = raw.split('\n').map((l) => l.replace(/\s+$/, ''));
  const nonEmpty = lines.map((text, index) => ({ text: text.trim(), index })).filter((l) => l.text.length > 0);

  const contact: ResumeContact = { name: '', title: '', details: [] };
  let cursor = 0;
  const headerLimit = nonEmpty.findIndex((l) => pageHeading(l.text)) ;
  const headerEnd = headerLimit > 0 ? headerLimit : Math.min(nonEmpty.length, 12);
  while (cursor < headerEnd) {
    const line = nonEmpty[cursor].text;
    if (!contact.name && looksLikeName(line)) {
      contact.name = clean(line);
      cursor++;
      continue;
    }
    const isContact = EMAIL_RE.test(line) || PHONE_RE.test(line) || URL_RE.test(line) || /,\s*[A-Z\u00c0-\u024f]/.test(line);
    if (isContact) {
      for (const piece of splitContactLine(line).slice(0, 4)) {
        if (contact.details.length < 6 && !contact.details.includes(piece)) contact.details.push(clamp(piece, 120));
      }
      cursor++;
      continue;
    }
    if (!contact.title && line.length <= 90 && !/[.]$/.test(line) && !headingFor(line)) {
      contact.title = clamp(clean(line), 90);
      cursor++;
      continue;
    }
    break;
  }

  // Headings may appear anywhere below the header; everything before the first
  // one is prose that belongs to the top of the document.
  const sections: ResumeSection[] = [];
  let current: ResumeSection | null = null;
  let preface: string[] = [];

  const flushPreface = () => {
    if (!preface.length) return;
    sections.push({ id: 'preface', heading: '', blocks: [{ kind: 'paragraph', text: preface.join(' ') }] });
    preface = [];
  };

  for (let i = headerEnd; i < nonEmpty.length; i++) {
    const line = nonEmpty[i].text;
    const heading = pageHeading(line);
    if (heading) {
      flushPreface();
      current = { id: heading.id, heading: heading.label.toUpperCase(), blocks: [] };
      sections.push(current);
      continue;
    }
    if (!current) {
      preface.push(line);
      continue;
    }
    pushLine(current, line, nonEmpty[i + 1]?.text || '');
  }
  flushPreface();

  const structured = sections.some((s) => s.id !== 'preface' && s.blocks.some((b) => b.kind === 'entry' || b.kind === 'bullets' || b.kind === 'paragraph'));
  if (!structured) {
    return flowResume(raw, contact, fallbackName);
  }

  if (!contact.name) contact.name = fallbackName;
  const summarySection = sections.find((s) => s.id === 'summary');
  const summaryText = summarySection
    ? summarySection.blocks.map((b) => (b.kind === 'paragraph' ? b.text : b.kind === 'line' ? b.text : b.kind === 'bullets' ? b.items.join(' ') : '')).join(' ').trim()
    : '';
  const summary = summaryText ? { text: summaryText, tailored: false } : null;

  return {
    contact,
    summary,
    sections: sections.filter((s) => s.id !== 'summary' && s.blocks.length > 0),
    structured,
    lineCount: nonEmpty.length,
  };
}

/** Headings are matched after colons and decorations are removed. */
function pageHeading(line: string): { id: string; label: string } | null {
  const text = clean(line).replace(/^[-\u2013\u2014=#]+\s*/, '');
  const direct = headingFor(text);
  if (direct) return direct;
  // A heading with a trailing rule on the same line, e.g. EXPERIENCE ----
  const trimmed = text.replace(/\s*[-\u2013\u2014=_]{3,}\s*$/, '');
  return trimmed !== text ? headingFor(trimmed) : null;
}

function pushLine(section: ResumeSection, line: string, next = '') {
  const nextDate = next ? readDates(next) : null;
  const bullet = BULLET_RE.test(line);
  const date = readDates(line);
  const last = section.blocks[section.blocks.length - 1];
  const lastEntry = last && last.kind === 'entry' ? last.entry : null;

  if (date && !bullet) {
    if (lastEntry && !lastEntry.dates) {
      lastEntry.dates = date.range;
      if (date.rest) lastEntry.org = lastEntry.org ? `${lastEntry.org} \u00b7 ${date.rest}` : date.rest;
      return;
    }
    const role = date.rest ? splitRoleOrg(date.rest) : { title: '', org: '' };
    // A role line on its own line above the dates belongs to this entry, not to
    // the paragraph before it.
    const before = section.blocks[section.blocks.length - 1];
    let title = role.title;
    let org = role.org;
    if (!title && before && before.kind === 'paragraph' && before.text.length <= 110 && !/[.!?]$/.test(before.text)) {
      section.blocks.pop();
      const carried = splitRoleOrg(before.text);
      title = carried.title;
      org = org || carried.org;
    }
    section.blocks.push({ kind: 'entry', entry: { title, org, dates: date.range, meta: '', bullets: [] } });
    return;
  }

  if (bullet) {
    const item = clamp(stripBullet(line), 320);
    if (lastEntry) {
      lastEntry.bullets.push(item);
      return;
    }
    if (last && last.kind === 'bullets') {
      last.items.push(item);
      return;
    }
    section.blocks.push({ kind: 'bullets', items: [item] });
    return;
  }

  if (lastEntry && !lastEntry.title) {
    const role = splitRoleOrg(line);
    lastEntry.title = clamp(role.title, 120);
    if (role.org) lastEntry.org = role.org;
    return;
  }

  // A short role line directly above a date opens the next entry, even when the
  // previous entry already has bullets. Without this, the second job in a CV
  // became the last bullet of the first.
  if (lastEntry && nextDate && line.length <= 110 && !/[.!?]$/.test(line) && !/^[a-z]/.test(line)) {
    const role = splitRoleOrg(line);
    section.blocks.push({
      kind: 'entry',
      entry: { title: clamp(role.title, 120), org: role.org, dates: '', meta: '', bullets: [] },
    });
    return;
  }

  if (lastEntry && line.length < 90 && !/[.]$/.test(line) && lastEntry.bullets.length === 0) {
    lastEntry.meta = lastEntry.meta ? `${lastEntry.meta} \u00b7 ${clamp(line, 90)}` : clamp(line, 90);
    return;
  }

  if (lastEntry) {
    lastEntry.bullets.push(clamp(line, 320));
    return;
  }

  if (line.length < 90 && !/[.!?]$/.test(line) && last && last.kind === 'line') {
    section.blocks.push({ kind: 'entry', entry: { title: clamp(line, 120), org: '', dates: '', meta: '', bullets: [] } });
    return;
  }

  section.blocks.push({ kind: 'paragraph', text: clamp(line, 700) });
}

/**
 * A CV with no recognisable headings still prints well: capitals become
 * headings, bullet marks become bullets, and everything else keeps its order.
 */
function flowResume(raw: string, contact: ResumeContact, fallbackName: string): ResumeDoc {
  const lines = raw.split('\n').map((l) => l.trim());
  const sections: ResumeSection[] = [];
  let current: ResumeSection = { id: 'flow', heading: '', blocks: [] };
  sections.push(current);
  const skip = new Set<number>();
  lines.forEach((line, i) => {
    if (!line) return;
    if (contact.name && line === contact.name) { skip.add(i); return; }
    if (contact.title && line === contact.title) { skip.add(i); return; }
    if (contact.details.includes(clamp(clean(line), 120))) { skip.add(i); return; }
  });
  lines.forEach((line, i) => {
    if (!line || skip.has(i)) return;
    const caps = clean(line);
    if (caps.length <= 40 && caps === caps.toUpperCase() && /[A-Z\u00c0-\u00de]{3}/.test(caps) && !/\d{4}/.test(caps)) {
      current = { id: `flow-${i}`, heading: caps, blocks: [] };
      sections.push(current);
      return;
    }
    const date = readDates(line);
    if (date && line.length <= 120) {
      current.blocks.push({ kind: 'line', text: clean(line), strong: true });
      return;
    }
    if (BULLET_RE.test(line)) {
      const last = current.blocks[current.blocks.length - 1];
      const item = clamp(stripBullet(line), 320);
      if (last && last.kind === 'bullets') last.items.push(item);
      else current.blocks.push({ kind: 'bullets', items: [item] });
      return;
    }
    current.blocks.push({ kind: 'line', text: clamp(clean(line), 700) });
  });
  if (!contact.name) contact.name = fallbackName;
  return {
    contact,
    summary: null,
    sections: sections.filter((s) => s.blocks.length > 0 || s.heading),
    structured: false,
    lineCount: lines.filter(Boolean).length,
  };
}

/**
 * The resume for one person, optionally aimed at one posting.
 *
 * Tailoring here is reordering only: skills the posting names come first,
 * bullets that mention them move up inside their own job. The text is never
 * rewritten, so every line still points at the CV it came from.
 */
export function buildResume(profile: Profile, options: BuildOptions = {}): ResumeDoc {
  const doc = parseResume(options.cvText || profile.cv_text, options.name || 'Your name');
  if (!doc.contact.title && profile.headline) doc.contact.title = profile.headline;
  if (profile.location && !doc.contact.details.some((d) => d.toLowerCase().includes(profile.location.toLowerCase()))) {
    doc.contact.details = [profile.location, ...doc.contact.details].slice(0, 6);
  }

  const job = options.job || null;
  if (!job) return doc;

  const terms = postingSkills(job, 18);
  const analysis = analyse(profile, job);
  const summary = tailoredSummary(profile, job);
  doc.summary = { text: summary, tailored: true };

  const relevant = (text: string): number => {
    const hay = text.toLowerCase();
    return terms.reduce((n, term) => (hay.includes(term.toLowerCase()) ? n + 1 : n), 0);
  };

  for (const section of doc.sections) {
    for (const block of section.blocks) {
      if (block.kind === 'entry') {
        if (block.entry.bullets.length > 1) {
          block.entry.bullets = block.entry.bullets
            .map((text, index) => ({ text, index, score: relevant(text) }))
            .sort((a, b) => b.score - a.score || a.index - b.index)
            .map((b) => b.text);
        }
      }
    }
    if (section.id === 'skills') {
      section.blocks = section.blocks.map((block) => {
        if (block.kind === 'bullets') {
          return { ...block, items: [...block.items].sort((a, b) => relevant(b) - relevant(a)) };
        }
        if (block.kind === 'paragraph') {
          const parts = block.text.split(/\s*[,;|]\s*/).filter(Boolean);
          if (parts.length > 2) return { ...block, text: [...parts].sort((a, b) => relevant(b) - relevant(a)).join(' \u00b7 ') };
        }
        return block;
      });
    }
  }

  if (!doc.sections.some((s) => s.id === 'skills')) {
    const fromCv = (profile.cv_facts?.skills || []).map((s) => s.skill);
    const listed = (profile.skills || []).map(String);
    const merged: string[] = [];
    for (const skill of [...analysis.matched.map((m) => m.skill), ...fromCv, ...listed]) {
      if (skill && !merged.some((m) => m.toLowerCase() === skill.toLowerCase())) merged.push(skill);
    }
    if (merged.length) {
      doc.sections.splice(Math.min(1, doc.sections.length), 0, {
        id: 'skills',
        heading: 'SKILLS',
        blocks: [{ kind: 'paragraph', text: merged.slice(0, 24).join(' \u00b7 ') }],
      });
    }
  }

  return doc;
}

export type { Profile };