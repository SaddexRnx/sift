import { getDb, nowIso } from '../db.ts';
import type { Profile } from './rules.ts';
import { extractCvFacts, type CvFacts } from './cv.ts';

function jsonArr(v: unknown): any[] {
  if (Array.isArray(v)) return v;
  if (typeof v === 'string') {
    try {
      const p = JSON.parse(v);
      return Array.isArray(p) ? p : [];
    } catch {
      return v.split(',').map((s) => s.trim()).filter(Boolean);
    }
  }
  return [];
}

export function loadProfile(userId: number): Profile {
  const row = getDb().prepare('SELECT * FROM profiles WHERE user_id = ?').get(userId) as any;
  if (!row) {
    return {
      headline: '', location: '', countries: [], remote_ok: true, remote_scope: 'targets', languages: [],
      needs_sponsorship: false, years: 0, seniority: '', titles: [], skills: [], exclude: [],
      min_salary: null, currency: 'EUR', cv_text: '', cv_facts: null, ui_lang: 'en', translate_jobs: false,
    };
  }
  // Self-healing: a CV saved before facts existed gets them on first read, once.
  let facts = parseFacts(row.cv_facts);
  if (!facts && row.cv_text && String(row.cv_text).trim().length > 40) {
    facts = extractCvFacts(row.cv_text);
    try {
      getDb().prepare('UPDATE profiles SET cv_facts = ? WHERE user_id = ?').run(JSON.stringify(facts), userId);
    } catch {
      /* read-only callers must still get a profile */
    }
  }

  return {
    headline: row.headline || '',
    location: row.location || '',
    countries: jsonArr(row.countries).map(String),
    remote_ok: !!row.remote_ok,
    remote_scope: row.remote_scope === 'anywhere' ? 'anywhere' : 'targets',
    languages: jsonArr(row.languages).map((l: any) =>
      typeof l === 'string' ? { lang: l, level: '' } : { lang: String(l.lang || ''), level: String(l.level || '') }
    ),
    needs_sponsorship: !!row.needs_sponsorship,
    years: Number(row.years || 0),
    seniority: row.seniority || '',
    titles: jsonArr(row.titles).map(String),
    skills: jsonArr(row.skills).map(String),
    exclude: jsonArr(row.exclude).map(String),
    min_salary: row.min_salary ? Number(row.min_salary) : null,
    currency: row.currency || 'EUR',
    cv_text: row.cv_text || '',
    cv_facts: facts,
    ui_lang: row.ui_lang === 'fr' ? 'fr' : 'en',
    translate_jobs: !!row.translate_jobs,
  };
}

export function saveProfile(userId: number, p: Partial<Profile>): Profile {
  const db = getDb();
  const current = loadProfile(userId);
  // A partial update must not erase fields it did not mention: spreading an
  // explicit `undefined` overwrites the stored value.
  const given = Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined));
  const next: Profile = {
    ...current,
    ...given,
    countries: given.countries ?? current.countries,
    languages: given.languages ?? current.languages,
    titles: given.titles ?? current.titles,
    skills: given.skills ?? current.skills,
    exclude: given.exclude ?? current.exclude,
    ui_lang: given.ui_lang === 'fr' ? 'fr' : given.ui_lang === 'en' ? 'en' : current.ui_lang,
    translate_jobs: given.translate_jobs ?? current.translate_jobs,
  };
  db.prepare(
    `INSERT INTO profiles (user_id, headline, location, countries, remote_ok, remote_scope, languages, needs_sponsorship,
        years, seniority, titles, skills, exclude, min_salary, currency, cv_text, cv_facts, ui_lang, translate_jobs, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(user_id) DO UPDATE SET
       headline = excluded.headline, location = excluded.location, countries = excluded.countries,
       remote_ok = excluded.remote_ok, remote_scope = excluded.remote_scope, languages = excluded.languages,
       needs_sponsorship = excluded.needs_sponsorship, years = excluded.years,
       seniority = excluded.seniority, titles = excluded.titles, skills = excluded.skills,
       exclude = excluded.exclude, min_salary = excluded.min_salary, currency = excluded.currency,
       cv_text = excluded.cv_text, cv_facts = excluded.cv_facts, ui_lang = excluded.ui_lang,
       translate_jobs = excluded.translate_jobs, updated_at = excluded.updated_at`
  ).run(
    userId,
    String(next.headline || '').slice(0, 200),
    String(next.location || '').slice(0, 160),
    JSON.stringify(next.countries.slice(0, 40)),
    next.remote_ok ? 1 : 0,
    next.remote_scope === 'anywhere' ? 'anywhere' : 'targets',
    JSON.stringify(next.languages.slice(0, 12)),
    next.needs_sponsorship ? 1 : 0,
    Math.max(0, Math.min(60, Number(next.years) || 0)),
    String(next.seniority || '').slice(0, 40),
    JSON.stringify(next.titles.map((s) => String(s).slice(0, 80)).slice(0, 20)),
    JSON.stringify(next.skills.map((s) => String(s).slice(0, 60)).slice(0, 60)),
    JSON.stringify(next.exclude.map((s) => String(s).slice(0, 60)).slice(0, 30)),
    next.min_salary ? Math.round(Number(next.min_salary)) : null,
    String(next.currency || 'EUR').slice(0, 8),
    String(next.cv_text || '').slice(0, 120_000),
    next.cv_facts ? JSON.stringify(next.cv_facts) : '',
    next.ui_lang === 'fr' ? 'fr' : 'en',
    next.translate_jobs ? 1 : 0,
    nowIso()
  );
  return next;
}

function parseFacts(raw: unknown): CvFacts | null {
  if (!raw) return null;
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!parsed || typeof parsed !== 'object' || !Array.isArray((parsed as any).skills)) return null;
    return parsed as CvFacts;
  } catch {
    return null;
  }
}

/**
 * Facts are always derived here, never accepted from the client: the CV text is
 * the only input, so the same text always produces the same evidence.
 */
export function withFacts(p: Profile): Profile {
  const facts = p.cv_text && p.cv_text.trim().length > 40 ? extractCvFacts(p.cv_text) : null;
  return { ...p, cv_facts: facts };
}
