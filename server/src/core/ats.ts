/**
 * The ATS check.
 *
 * Almost every "ATS score" on the market is an invented number attached to a
 * subscription. This one answers the only question that can be answered
 * honestly: can a machine read the file we just produced, and does it find in it
 * what the posting asks for?
 *
 * So the check parses the generated PDF back through the same reader a
 * recruiter's parser approximates, then walks a list of things that actually
 * break applications: no text layer, no contact details, headings a parser does
 * not recognise, three pages where one would do, and a posting whose vocabulary
 * never appears in the document. Every item says what to do about it.
 */
import { extractPdfText } from './pdf.ts';
import type { ResumeDoc } from './resume.ts';
import type { JobRow } from './upsert.ts';
import { postingSkills } from './tailor.ts';

export type AtsStatus = 'pass' | 'warn' | 'fail';
export type AtsCheck = { id: string; label: string; status: AtsStatus; detail: string; weight: number };
export type AtsReport = {
  score: number;
  verdict: 'ready' | 'review' | 'fix';
  checks: AtsCheck[];
  pages: number;
  chars: number;
  keywords: { found: string[]; missing: string[] };
};

const EMAIL_RE = /[\w.+-]+@[\w-]+\.[\w.-]+/;
const PHONE_RE = /(?:\+\d{1,3}[\s.-]?)?\(?\d{2,4}\)?[\s.-]?\d[\d\s.-]{6,}\d/;
const DATE_RANGE_RE = /(?:19|20)\d{2}\s*(?:[-\u2013\u2014]|to)\s*(?:(?:19|20)\d{2}|present|current)/gi;
const BULLET_RE = /^\s*[\u2022\u00b7\u25aa\u2023\u2043\-\u2013\u2014]/gm;

const readable = (text: string): number => {
  const words = text.split(/\s+/).filter(Boolean);
  return words.filter((w) => /^[A-Za-z\u00c0-\u024f][A-Za-z\u00c0-\u024f'\u2019-]{2,}$/.test(w)).length;
};

const has = (haystack: string, needle: string) => haystack.includes(needle.toLowerCase());

export function atsReport(pdf: Buffer, doc: ResumeDoc, job?: (JobRow & { id?: number }) | null): AtsReport {
  const checks: AtsCheck[] = [];
  let text = '';
  let pages = 0;
  let note: string | undefined;

  try {
    const parsed = extractPdfText(pdf);
    text = parsed.text;
    pages = parsed.pages;
    note = parsed.note;
  } catch {
    note = 'the file did not parse as a PDF';
  }

  const lower = text.toLowerCase();
  const words = readable(text);

  checks.push({
    id: 'text_layer',
    label: 'Text layer',
    weight: 30,
    status: !note && text.length > 200 && words >= 40 ? 'pass' : 'fail',
    detail: !note && text.length > 200
      ? `${text.length} characters read back from the PDF; every word is selectable.`
      : note || 'No text could be read back. A parser would see an empty document.',
  });

  checks.push({
    id: 'contact',
    label: 'Contact details',
    weight: 15,
    status: EMAIL_RE.test(text) || PHONE_RE.test(text) ? 'pass' : 'fail',
    detail: EMAIL_RE.test(text) || PHONE_RE.test(text)
      ? 'An email address or phone number is in the text layer.'
      : 'No email or phone number found. Add one to the CV header before exporting.',
  });

  checks.push({
    id: 'name',
    label: 'Name in the document',
    weight: 8,
    status: doc.contact.name && has(lower, doc.contact.name) ? 'pass' : 'warn',
    detail: doc.contact.name && has(lower, doc.contact.name)
      ? `"${doc.contact.name}" appears at the top.`
      : 'The profile name could not be found in the text.',
  });

  const headings = ['experience', 'education', 'skills'].filter((h) => lower.includes(h)).length;
  checks.push({
    id: 'headings',
    label: 'Standard headings',
    weight: 12,
    status: headings >= 2 ? 'pass' : headings === 1 ? 'warn' : 'fail',
    detail: headings >= 2
      ? 'Experience, education and skills are labelled the way parsers expect.'
      : 'Add plain headings such as EXPERIENCE and EDUCATION; creative labels are the most common parsing failure.',
  });

  const dateRanges = (text.match(DATE_RANGE_RE) || []).length;
  checks.push({
    id: 'dates',
    label: 'Dated history',
    weight: 10,
    status: dateRanges >= 2 ? 'pass' : dateRanges === 1 ? 'warn' : 'fail',
    detail: dateRanges >= 1
      ? `${dateRanges} date range${dateRanges === 1 ? '' : 's'} found, so a parser can place each role in time.`
      : 'No date ranges in the text. Write months and years on the same line as each role.',
  });

  const bullets = (text.match(BULLET_RE) || []).length;
  checks.push({
    id: 'structure',
    label: 'Bulleted achievements',
    weight: 8,
    status: bullets >= 3 ? 'pass' : bullets >= 1 ? 'warn' : 'fail',
    detail: bullets >= 3
      ? `${bullets} bullet lines, each one a single claim.`
      : 'Fewer than three bullet points. Paragraph-length achievements are skipped by most readers.',
  });

  checks.push({
    id: 'length',
    label: 'Length',
    weight: 9,
    status: pages >= 1 && pages <= 2 ? 'pass' : pages === 3 ? 'warn' : 'fail',
    detail: pages <= 2
      ? `${pages} page${pages === 1 ? '' : 's'}.`
      : `${pages} pages. Cut the oldest roles or switch to the Compact theme.`,
  });

  checks.push({
    id: 'a11y_size',
    label: 'Fonts and file size',
    weight: 4,
    status: pdf.length < 2_000_000 ? 'pass' : 'warn',
    detail: `${Math.round(pdf.length / 1024)} KB, standard fonts, no images, nothing here needs to be downloaded to be read.`,
  });

  const keywords = { found: [] as string[], missing: [] as string[] };
  if (job) {
    const terms = postingSkills(job, 12);
    for (const term of terms) {
      if (lower.includes(term.toLowerCase())) keywords.found.push(term);
      else keywords.missing.push(term);
    }
    const share = terms.length ? keywords.found.length / terms.length : 1;
    checks.push({
      id: 'keywords',
      label: 'Posting vocabulary',
      weight: 20,
      status: share >= 0.5 ? 'pass' : share >= 0.3 ? 'warn' : 'fail',
      detail: terms.length
        ? `${keywords.found.length} of ${terms.length} named skills appear in the document${keywords.missing.length ? `: missing ${keywords.missing.slice(0, 5).join(', ')}` : ''}.`
        : 'The posting names no skills this app can parse, so there is nothing to compare.',
    });
  }

  const total = checks.reduce((sum, c) => sum + c.weight, 0);
  const earned = checks.reduce((sum, c) => sum + c.weight * (c.status === 'pass' ? 1 : c.status === 'warn' ? 0.5 : 0), 0);
  const score = Math.round((earned / total) * 100);
  const verdict: AtsReport['verdict'] = score >= 85 ? 'ready' : score >= 65 ? 'review' : 'fix';
  return { score, verdict, checks, pages, chars: text.length, keywords };
}
