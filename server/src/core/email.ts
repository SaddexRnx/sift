/**
 * The email that carries the application.
 *
 * A CV and a letter are attachments; the email is the thing a person actually
 * reads first, and most applications lose there — a blank body, a subject line
 * that says "Application", no name. This writes the three short paragraphs a
 * recruiter can answer, using only lines that exist in the CV.
 */
import type { Profile } from './rules.ts';
import type { JobRow } from './upsert.ts';
import { analyse } from './tailor.ts';
import { evidenceLines, sentence, companyName } from './evidence.ts';
import { softenDashes } from './text.ts';

export type ApplicationEmail = {
  subject: string;
  greeting: string;
  body: string;
  attachments: string[];
  notes: string[];
  words: number;
};

function lowerFirst(text: string): string {
  return text ? text.charAt(0).toLowerCase() + text.slice(1) : text;
}

export function draftApplicationEmail(
  profile: Profile,
  job: JobRow,
  opts: { name?: string; contactName?: string } = {}
): ApplicationEmail {
  const name = (opts.name || '').trim();
  const analysis = analyse(profile, job);
  const evidence = evidenceLines(profile, job, 2);
  const years = profile.cv_facts?.years || profile.years || null;
  const headline = profile.headline || profile.cv_facts?.titles?.[0] || '';
  const title = job.title || 'the role';
  const company = companyName(job);

  const greeting = opts.contactName ? `Dear ${opts.contactName},` : `Dear ${company} hiring team,`;

  const opening = [
    `I am applying for ${title} at ${company}.`,
    headline && years ? `I am a ${lowerFirst(headline)} with ${years} years of experience.` : headline ? `I am a ${lowerFirst(headline)}.` : '',
  ]
    .filter(Boolean)
    .join(' ');

  const proof = evidence.length
    ? `${evidence
        .map((e) => sentence(e.quote))
        .map((q) => (q.endsWith('.') ? q : `${q}.`))
        .map((q, i) => (i === 0 ? `Most recently: ${lowerFirst(q)}` : `Before that: ${lowerFirst(q)}`))
        .join(' ')}`
    : '';

  const covered = analysis.matched.slice(0, 3).map((m) => m.skill);
  const gap = analysis.missing.slice(0, 2);
  let honesty = '';
  if (gap.length) {
    honesty = `The posting also mentions ${gap.join(' and ')}; that is not in my history, so I am not claiming it here.`;
  } else if (covered.length) {
    honesty = `The skills the posting leans on — ${covered.join(', ')} — are all work I have actually shipped.`;
  }

  const closing = `My CV${profile.cv_text ? ' and a short cover letter are' : ' is'} attached. I would be glad to talk through any of it.`;

  const body = [opening, proof, honesty, closing].filter(Boolean).join('\n\n');
  const notes: string[] = [];
  if (!opts.contactName) notes.push('No contact name in the posting, so the greeting is addressed to the team. Replace it if you find the recruiter.');
  if (analysis.missing.length) notes.push(`The posting asks for ${analysis.missing.slice(0, 4).join(', ')} — none of it is evidenced in the CV. Do not add it to the email without a line to back it.`);
  if (!profile.cv_text.trim()) notes.push('There is no CV on file, so the email cannot point at one. Add it before sending.');
  if (String(job.description || '').trim().length < 200) notes.push('The board published only a listing row, so this email cannot speak to the posting body. Read the original before sending.');

  const subject = softenDashes(`Application: ${title}${name ? `, ${name}` : ''}`);
  return {
    subject,
    greeting: softenDashes(greeting),
    body: softenDashes(body),
    attachments: profile.cv_text.trim() ? ['CV (PDF)', 'Cover letter (PDF)'] : ['CV (PDF)'],
    notes: notes.map(softenDashes),
    words: body.split(/\s+/).filter(Boolean).length,
  };
}

/** The email as one copyable document, ready to paste into a client. */
export function applicationEmailText(email: ApplicationEmail): string {
  return `Subject: ${email.subject}\n\n${email.greeting}\n\n${email.body}\n`;
}
