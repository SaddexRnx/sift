/**
 * The short facts on a swipe card, read out of the posting when it is dealt.
 * No model: headings, a skill list and one number. A deal is 120 postings, so
 * working them out on the way out costs less than storing them for every row.
 */
import { normTitle } from './normalize.ts';

const SKILLS: Array<[string, RegExp]> = [
  ['TypeScript', /\btypescript\b/i], ['JavaScript', /\bjavascript\b/i], ['Python', /\bpython\b/i],
  ['Java', /\bjava\b(?!script)/i], ['C#', /\bc#|\bcsharp\b/i], ['C++', /\bc\+\+/i], ['Go', /\bgolang\b/i],
  ['Rust', /\brust\b/i], ['PHP', /\bphp\b/i], ['Ruby', /\bruby\b/i], ['Swift', /\bswift(?:ui)?\b/i],
  ['Kotlin', /\bkotlin\b/i], ['SQL', /\bsql\b/i], ['PostgreSQL', /\bpostgres(?:ql)?\b/i],
  ['React', /\breact(?:\.js|js)?\b(?!\s+to\b)/i], ['Angular', /\bangular\b/i], ['Vue', /\bvue(?:\.js|js)?\b/i],
  ['Node.js', /\bnode\.?js\b/i], ['AWS', /\baws\b/i], ['Azure', /\bazure\b/i], ['GCP', /\bgcp\b|google cloud/i],
  ['Kubernetes', /\bkubernetes\b|\bk8s\b/i], ['Docker', /\bdocker\b/i], ['Terraform', /\bterraform\b/i],
  ['Linux', /\blinux\b/i], ['Machine learning', /machine learning/i], ['Excel', /\b(?:ms |microsoft )?excel\b(?!\s+(?:at|in)\b)/],
  ['SAP', /\bSAP\b/], ['Salesforce', /\bsalesforce\b/i], ['Figma', /\bfigma\b/i], ['Power BI', /\bpower ?bi\b/i],
  ['Tableau', /\btableau\b/i], ['AutoCAD', /\bautocad\b/i], ['SEO', /\bSEO\b/], ['Jira', /\bjira\b/i],
  ['German', /\bgerman\b|deutschkenntnisse/i], ['French', /\bfrench\b|\bfrançais\b/i], ['Spanish', /\bspanish\b/i],
  ['Arabic', /\barabic\b/i], ['Forklift', /\bforklift\b|staplerschein/i], ["Driving licence", /driv(?:er'?s|ing) licen[cs]e|führerschein/i],
];

export function skillsIn(text: string, limit = 3): string[] {
  const found: Array<[number, string]> = [];
  for (const [name, re] of SKILLS) {
    const at = text.search(re);
    if (at >= 0) found.push([at, name]);
  }
  // In the order the posting mentions them: what it asks for first.
  return found.sort((a, b) => a[0] - b[0]).slice(0, limit).map(([, name]) => name);
}

export function yearsIn(text: string): number | null {
  const m = /(\d{1,2})\s*\+?\s*(?:(?:-|–|to|bis|à)\s*\d{1,2}\s*)?\+?\s*(?:years?|yrs?|jahren?|ans|años|års?)[^.\n]{0,40}?(?:experience|erfahrung|expérience|experiencia|erfarenhet)/i.exec(text);
  const n = m ? Number(m[1]) : 0;
  return n >= 1 && n <= 15 ? n : null;
}

const DUTIES = /^(?:(?:key |main |your |job )?(?:responsibilities|duties)(?: and \w+)?|what (?:you['’]?ll|you will) (?:do|be doing|work on)|what you do|your (?:role|tasks|mission|impact)|the role|in this role,? you(?: will|['’]ll)?|(?:deine|ihre|unsere) aufgaben|aufgaben(?:gebiet)?|das erwartet (?:dich|sie)|(?:vos|tes) missions|missions|arbetsuppgifter|ansvarsområden|funciones|responsabilidades)\b/i;

/**
 * The first line of the duties section, or nothing. Never the company's own
 * introduction: a posting with no such section gets no line.
 */
export function dutyLine(description: string, max = 100): string | null {
  const lines = description.split('\n').map((line) => line.replace(/^[\s•\-–*·]+/, '').trim());
  for (let i = 0; i < lines.length; i++) {
    const heading = DUTIES.exec(lines[i]);
    if (!heading) continue;
    const rest = lines[i].slice(heading[0].length);
    // A heading is short, or is followed by a colon. "The role is based in..." is neither.
    const inline = /^\s*[:–—]\s*(.*)$/.exec(rest)?.[1];
    if (inline === undefined && rest.replace(/[?!.]/g, '').trim().length > 30) continue;
    const next = [inline || '', ...lines.slice(i + 1, i + 5)].find((line) => line.length >= 25 && !line.endsWith(':'));
    if (!next) continue;
    if (next.length <= max) return next;
    const cut = next.slice(0, max - 1);
    return `${cut.slice(0, cut.lastIndexOf(' ') > 40 ? cut.lastIndexOf(' ') : cut.length).replace(/[,;:]$/, '')}…`;
  }
  return null;
}

/** One role, however many cities or boards carry it. */
export function roleKey(companyNorm: string, title: string): string {
  return `${companyNorm}|${normTitle(title)}`;
}

export type DealRow = { id: number; company_norm: string; title: string; source: string };

/**
 * Choose the cards for one deal: a role once, and no source holding more than
 * `cap` places while another has something to show.
 */
export function pickDeal(rows: DealRow[], size: number, cap: number): number[] {
  const roles = new Set<string>();
  const perSource = new Map<string, number>();
  const picked: number[] = [];
  const spare: number[] = [];
  for (const row of rows) {
    const key = roleKey(row.company_norm, row.title);
    if (roles.has(key)) continue;
    roles.add(key);
    const n = perSource.get(row.source) || 0;
    if (n >= cap) spare.push(Number(row.id));
    else {
      perSource.set(row.source, n + 1);
      picked.push(Number(row.id));
    }
  }
  // A quiet window with one busy source still deals a full hand.
  return [...picked, ...spare.slice(0, Math.max(0, Math.ceil(size / 2) - picked.length))].slice(0, size);
}
