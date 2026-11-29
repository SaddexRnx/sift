/**
 * Outreach: who to write to, and what to say.
 *
 * The contacts come from the posting's own text — an address the employer put
 * there to be written to. Nothing is guessed: no address is invented from a
 * name and a domain, because a bounced message to a made-up inbox is worse
 * than no message at all.
 */
import type { Profile } from './rules.ts';
import type { JobRow } from './upsert.ts';
import { analyse } from './tailor.ts';
import { evidenceLines, sentence, companyName } from './evidence.ts';
import { softenDashes } from './text.ts';

export type Contact = { kind: 'email' | 'linkedin' | 'name'; value: string; context: string };

export type Outreach = {
  contacts: Contact[];
  linkedinNote: string;
  email: { subject: string; body: string };
  warnings: string[];
};

const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;
const LINKEDIN_RE = /(?:https?:\/\/)?(?:www\.)?linkedin\.com\/in\/[a-z0-9-]+/gi;

function contextAround(text: string, index: number): string {
  const start = Math.max(0, index - 70);
  return text.slice(start, index + 90).replace(/\s+/g, ' ').trim();
}

export function findContacts(text: string): Contact[] {
  const out: Contact[] = [];
  const seen = new Set<string>();
  for (const m of text.matchAll(EMAIL_RE)) {
    const value = m[0].toLowerCase();
    if (seen.has(value)) continue;
    seen.add(value);
    out.push({ kind: 'email', value, context: contextAround(text, m.index || 0) });
  }
  for (const m of text.matchAll(LINKEDIN_RE)) {
    const value = m[0].replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');
    if (seen.has(value)) continue;
    seen.add(value);
    out.push({ kind: 'linkedin', value, context: contextAround(text, m.index || 0) });
  }
  // A named person introduced as the contact. Only capitalised two-word names
  // near a contact word count; a random proper noun is not a hiring manager.
  const nameRe = /(?:contact|reach out to|speak (?:to|with)|questions? (?:about|to)|hiring manager|recruiter)[^.:\n]{0,60}?\b([A-Z][a-z]{2,}(?:\s+[A-Z][a-z]{2,}){1,2})\b/g;
  for (const m of text.matchAll(nameRe)) {
    const value = m[1].trim();
    if (seen.has(value)) continue;
    seen.add(value);
    out.push({ kind: 'name', value, context: contextAround(text, m.index || 0) });
  }
  return out.slice(0, 6);
}

function firstName(contactName: string | undefined, fallback: string): string {
  const first = (contactName || '').trim().split(/\s+/)[0];
  return first || fallback;
}

export function draftOutreach(
  profile: Profile,
  job: JobRow,
  opts: { name?: string; contactName?: string } = {}
): Outreach {
  const analysis = analyse(profile, job);
  const evidence = evidenceLines(profile, job, 1)[0];
  const title = job.title || 'the role';
  const company = companyName(job);
  const contacts = findContacts(String(job.description || ''));

  const greetingName = opts.contactName || contacts.find((c) => c.kind === 'name')?.value;
  const hello = greetingName ? `Hi ${firstName(greetingName, greetingName)},` : 'Hello,';

  const proof = evidence ? sentence(evidence.quote, 130) : '';
  const note = `${hello} I have applied for ${title} at ${company}.${proof ? ` ${proof}` : ''} I would be glad to answer anything that helps your shortlist. — ${opts.name || 'your name'}`;
  const linkedinNote = note.length <= 300 ? note : `${note.slice(0, 296).replace(/\s+\S*$/, '')}…`;

  const body = [
    hello,
    `I applied for ${title} at ${company} and wanted to write to a person rather than only into the form.${proof ? ` One thing from my CV that is relevant: ${sentence(proof, 160)}` : ''}`,
    analysis.missing.length
      ? `The posting also asks for ${analysis.missing.slice(0, 2).join(' and ')}, which is not in my history — I would rather say so now than have it surface later.`
      : 'If it helps, I can walk through any of the work behind the application.',
    `Thank you for your time.\n\n${opts.name || ''}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const warnings: string[] = [];
  if (!contacts.length) warnings.push('The posting names no contact. Use the application form, or find the recruiter yourself — this app will not invent an address.');
  if (contacts.some((c) => c.kind === 'email') && /no-?reply|do-?not-?reply/i.test(contacts.find((c) => c.kind === 'email')!.value)) {
    warnings.push('The only address in the posting is a no-reply one. Writing to it will not reach a person.');
  }
  if (!profile.cv_text.trim()) warnings.push('No CV on file, so the note cannot cite a line from it.');

  return {
    contacts,
    linkedinNote: softenDashes(linkedinNote),
    email: { subject: softenDashes(`${title}: a note from an applicant`), body: softenDashes(body) },
    warnings: warnings.map(softenDashes),
  };
}
