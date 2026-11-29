/**
 * Interview preparation that cannot lie to you.
 *
 * Every "tell me about a time" answer has to come from the CV, so the kit does
 * not write the answer — it finds the CV line, quotes it, and asks the four
 * questions that turn that line into a story. The questions that will be asked
 * are derived from the posting's own requirements, including the ones the CV
 * cannot evidence, because those are the ones that sink an interview.
 */
import type { Profile } from './rules.ts';
import type { JobRow } from './upsert.ts';
import { analyse } from './tailor.ts';
import { evidenceLines, sentence, companyName } from './evidence.ts';
import { softenDashes } from './text.ts';

export type QuestionKind = 'opening' | 'technical' | 'behavioural' | 'gap' | 'role' | 'logistics';

export type InterviewQuestion = {
  id: string;
  kind: QuestionKind;
  question: string;
  why: string;
  evidence?: { line: number; quote: string };
};

export type StarStory = {
  title: string;
  line: number;
  quote: string;
  prompts: { situation: string; task: string; action: string; result: string };
};

export type InterviewKit = {
  questions: InterviewQuestion[];
  stories: StarStory[];
  gaps: string[];
  askThem: string[];
  plan: Array<{ day: number; title: string; detail: string }>;
  logistics: string[];
};

const BEHAVIOURAL = [
  { q: 'Tell me about a project that slipped. What did you do when it became clear?', why: 'Delays are normal; how you raise them is what is being tested.' },
  { q: 'Describe a disagreement with a colleague about a technical decision. How did it end?', why: 'Senior roles are mostly persuasion, and the interviewer wants a real example, not a philosophy.' },
  { q: 'Tell me about something you shipped that you would design differently today.', why: 'Self-criticism with specifics reads as experience; without specifics it reads as a rehearsed weakness.' },
  { q: 'When did you last change your mind because of data?', why: 'The posting asks for judgement; this is where it shows.' },
];

export function buildInterviewKit(profile: Profile, job: JobRow): InterviewKit {
  const analysis = analyse(profile, job);
  const evidence = evidenceLines(profile, job, 4);
  const title = job.title || 'this role';
  const company = companyName(job);
  const questions: InterviewQuestion[] = [];
  const add = (q: Omit<InterviewQuestion, 'id'>) => {
    if (questions.some((existing) => existing.question === q.question)) return;
    questions.push({ id: `q${questions.length + 1}`, ...q });
  };

  add({
    kind: 'opening',
    question: `Walk me through the work you are proudest of in the last two years.`,
    why: 'Almost every interview opens here. Lead with the line that best matches this posting, not with your earliest job.',
    evidence: evidence[0],
  });

  for (const skill of analysis.matched.slice(0, 4)) {
    add({
      kind: 'technical',
      question: `You list ${skill.skill}. Describe a production problem you solved with it — what broke, and what you changed?`,
      why: `${skill.skill} is named in the posting. The interviewer will check it is real, not a line on a list.`,
      evidence: { line: skill.line, quote: skill.quote },
    });
  }

  for (const gap of analysis.missing.slice(0, 4)) {
    add({
      kind: 'gap',
      question: `The posting asks for ${gap}. What is the closest thing you have done, and how would you get up to speed?`,
      why: `Nothing in the CV evidences ${gap}. Answer it honestly and concretely; pretending is the one answer that loses the room.`,
    });
  }

  for (const item of BEHAVIOURAL.slice(0, profile.seniority === 'senior' || profile.seniority === 'lead' || profile.seniority === 'staff' ? 4 : 3)) {
    add({ kind: 'behavioural', question: item.q, why: item.why });
  }

  add({
    kind: 'role',
    question: `Why this role at ${company}, and why now?`,
    why: 'The posting and your CV overlap here; the answer should name the overlap, not the company mission page.',
    evidence: evidence[1],
  });
  add({
    kind: 'role',
    question: `What would you aim to change in your first ninety days as ${title}?`,
    why: 'Shows you have read the posting and thought about the team, not just the title.',
  });

  const salary =
    job.salary_min || job.salary_max
      ? `The posting publishes ${[job.salary_min, job.salary_max].filter((n) => n != null).map((n) => Number(n).toLocaleString('en-US')).join('–')} ${job.currency || ''}`.trim()
      : 'The posting publishes no salary';
  add({
    kind: 'logistics',
    question: 'What are your salary expectations?',
    why: `${salary}. Have a number and a reason ready; the offer panel in this app does the arithmetic from the same data.`,
  });
  if (profile.needs_sponsorship) {
    add({
      kind: 'logistics',
      question: 'Do you need visa sponsorship, and what is your timeline?',
      why: 'Your profile says you need sponsorship. Say it early and plainly; it is a fact, not a weakness.',
    });
  }
  if (job.remote) {
    add({
      kind: 'logistics',
      question: 'How do you work across time zones?',
      why: 'The posting is remote, so this is a real question rather than a courtesy.',
    });
  }

  const stories: StarStory[] = evidence.map((e) => {
    const short = sentence(e.quote, 90);
    return {
      title: short.length > 60 ? `${short.slice(0, 57)}…` : short,
      line: e.line,
      quote: e.quote,
      prompts: {
        situation: `What was the situation behind: "${sentence(e.quote, 120)}"? (Company, team, scale, what was going wrong.)`,
        task: 'What were you specifically responsible for, as opposed to the team?',
        action: 'What did you do, in what order, and which decision was yours?',
        result: 'What changed, by how much, and how was it measured? If it was not measured, say so.',
      },
    };
  });

  const askThem = [
    `What does success in the first six months look like for this ${title}?`,
    'How does the team decide what to build next, and who has the last word?',
    job.remote ? 'How does the team stay in sync across time zones, and what are the core hours?' : 'How often is the team in the office, and how is the week structured?',
    String(job.description || '').trim().length < 200
      ? 'The posting is short on detail, so what does a normal week look like on this team?'
      : 'What is the hardest part of this role that is not in the posting?',
  ];

  const plan = [
    {
      day: 1,
      title: 'Read the posting like an interviewer',
      detail: `Take the ${analysis.matched.length} requirements you can evidence and the ${analysis.missing.length} you cannot. For each match, recall one number; for each gap, prepare one honest sentence and one adjacent example.`,
    },
    {
      day: 2,
      title: 'Rehearse the three stories out loud',
      detail: 'Pick the stories below that fit this posting, say each one in ninety seconds, and stop. A story that runs long in rehearsal runs long in the room.',
    },
    {
      day: 3,
      title: 'Logistics and questions',
      detail: 'Confirm the time zone and the format, have your salary number and notice period ready, and take the four questions above with you, writing them down is allowed.',
    },
  ];

  const logistics = [
    job.remote ? 'The posting is remote: confirm the time zone and whether travel is expected.' : `The posting is on site in ${job.location || 'a location the posting does not state'}; confirm the office days.`,
    job.salary_min || job.salary_max ? 'The posting publishes a range; the negotiation panel computes an ask from it.' : 'No salary is published. Look up the market band in the offer panel before naming a number.',
    profile.needs_sponsorship ? 'You need sponsorship: confirm the employer sponsors before investing in a long process.' : 'Confirm the right to work requirement if the posting is in another country.',
    'Have your notice period and earliest start date written down; it will be asked.',
  ];

  return {
    questions: questions.map((q) => ({ ...q, question: softenDashes(q.question), why: softenDashes(q.why) })),
    stories,
    gaps: analysis.missing.map(softenDashes),
    askThem: askThem.map(softenDashes),
    plan: plan.map((day) => ({ ...day, title: softenDashes(day.title), detail: softenDashes(day.detail) })),
    logistics: logistics.map(softenDashes),
  };
}
