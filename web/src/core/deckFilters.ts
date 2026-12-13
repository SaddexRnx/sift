/**
 * Deck filters: a visitor narrows the hand before it is dealt.
 *
 * Three questions, the three a job seeker actually asks of a posting:
 *   - Where: remote, or a named country.
 *   - Is it open to me: no stated experience gate, or a floor no higher than X.
 *   - Is it fresh: listed in the last day, three days or week. A week is the most.
 *
 * Where and level are computed in the browser from the cards already on the
 * page: nothing about a visitor, their country included, is sent to the server.
 * The age is the exception, because the server has to deal from that window.
 * The choice is kept beside the deck in localStorage.
 */
import { salaryBand, type Card } from './taste.ts';

export type Fresh = 'day' | '3days' | 'week';
export const FRESH_DAYS: Record<Fresh, number> = { day: 1, '3days': 3, week: 7 };
export type Level = 'any' | 'junior' | 'mid' | 'senior';

export type Kind = 'any' | 'job' | 'internship' | 'volunteer';
export type Filters = {
  /** Empty means every country; 'remote' is the remote-only switch. */
  where: string;
  level: Level;
  fresh: Fresh;
  /** Absent means everything. */
  kind?: Kind;
  /** Only cards that state their pay. */
  paid?: boolean;
};

export const NO_FILTERS: Filters = { where: '', level: 'any', fresh: 'week' };

const KEY = 'sift:deck-filters:v1';

export function loadFilters(store: Pick<Storage, 'getItem'> = localStorage): Filters {
  try {
    const raw = store.getItem(KEY);
    if (!raw) return NO_FILTERS;
    const parsed = JSON.parse(raw) as Partial<Filters>;
    const kind = parsed.kind === 'job' || parsed.kind === 'internship' || parsed.kind === 'volunteer' ? parsed.kind : null;
    return {
      ...(kind ? { kind } : {}),
      ...(parsed.paid === true ? { paid: true } : {}),
      where: typeof parsed.where === 'string' ? parsed.where : '',
      level: parsed.level === 'junior' || parsed.level === 'mid' || parsed.level === 'senior' ? parsed.level : 'any',
      // 'any' and 'month' were saved by the deck before the week limit.
      fresh: parsed.fresh === 'day' || parsed.fresh === '3days' ? parsed.fresh : 'week',
    };
  } catch {
    return NO_FILTERS;
  }
}

export function saveFilters(filters: Filters, store: Pick<Storage, 'setItem'> = localStorage): void {
  try { store.setItem(KEY, JSON.stringify(filters)); } catch { /* private mode: filters last the visit */ }
}

export function activeCount(filters: Filters): number {
  return (filters.where ? 1 : 0) + (filters.level === 'any' ? 0 : 1) + (filters.fresh === 'week' ? 0 : 1) +
    (!filters.kind || filters.kind === 'any' ? 0 : 1) + (filters.paid ? 1 : 0);
}

/** The seniority a title states, where it states one. */
export function levelOf(title: string): Level {
  const words = title.toLowerCase();
  if (/\b(lead|principal|staff|senior|sr\.?|head of|director|vp|chief|manager)\b/.test(words)) return 'senior';
  if (/\b(junior|jr\.?|entry|graduate|intern|trainee|apprentice)\b/.test(words)) return 'junior';
  return 'mid';
}

const LEVEL_ORDER: Record<Exclude<Level, 'any'>, number> = { junior: 0, mid: 1, senior: 2 };

/** True when the posting is no more senior than the reader asked for. */
function fitsLevel(card: Card, level: Level): boolean {
  if (level === 'any') return true;
  return LEVEL_ORDER[levelOf(card.title)] <= LEVEL_ORDER[level];
}

function recentEnough(card: Card, fresh: Fresh): boolean {
  const stamp = Date.parse(String(card.posted_at ?? card.first_seen_at ?? ''));
  if (!Number.isFinite(stamp)) return false;
  const days = (Date.now() - stamp) / 86_400_000;
  return days <= FRESH_DAYS[fresh];
}

function whereFits(card: Card, where: string): boolean {
  if (!where) return true;
  if (where === 'remote') return !!card.remote;
  return (card.country ?? '').toLowerCase() === where.toLowerCase();
}

function kindFits(card: Card, kind: Kind | undefined): boolean {
  if (!kind || kind === 'any') return true;
  const type = card.employment_type || '';
  return kind === 'job' ? type !== 'internship' && type !== 'volunteer' : type === kind;
}

export function matches(card: Card, filters: Filters): boolean {
  if (!kindFits(card, filters.kind)) return false;
  if (filters.paid && salaryBand(card.salary_min, card.salary_max) === 'salary-unstated') return false;
  return whereFits(card, filters.where) && fitsLevel(card, filters.level) && recentEnough(card, filters.fresh);
}

export function applyFilters(cards: Card[], filters: Filters): Card[] {
  return cards.filter((card) => matches(card, filters));
}

/** The countries in this hand, most common first, capped so the picker stays short. */
export function countriesIn(cards: Card[], limit = 14): { code: string; count: number }[] {
  const seen = new Map<string, number>();
  for (const card of cards) {
    const code = (card.country ?? '').toLowerCase();
    if (!code || !/^[a-z]{2}$/.test(code)) continue;
    seen.set(code, (seen.get(code) ?? 0) + 1);
  }
  return [...seen.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([code, count]) => ({ code, count }));
}

/** How many of the whole deck pay enough to say a figure. */
export function paidShare(cards: Card[]): number {
  if (!cards.length) return 0;
  const withPay = cards.filter((card) => salaryBand(card.salary_min, card.salary_max) === 'stated').length;
  return withPay / cards.length;
}
