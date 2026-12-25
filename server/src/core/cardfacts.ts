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

// "Visa" the permit, not the card company.
const V = String.raw`visas?(?![a-z])(?!\s*(?:card|debit|credit|payment|checkout|network|inc\b|(?:,|and|&)\s*mastercard))`;
const word = (source: string) => new RegExp(source, 'i');
const VISA_WORD = word(String.raw`${V}|sponsor|work permit`);
const VISA_CONTEXT = word(String.raw`${V}|work permit|immigration|h-?1b|right to work|work authori[sz]ation|employment authori[sz]ation|employment sponsorship|(?:eligible|authori[sz]ed) to (?:live and )?work|without (?:requiring )?(?:\w+ )?sponsorship|offer sponsorship|sponsorship (?:is )?(?:not (?:available|offered|provided)|unavailable)`);
const VISA_NO = word(String.raw`\b(?:no|not|unable|cannot|can['’]t|won['’]t|without|don['’]t|doesn['’]t)\b[^.;\n]{0,60}?(?:${V}|sponsor)|(?:${V}|sponsorship)[^.;\n]{0,40}?\b(?:is not|isn['’]t|not (?:available|offered|provided|possible)|unavailable)\b|kein(?:e)? visa`);
// "Visa sponsorship: No", and candidates who need it being turned away.
const VISA_NO_AFTER = word(String.raw`(?:${V}|sponsorship)[^.;\n]{0,20}?[:–—-]\s*(?:no\b|none\b)|requir\w*[^.;\n]{0,30}?sponsorship[^.;\n]{0,40}?\b(?:not|cannot|unable)\b`);
// An application form asking the reader is not an offer.
const VISA_ASKS = /asks whether|not (?:been )?specified|\?|\b(?:do|will|would|are) you\b/i;
// Offers only: a duty that handles visas, or the card company's own products, is not one.
const VISA_YES = word(String.raw`${V} (?:sponsorship|support(?! (?:paperwork|team))|assistance)|\bsponsor(?:s|ing)?\b[^.;\n]{0,30}?(?:visas\b|work permit)|(?:support|help|assist)(?:s|ing)? (?:you )?(?:with|in|for)\b[^.;\n]{0,25}?(?:visa|work permit)(?![a-z])[^.;\n]{0,5}|(?:visa|work permit)s?(?![a-z])[^.;\n]{0,30}?\b(?:sponsored|provided|offered|supported|available)|(?:relocation|visa) (?:and|&) (?:visa|relocation)|visa[- ]unterst`);
// Kept for staff already there, or for rare cases, is no offer to an applicant.
const VISA_LIMITED = /\binternals?\b[^.;\n]{0,20}?(?:candidates|individuals|applicants|employees)|existing[^.;\n]{0,20}?visa|exceptional circumstances|not available as standard/i;

/** Whether a posting says it helps with a visa: 'yes', 'no', or null when it does not say. */
export function visaOf(text: string): 'yes' | 'no' | null {
  let yes = false;
  for (const sentence of String(text || '').split(/(?<=[.!?;])\s+|\n+|,?\s+(?:but|however)\s+/)) {
    if (!VISA_WORD.test(sentence) || !VISA_CONTEXT.test(sentence) || VISA_ASKS.test(sentence)) continue;
    if (VISA_NO.test(sentence) || VISA_NO_AFTER.test(sentence) || VISA_LIMITED.test(sentence)) return 'no';
    if (VISA_YES.test(sentence)) yes = true;
  }
  return yes ? 'yes' : null;
}

/** The title decides the level; a plain title asking six years or more is senior. */
export function levelFor(fromTitle: string | null, description: string): string | null {
  if (fromTitle && fromTitle !== 'mid') return fromTitle;
  return (yearsIn(description) ?? 0) >= 6 ? 'senior' : fromTitle;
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
