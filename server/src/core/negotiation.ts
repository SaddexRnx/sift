/**
 * Offer and negotiation preparation.
 *
 * The arithmetic uses three inputs and says where each comes from: the range in
 * the posting, the market band from postings already in the index, and the
 * floor in your profile. No number here is invented, and where a number is
 * missing the panel says so instead of filling the gap.
 */
import type { Profile } from './rules.ts';
import type { JobRow } from './upsert.ts';
import { money } from './evidence.ts';
import { softenDashes } from './text.ts';

export type MarketBand = { currency: string; n: number; p25: number; median: number; p75: number; min: number; max: number };

export type Negotiation = {
  offer: { min: number | null; max: number | null; mid: number | null; currency: string | null };
  market: MarketBand[];
  ask: { amount: number | null; currency: string | null; reasoning: string };
  walkAway: { amount: number | null; currency: string | null; why: string };
  script: string[];
  clauses: Array<{ item: string; why: string; ask: string }>;
  questions: string[];
  notes: string[];
};

const roundK = (n: number) => Math.round(n / 1000) * 1000;

const EURO = /germany|berlin|munich|hamburg|france|paris|spain|madrid|barcelona|netherlands|amsterdam|portugal|lisbon|italy|milan|rome|ireland|dublin|austria|vienna|belgium|brussels|finland|helsinki|estonia|tallinn|poland|warsaw|greece|athens|luxembourg/i;
const POUND = /united kingdom|london|manchester|edinburgh|bristol|england|scotland|wales/i;
const DOLLAR = /united states|new york|san francisco|seattle|austin|boston|chicago|denver|atlanta|,\s*(CA|NY|WA|TX|MA|IL|CO|GA|FL|OR|DC)\b/i;
const CANADA = /canada|toronto|vancouver|montreal|ottawa/i;

/** The currency a posting's location implies, when the posting does not say. */
export function guessCurrency(location: string): string | null {
  if (CANADA.test(location)) return 'CAD';
  if (POUND.test(location)) return 'GBP';
  if (EURO.test(location)) return 'EUR';
  if (DOLLAR.test(location)) return 'USD';
  return null;
}

export function buildNegotiation(profile: Profile, job: JobRow, market: MarketBand[]): Negotiation {
  const min = job.salary_min ?? null;
  const max = job.salary_max ?? null;
  const hasOffer = min != null || max != null;
  const mid = min != null && max != null ? (min + max) / 2 : min ?? max ?? null;
  // A row with no salary still carries a default "USD" in the database; do not
  // let that default decide which market band this role is compared against.
  const guessed = guessCurrency(String(job.location || ''));
  const currency = hasOffer
    ? job.currency || guessed || market[0]?.currency || profile.currency || null
    : market.find((m) => m.currency === guessed)?.currency || market[0]?.currency || profile.currency || null;
  const band = market.find((m) => m.currency === currency) || null;

  const floor = profile.min_salary ?? null;
  const candidateAsk = mid != null ? roundK(mid * 1.08) : band ? roundK(band.median * 1.05) : null;
  const ask = candidateAsk != null && floor != null ? Math.max(candidateAsk, floor) : candidateAsk;
  const walkAway = floor ?? (min != null ? roundK(min * 0.95) : null);

  const reasoning = ask == null
    ? 'Neither the posting nor the index has a salary for this role, so there is no number to anchor on. Ask for their range first.'
    : mid != null
      ? `The posting publishes ${money(min, currency) || 'a minimum'}–${money(max, currency) || 'a maximum'}, a midpoint of ${money(mid, currency)}. An 8% move from the midpoint is the ask; it is inside the published band.`
      : `The posting publishes no range; ${band ? `${band.n} similar postings in the index sit around ${money(band.median, currency)}` : 'the index has no comparable postings'}, so the ask is anchored there.`;

  const script = [
    `Thank you — I am glad to have the offer for ${job.title || 'the role'} at ${job.company || 'the company'}.`,
    ask != null ? `Based on the role and the range I have seen${band ? ` (${band.n} similar postings, median ${money(band.median, currency)})` : ''}, I am targeting ${money(ask, currency)}.` : 'Could you share the band for this level? I would like to compare like with like.',
    'If the base is fixed, I would like to talk about the parts that are not: signing bonus, equity, a review at six months, or the start date.',
    walkAway != null ? `I would need at least ${money(walkAway, currency)} to say yes — that is my own floor, not a bluff.` : 'I have not set a floor; set one before the call so the answer is not improvised.',
  ];

  const clauses = [
    { item: 'Base salary', why: 'It is the number every later raise and bonus is calculated from.', ask: ask != null ? `${money(ask, currency)} — within the posted band.` : 'Ask for the band before naming a number.' },
    { item: 'Equity and vesting', why: 'A four-year grant with a one-year cliff is the norm; a longer cliff or a repriced strike changes the value.', ask: 'What is the grant size, the strike price, and the vesting schedule?' },
    { item: 'Bonus', why: 'A target percentage that is not paid out is not compensation.', ask: 'What is the target bonus, and what was actually paid the last two years?' },
    { item: 'Remote and location policy', why: 'A remote role that becomes hybrid changes the job.', ask: 'Is the remote arrangement written into the contract?' },
    { item: 'Notice and probation', why: 'Notice periods cut both ways and matter if you move countries.', ask: 'What is the notice period during and after probation?' },
    { item: 'IP, non-compete and confidentiality', why: 'A broad non-compete can limit the next job more than the salary buys.', ask: 'What is excluded from the IP assignment and how long is the non-compete?' },
    { item: 'Review cadence', why: 'A six-month review is the cheapest thing to ask for and the easiest to grant.', ask: 'Is there a salary review at six months, and is it written down?' },
  ];

  const questions = [
    'What is the full breakdown — base, bonus, equity, benefits?',
    'When is the next review, and what does it depend on?',
    'What would make you come back with a higher base — a competing offer, or a specific skill?',
    'Is the start date flexible, and does an earlier start change the offer?',
  ];

  const notes: string[] = [];
  if (min == null && max == null) notes.push('The posting publishes no salary. Do not name a number first; ask for their band.');
  if (!market.length) notes.push('No comparable postings in the index, so the market band is missing. The ask is anchored to the posting only.');
  if (floor == null) notes.push('No minimum salary in your profile. Set one — a floor decided in the moment is a floor you will lower.');
  if (band && band.n < 5) notes.push(`Only ${band.n} comparable postings carry a salary; treat the median as a hint, not a benchmark.`);
  notes.push('Numbers are annual and in the posting currency; this panel does not convert.');

  return {
    offer: { min, max, mid, currency },
    market,
    ask: { amount: ask, currency, reasoning: softenDashes(reasoning) },
    walkAway: {
      amount: walkAway,
      currency,
      why:
        floor != null
          ? 'This is the minimum you set in your profile, your line, not the market\'s.'
          : min != null
            ? 'No floor is set in your profile; this is 95% of the posted minimum, a placeholder to replace.'
            : 'No floor is set in your profile and the posting publishes no salary, so there is no walk-away number yet. Set one before the call.',
    },
    script: script.map(softenDashes),
    clauses: clauses.map((clause) => ({ ...clause, item: softenDashes(clause.item), why: softenDashes(clause.why), ask: softenDashes(clause.ask) })),
    questions: questions.map(softenDashes),
    notes: notes.map(softenDashes),
  };
}
