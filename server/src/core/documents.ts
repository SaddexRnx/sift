/**
 * Documents for one application.
 *
 * A posting gets three artefacts: a CV aimed at it, a letter about it, and an
 * email to send them with. All three are produced from the same two inputs —
 * the profile's CV text and the posting — and none of them adds a fact the CV
 * does not already contain.
 */
import { buildResume, parseResume, type ResumeDoc } from './resume.ts';
import { renderResumeHtml, renderResumePdf, renderLetterPdf } from './render.ts';
import { atsReport, type AtsReport } from './ats.ts';
import { themeById, themeList, type ResumeTheme } from './pdf/themes.ts';
import { draftLocalLetter } from './tailor.ts';
import type { Profile } from './rules.ts';
import type { JobRow } from './upsert.ts';

export type DocumentJob = JobRow & { id?: number };

export type ResumePayload = { doc: ResumeDoc; theme: ResumeTheme; pdf: Buffer; ats: AtsReport; filename: string };

export type ResumeInput = {
  profile: Profile;
  name: string;
  job?: DocumentJob | null;
  theme?: string;
  /** The CV text as it was when a saved version was drafted. */
  cvText?: string;
};

const slug = (text: string, max = 40) =>
  String(text || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max) || 'document';

export function resumeFilename(name: string, job?: DocumentJob | null): string {
  const person = slug(name || 'cv', 28);
  const role = job?.title ? `-${slug(job.title, 34)}` : '';
  return `${person}${role}-cv.pdf`;
}

export function letterFilename(name: string, job?: DocumentJob | null): string {
  const person = slug(name || 'letter', 28);
  const company = job?.company ? `-${slug(job.company, 28)}` : '';
  return `${person}${company}-cover-letter.pdf`;
}

/** Build, render and check the CV in one pass, so the PDF and its report agree. */
export function resumePayload(input: ResumeInput): ResumePayload {
  const theme = themeById(input.theme);
  const profile = input.cvText ? { ...input.profile, cv_text: input.cvText } : input.profile;
  const doc = buildResume(profile, { name: input.name, job: input.job || null });
  const pdf = renderResumePdf(doc, { theme });
  const ats = atsReport(pdf, doc, input.job || null);
  return { doc, theme, pdf, ats, filename: resumeFilename(doc.contact.name || input.name, input.job) };
}

export function resumePreview(input: ResumeInput): { html: string; theme: ResumeTheme } {
  const theme = themeById(input.theme);
  const profile = input.cvText ? { ...input.profile, cv_text: input.cvText } : input.profile;
  const doc = buildResume(profile, { name: input.name, job: input.job || null });
  return { html: renderResumeHtml(doc, { theme }), theme };
}

/** The CV as it was saved in a snapshot, rather than as the profile reads now. */
export function cvTextFromSnapshot(content: string): string | null {
  try {
    const parsed = JSON.parse(content);
    return typeof parsed?.sourceCvText === 'string' && parsed.sourceCvText.trim() ? parsed.sourceCvText : null;
  } catch {
    return null;
  }
}

export type LetterPayload = { pdf: Buffer; body: string; filename: string; theme: ResumeTheme };

export function letterPayload(input: {
  profile: Profile;
  name: string;
  job: DocumentJob;
  theme?: string;
  body?: string;
  date?: string;
}): LetterPayload {
  const theme = themeById(input.theme);
  const cv = parseResume(input.profile.cv_text, input.name);
  const body = (input.body || '').trim() || draftLocalLetter(input.profile, input.job);
  const pdf = renderLetterPdf(
    {
      contact: { ...cv.contact, name: cv.contact.name || input.name },
      company: input.job.company || 'the company',
      role: input.job.title || 'the role',
      body,
      date: input.date,
    },
    { theme },
  );
  return { pdf, body, filename: letterFilename(cv.contact.name || input.name, input.job), theme };
}

export { themeList };
