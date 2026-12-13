/**
 * What a deck of cards teaches us about a reader, said out loud.
 *
 * The deck has no model behind it and needs none. Every right swipe is a vote
 * for the things that posting has (a country, remote work, a salary band, a
 * level, a source, words in the title, the company) and every left swipe is a
 * vote against them. The votes are kept as counts, so the app can always answer
 * "why is this card up next?" with the exact numbers that put it there, and a
 * reader can take any one of them back.
 *
 * localStorage holds the whole engine — votes, swipes, saved ids — because the
 * deck is for people without an account. Nothing here ever leaves the browser.
 */

/** How deep we look at each posting for the words that name it. */
export const SENTENCE_CHARS = 2400;

const STOP = new Set(
  (
    'the and for with from that this your you our are all can will has have not but its ' +
    'who what how her his their them then than over into onto out about more most other ' +
    'such some any each also only just very well new must may use used using based upon ' +
    'across within during through after before under above both either neither per via ' +
    'our you their will would should could being been were was are was were of in to on ' +
    'at by as is be it or an we us if so no up do does did own same work working role job'
  ).split(' ')
);

const LEVELS = ['intern', 'junior', 'mid', 'senior', 'staff', 'lead', 'principal', 'exec'] as const;
export type Level = (typeof LEVELS)[number];

export type Swipe = 'kept' | 'passed';

/** One thing a posting is, as far as the deck is concerned. */
export type Facet = { key: string; label: string };

export type Card = {
  id: number;
  title: string;
  company: string;
  location?: string | null;
  country?: string | null;
  remote?: number;
  seniority?: string | null;
  salary_min?: number | null;
  salary_max?: number | null;
  currency?: string | null;
  posted_at?: string | null;
  first_seen_at?: string | null;
  source?: string | null;
  employment_type?: string | null;
  department?: string | null;
  liveness?: string | null;
  /** Read from the posting when the card was dealt. */
  duty?: string | null;
  skills?: string[];
  years?: number | null;
  more_cities?: number;
  /** Weighted against weight_total, out of 100. */
  score?: number | null;
  weight?: number | null;
  weight_total?: number | null;
};

// ── Words ───────────────────────────────────────────────────────────────────

/**
 * The words that name a posting, lowercased and split. Titles are read whole
 * and as a two-word pair, so "product manager" is one thing to like; anything
 * shorter than four letters or in the stop list is noise.
 */
export function tokens(text: string, limit = SENTENCE_CHARS): string[] {
  const words = String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}+#]+/gu, ' ')
    .slice(0, limit)
    .split(' ')
    .filter((word) => word.length >= 4 && !STOP.has(word) && !/^\d+$/.test(word));
  return Array.from(new Set(words));
}

export function titlePairs(title: string): string[] {
  const words = String(title || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}+#]+/gu, ' ')
    .split(' ')
    .filter((word) => word.length >= 3);
  const pairs: string[] = [];
  for (let i = 0; i + 1 < words.length; i += 1) {
    const pair = `${words[i]} ${words[i + 1]}`;
    if (pair.length >= 8 && !STOP.has(words[i]) && !STOP.has(words[i + 1])) pairs.push(pair);
  }
  return Array.from(new Set(pairs));
}

// ── Facets ──────────────────────────────────────────────────────────────────

const FACET_LABELS: Record<string, string> = {
  remote: 'Remote',
  onsite: 'On-site',
  'salary-under-30k': 'Under 30k',
  'salary-30-50k': '30 to 50k',
  'salary-50-80k': '50 to 80k',
  'salary-80-120k': '80 to 120k',
  'salary-120k-plus': '120k or more',
  'salary-unstated': 'No salary published',
};

const SALARY_BANDS = [
  { key: 'salary-under-30k', min: 0, max: 30_000 },
  { key: 'salary-30-50k', min: 30_000, max: 50_000 },
  { key: 'salary-50-80k', min: 50_000, max: 80_000 },
  { key: 'salary-80-120k', min: 80_000, max: 120_000 },
  { key: 'salary-120k-plus', min: 120_000, max: Infinity },
] as const;

/**
 * The salary band is read from the top of the range: a posting advertising "€60k to
 * €90k" belongs to the 80-120 band, because that is the number a reader reacts to.
 * Amounts below 1000 are not salaries; they are people counts, visit counts and
 * things scraped from the wrong column, and treating them as pay produces a
 * meaningless "Under 30k" taste that poisons everything else.
 */
export function salaryBand(min: number | null | undefined, max: number | null | undefined): string {
  const top = Math.max(Number(max) || 0, Number(min) || 0);
  if (!Number.isFinite(top) || top < 1000) return 'salary-unstated';
  for (const band of SALARY_BANDS) if (top >= band.min && top < band.max) return band.key;
  return 'salary-120k-plus';
}

export function countryLabel(code: string): string {
  const value = String(code || '').toUpperCase();
  if (!value) return '';
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(value) || value;
  } catch {
    return value;
  }
}

/** Every facet a card carries. Keys are stable and stored; labels are shown. */
export function facetsOf(card: Card): Facet[] {
  const facets: Facet[] = [];
  const country = String(card.country || '').toUpperCase();
  if (/^[A-Z]{2}$/.test(country)) facets.push({ key: `country:${country}`, label: countryLabel(country) });
  facets.push(card.remote ? { key: 'remote', label: 'Remote' } : { key: 'onsite', label: 'On-site' });
  const level = String(card.seniority || '').toLowerCase();
  if ((LEVELS as readonly string[]).includes(level)) {
    facets.push({ key: `level:${level}`, label: level.charAt(0).toUpperCase() + level.slice(1) });
  }
  const band = salaryBand(card.salary_min, card.salary_max);
  facets.push({ key: band, label: FACET_LABELS[band] });
  const source = String(card.source || '');
  if (source) facets.push({ key: `source:${source}`, label: source.replace(/[_-]+/g, ' ').replace(/\b\w/g, (l) => l.toUpperCase()) });
  const company = String(card.company || '').trim();
  if (company) facets.push({ key: `company:${company.toLowerCase()}`, label: company });
  for (const pair of titlePairs(card.title).slice(0, 2)) facets.push({ key: `word:${pair}`, label: pair });
  for (const word of tokens(card.title).slice(0, 3)) facets.push({ key: `word:${word}`, label: word });
  return facets;
}

export function facetLabel(key: string): string {
  if (FACET_LABELS[key]) return FACET_LABELS[key];
  const [kind, ...rest] = key.split(':');
  const value = rest.join(':');
  if (kind === 'country') return countryLabel(value);
  if (kind === 'company') return value.replace(/\b\w/g, (l) => l.toUpperCase());
  if (kind === 'source') return value.replace(/[_-]+/g, ' ').replace(/\b\w/g, (l) => l.toUpperCase());
  if (kind === 'word') return value;
  if (kind === 'level') return value.charAt(0).toUpperCase() + value.slice(1);
  return value || key;
}

// ── Taste ───────────────────────────────────────────────────────────────────

export type Taste = {
  kept: Record<string, number>;
  passed: Record<string, number>;
  keptCount: number;
  passedCount: number;
  /** Card id → the swipes it has had, so undo and the Likes page can explain. */
  swipes: Record<string, { verdict: Swipe; at: number; title: string; company: string; facets: string[] }>;
};

export const EMPTY_TASTE: Taste = { kept: {}, passed: {}, keptCount: 0, passedCount: 0, swipes: {} };

/** A single swipe is worth less than the ninth, so one enthusiastic click cannot
 * decide the whole deck. This is a smoothed ratio, not a probability claim. */
const PULL = 1.6;
const AVERSION = 1.25;
const PULL_CAP = 5;
const AVERSION_CAP = 3.5;

export function learn(taste: Taste, facets: string[], verdict: Swipe): Taste {
  const kept = { ...taste.kept };
  const passed = { ...taste.passed };
  for (const key of new Set(facets)) {
    if (verdict === 'kept') kept[key] = (kept[key] || 0) + 1;
    else passed[key] = (passed[key] || 0) + 1;
  }
  return {
    kept,
    passed,
    keptCount: taste.keptCount + (verdict === 'kept' ? 1 : 0),
    passedCount: taste.passedCount + (verdict === 'passed' ? 1 : 0),
    swipes: taste.swipes,
  };
}

/** One facet's pull, positive for liked and negative for disliked. */
export function lift(taste: Taste, key: string, n = taste.keptCount + taste.passedCount): number {
  const kept = taste.kept[key] || 0;
  const passed = taste.passed[key] || 0;
  if (!kept && !passed) return 0;
  // With no swipes at all a facet has nothing to say; with many, its own ratio
  // is trusted more than the prior. Two votes out of two beats ten out of forty.
  const prior = 2;
  const smooth = (kept + prior * 0.5) / (kept + passed + prior);
  return (smooth - 0.5) * 2 * Math.min(1, n / 6);
}

/**
 * How much this card agrees with what the deck has seen. Positive is a match.
 * The number is scaled to a -100..100 band and rounded, so it can be shown
 * without pretending to three digits of certainty.
 */
export function affinity(taste: Taste, card: Card): number {
  if (!taste.keptCount && !taste.passedCount) return 0;
  const facets = facetsOf(card);
  const n = taste.keptCount + taste.passedCount;
  let sum = 0;
  let seen = 0;
  for (const facet of facets) {
    const value = lift(taste, facet.key, n);
    if (!value) continue;
    seen += 1;
    // Countries, levels and salary bands decide more than a coincidental word.
    const weight = facet.key.startsWith('word:') ? 0.6 : facet.key.startsWith('company:') ? 0.5 : facet.key.startsWith('source:') ? 0.4 : 1;
    sum += value * weight;
  }
  if (!seen) return 0;
  return Math.round(Math.max(-100, Math.min(100, (sum / Math.max(3, seen)) * 190)));
}

export type Reason = { key: string; label: string; value: number; kept: number; passed: number };

/** The facets that moved this card most, best first. Empty on a fresh deck. */
export function reasons(taste: Taste, card: Card, n = taste.keptCount + taste.passedCount, limit = 3): Reason[] {
  const out: Reason[] = [];
  for (const facet of facetsOf(card)) {
    const kept = taste.kept[facet.key] || 0;
    const passed = taste.passed[facet.key] || 0;
    if (!kept && !passed) continue;
    const value = lift(taste, facet.key, n);
    if (Math.abs(value) < 0.01) continue;
    out.push({ key: facet.key, label: facet.label, value, kept, passed });
  }
  out.sort((a, b) => b.value - a.value);
  // Show the two strongest likes and the strongest dislike, never a wall of chips.
  const liked = out.filter((r) => r.value > 0).slice(0, 2);
  const disliked = out.filter((r) => r.value < 0).slice(0, 1);
  return [...liked, ...disliked].slice(0, limit);
}

export type Learned = { key: string; label: string; kept: number; passed: number; value: number };

/** What the deck believes now, most decided first. Used by the Taste panel. */
export function learned(taste: Taste, limit = 12): Learned[] {
  const n = taste.keptCount + taste.passedCount;
  const keys = new Set([...Object.keys(taste.kept), ...Object.keys(taste.passed)]);
  const rows: Learned[] = [];
  for (const key of keys) {
    const kept = taste.kept[key] || 0;
    const passed = taste.passed[key] || 0;
    rows.push({ key, label: facetLabel(key), kept, passed, value: lift(taste, key, n) });
  }
  rows.sort((a, b) => b.value - a.value || b.kept + b.passed - (a.kept + a.passed));
  return rows.slice(0, limit);
}

/** Drop one belief without forgetting the swipes behind it. */
export function unlearn<T extends Taste>(taste: T, key: string): T {
  const kept = { ...taste.kept };
  const passed = { ...taste.passed };
  delete kept[key];
  delete passed[key];
  return { ...taste, kept, passed };
}

/**
 * Rank a batch for the deck. Cards already swiped never come back, and a card
 * that matches no belief at all still has a chance: the deck is a shuffle with
 * a memory, not a filter.
 */
export function deal(cards: Card[], taste: Taste, swiped: Record<string, unknown>, size = 8): Card[] {
  const known = new Set(Object.keys(swiped).map((id) => Number(id)));
  // Another board or city carrying a role already answered is not a new card.
  const role = (item: any) => `${item?.company || ''}|${item?.title || ''}`.toLowerCase().replace(/\s+/g, ' ').trim();
  const answered = new Set(Object.values(swiped).filter((entry: any) => entry?.title).map(role));
  const fresh = cards.filter((card) => !known.has(card.id) && !answered.has(role(card)));
  if (!taste.keptCount && !taste.passedCount) return fresh.slice(0, size);
  const noise = () => (Math.random() - 0.5) * 14;
  return fresh
    .map((card) => ({ card, value: affinity(taste, card) + noise() }))
    .sort((a, b) => b.value - a.value)
    .slice(0, size)
    .map((row) => row.card);
}

// ── Storage ─────────────────────────────────────────────────────────────────

const STORAGE_KEY = 'sift:deck:v1';
/** Anyone can fill their browser with swipes; no card needs more than this. */
const MAX_SWIPES = 1200;
const MAX_KEYS = 400;

export type DeckState = Taste & {
  saved: number[];
  /** Kept ids in the order they were kept, for "since you saved it". */
  savedAt: Record<string, number>;
  /** The whole card, kept so the Likes page needs no request to draw it. */
  savedCards: Record<string, Card>;
  /** The last deal, so the Likes page can say which one is up next. */
  lastDeal: number[];
};

export const EMPTY_DECK: DeckState = { ...EMPTY_TASTE, saved: [], savedAt: {}, savedCards: {}, lastDeal: [] };
/** The card's description is the heavy part; the drawer keeps a short gist. */
const KEPT_GIST = 600;

function trim(record: Record<string, number>): Record<string, number> {
  const rows = Object.entries(record).sort((a, b) => b[1] - a[1]).slice(0, MAX_KEYS);
  return Object.fromEntries(rows);
}

export function loadDeck(): DeckState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return EMPTY_DECK;
    const parsed = JSON.parse(raw) as Partial<DeckState>;
    const swipes = parsed.swipes && typeof parsed.swipes === 'object' ? parsed.swipes : {};
    const keptIds = Object.entries(swipes)
      .filter(([, value]) => (value as any)?.verdict === 'kept')
      .sort((a, b) => ((a[1] as any)?.at || 0) - ((b[1] as any)?.at || 0))
      .map(([id]) => Number(id))
      .filter((id) => Number.isSafeInteger(id) && id > 0)
      .slice(-MAX_SWIPES);
    const saved = Array.isArray(parsed.saved) ? parsed.saved.filter((id) => keptIds.includes(Number(id))) : keptIds;
    const savedAt = parsed.savedAt && typeof parsed.savedAt === 'object' ? parsed.savedAt : {};
    return {
      kept: parsed.kept && typeof parsed.kept === 'object' ? trim(parsed.kept) : {},
      passed: parsed.passed && typeof parsed.passed === 'object' ? trim(parsed.passed) : {},
      keptCount: Math.max(0, Number(parsed.keptCount) || 0),
      passedCount: Math.max(0, Number(parsed.passedCount) || 0),
      swipes: swipes as DeckState['swipes'],
      saved,
      savedAt,
      savedCards: parsed.savedCards && typeof parsed.savedCards === 'object' ? parsed.savedCards : {},
      lastDeal: Array.isArray(parsed.lastDeal) ? parsed.lastDeal.map(Number).filter(Number.isSafeInteger) : [],
    };
  } catch {
    return EMPTY_DECK;
  }
}

export function saveDeck(state: DeckState): void {
  try {
    // Keep the newest swipes first when trimming, or undo loses its history.
    const entries = Object.entries(state.swipes);
    const swipes = entries.length > MAX_SWIPES
      ? Object.fromEntries(entries.sort((a, b) => (b[1]?.at || 0) - (a[1]?.at || 0)).slice(0, MAX_SWIPES))
      : state.swipes;
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ ...state, kept: trim(state.kept), passed: trim(state.passed), swipes })
    );
  } catch {
    /* a browser with storage closed still gets a working deck for this visit */
  }
}

/**
 * Take one swipe off a copy of the state: its facets lose a vote and its entry
 * goes. Used by undo, and by a card swiped a second time — re-voting must replace
 * the old vote, never add a second one.
 */
function retract(state: DeckState, cardId: string): DeckState {
  const entry = state.swipes[cardId];
  if (!entry) return state;
  const kept = { ...state.kept };
  const passed = { ...state.passed };
  for (const key of entry.facets || []) {
    if (entry.verdict === 'kept' && kept[key]) {
      kept[key] -= 1;
      if (kept[key] <= 0) delete kept[key];
    } else if (entry.verdict === 'passed' && passed[key]) {
      passed[key] -= 1;
      if (passed[key] <= 0) delete passed[key];
    }
  }
  const swipes = { ...state.swipes };
  delete swipes[cardId];
  const savedAt = { ...state.savedAt };
  delete savedAt[cardId];
  const savedCards = { ...state.savedCards };
  delete savedCards[cardId];
  return {
    ...state,
    kept,
    passed,
    keptCount: Math.max(0, state.keptCount - (entry.verdict === 'kept' ? 1 : 0)),
    passedCount: Math.max(0, state.passedCount - (entry.verdict === 'passed' ? 1 : 0)),
    swipes,
    saved: state.saved.filter((value) => value !== Number(cardId)),
    savedAt,
    savedCards,
  };
}

/** Swipe once. The verdict, the belief and the saved list move together. */
export function recordSwipe(state: DeckState, card: Card, verdict: Swipe, at = Date.now()): DeckState {
  const facets = facetsOf(card).map((facet) => facet.key);
  // A card already swiped is flippers, not a new vote. Passing a card you kept
  // must withdraw the keep, or the deck goes on believing it.
  const base = retract(state, String(card.id));
  const next = learn(base, facets, verdict);
  const swipes = {
    ...next.swipes,
    [card.id]: { verdict, at, title: card.title, company: card.company, facets },
  };
  const saved = verdict === 'kept'
    ? [...base.saved.filter((id) => id !== card.id), card.id]
    : base.saved.filter((id) => id !== card.id);
  const savedAt = { ...base.savedAt };
  if (verdict === 'kept') savedAt[String(card.id)] = at;
  else delete savedAt[String(card.id)];
  const savedCards = { ...base.savedCards };
  if (verdict === 'kept') {
    const gist = String((card as any).gist || '');
    savedCards[String(card.id)] = { ...card, ...(gist ? { gist: gist.slice(0, KEPT_GIST) } : {}) };
  } else {
    delete savedCards[String(card.id)];
  }
  return { ...base, ...next, swipes, saved, savedAt, savedCards, lastDeal: base.lastDeal.filter((id) => id !== card.id) };
}

/** The most recent swipe, or null. Ties go to the later key, never to an
 * arbitrary object order — the same millisecond is common in a test, undo has
 * to be predictable even then. */
function latest(state: DeckState): [string, DeckState['swipes'][string]] | null {
  let best: [string, DeckState['swipes'][string]] | null = null;
  for (const [id, entry] of Object.entries(state.swipes)) {
    if (!best) { best = [id, entry]; continue; }
    const diff = (entry?.at || 0) - (best[1]?.at || 0);
    if (diff > 0 || (diff === 0 && Number(id) > Number(best[0]))) best = [id, entry];
  }
  return best;
}

/** Take back the most recent swipe, beliefs and all. */
export function undo(state: DeckState): { state: DeckState; cardId: number | null; verdict: Swipe | null } {
  const entry = latest(state);
  if (!entry) return { state, cardId: null, verdict: null };
  const [id, last] = entry;
  return { cardId: Number(id), verdict: last.verdict, state: retract(state, id) };
}
