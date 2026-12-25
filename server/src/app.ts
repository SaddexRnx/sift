/**
 * The API. One file, because a router split into twelve files hides the shape
 * of the thing. Sections are marked; each handler is small on purpose.
 */
import { createRouter, HttpError, bad, notFound, forbidden, randomToken, setCookie, parseCookies } from './http.ts';
import type { Ctx } from './http.ts';
import { getDb, nowIso, setting, setSetting, withBusyRetry } from './db.ts';
import { KEEP_DAYS, DailyEstimate, classifyPath, cleanRoute, csvCell, groupRoute, looksLikeAPageView, utcDay } from './core/analytics.ts';
import {
  createSession, destroySession, requireUser, requireAdmin, createUser, verifyPassword,
  registrationMode, consumeInvite, markInvite, bootstrapAdmin, type User,
} from './auth.ts';
import { loadProfile, saveProfile, withFacts } from './core/profile.ts';
import { ghostOf, ghostNote, freshClause, roleWordOf, aggregateSalary, SALARY_FLOOR, SALARY_CEIL } from './core/ghost.ts';
import { normCompany } from './core/normalize.ts';
import { scoreJob, profileReady } from './core/rules.ts';
import { extractPdfText } from './core/pdf.ts';
import { extractDocxText, extractPlainText } from './core/docx.ts';
import { extractCvFacts } from './core/cv.ts';
import { analyse, tailoredSummary, postingSkills } from './core/tailor.ts';
import { COUNTRIES, TITLES, SKILLS, LANGUAGES, SENIORITIES } from './core/catalog.ts';
import { scanProgress, runScan, rankOne, rankAllUsers, rankUser, ensureSeeded } from './core/scanner.ts';
import { detectAts, ALL_PROVIDERS } from './providers/index.ts';
import { readDataset } from './providers/dataset.ts';
import { enrichIfThin } from './providers/detail.ts';
import { upsertMany } from './core/upsert.ts';
import { snapshot, onSnapshot } from './core/snapshot.ts';
import { readAll, readGet } from './core/reads.ts';
import { dutyLine, pickDeal, roleKey, skillsIn, yearsIn, type DealRow } from './core/cardfacts.ts';
import { llmConfig, llmEnabled, deepScore, draftLetter, draftCvSummary, draftApplicationEmailAi, providerLabel, publicProviders, saveProviders, testModel } from './core/llm.ts';
import { draftLocalLetter } from './core/tailor.ts';
import { appendApplicationActivity, applicationStats, createTailoredCvSnapshot, getApplicationActivity, getPacketVersions, isoDate, savePacketVersion, updatePacketStatus } from './core/application.ts';
import { resumePayload, resumePreview, letterPayload, cvTextFromSnapshot, themeList } from './core/documents.ts';
import { DEFAULT_THEME } from './core/pdf/themes.ts';
import { draftApplicationEmail, applicationEmailText } from './core/email.ts';
import { buildInterviewKit } from './core/interview.ts';
import { draftOutreach, findContacts } from './core/outreach.ts';
import { buildNegotiation } from './core/negotiation.ts';
import { followUpsFor } from './core/followup.ts';
import { verifyJob } from './core/liveness.ts';
import { isTranslatable, translateJob } from './core/translate.ts';
import { discoverBoards } from './providers/discover.ts';

import { resolve } from 'node:path';

const router = createRouter({ staticDir: resolve(process.cwd(), 'web/dist') });

function publicUser(u: User) {
  return { id: u.id, email: u.email, name: u.name, role: u.role };
}

function str(v: unknown, max = 400): string {
  return String(v ?? '').slice(0, max);
}

/** Simple in-memory throttle for auth endpoints. */
const attempts = new Map<string, { n: number; until: number }>();
function throttle(key: string, limit = 10, windowMs = 60_000) {
  const now = Date.now();
  const cur = attempts.get(key);
  if (!cur || cur.until < now) {
    attempts.set(key, { n: 1, until: now + windowMs });
    return;
  }
  cur.n++;
  if (cur.n > limit) throw new HttpError(429, 'Too many attempts. Wait a minute.', 'rate_limited');
}

// ─── Session ────────────────────────────────────────────────────────────────

router.get('/api/health', () => ({ ok: true, now: nowIso() }));

router.get('/api/bootstrap', (ctx) => {
  const db = getDb();
  const users = (db.prepare('SELECT COUNT(*) AS n FROM users').get() as any).n as number;
  const summary = snapshot();
  // An index that was empty when last counted is filling now, and counting it is cheap.
  const jobs = summary.jobs || (db.prepare('SELECT COUNT(*) AS n FROM jobs').get() as any).n as number;
  const sources = summary.sourceCount;
  return {
    needsSetup: users === 0,
    registration: registrationMode(),
    jobs,
    sources,
    providers: ALL_PROVIDERS.length,
    llm: llmEnabled(),
    version: '0.1.0',
  };
});

router.post('/api/auth/register', (ctx) => {
  const mode = registrationMode();
  if (mode === 'closed') throw new HttpError(403, 'Sign-ups are closed on this instance', 'closed');
  const email = str(ctx.body.email, 200);
  throttle(`reg:${ctx.ip}`, 8);
  const db = getDb();
  const isFirst = (db.prepare('SELECT COUNT(*) AS n FROM users').get() as any).n === 0;
  if (mode === 'invite' && !isFirst) {
    const code = str(ctx.body.invite, 40);
    if (!code || !consumeInvite(code)) throw new HttpError(403, 'A valid invite code is required', 'invite');
    const user = createUser(email, str(ctx.body.password, 200), str(ctx.body.name, 80), 'member');
    if (ctx.body.ui_lang === 'fr' || ctx.body.ui_lang === 'en') saveProfile(user.id, { ui_lang: ctx.body.ui_lang });
    markInvite(code, user.id);
    createSession(user.id, ctx.ip, String(ctx.req.headers['user-agent'] || ''), ctx.res);
    return { user: publicUser(user) };
  }
  // Only the very first account takes the keys. Everyone after it is a member.
  const role = isFirst ? 'admin' : 'member';
  const user = createUser(email, str(ctx.body.password, 200), str(ctx.body.name, 80), role);
  if (ctx.body.ui_lang === 'fr' || ctx.body.ui_lang === 'en') saveProfile(user.id, { ui_lang: ctx.body.ui_lang });
  createSession(user.id, ctx.ip, String(ctx.req.headers['user-agent'] || ''), ctx.res);
  return { user: publicUser(user) };
});

/**
 * Claiming is only for an instance that has no admin account at all. "Never
 * signed in" is not the same thing: the first person to register has not.
 */
function hasAdmin(): boolean {
  const row = getDb().prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").get() as any;
  return Number(row?.n || 0) > 0;
}

router.post('/api/admin/claim', (ctx) => {
  const u = requireUser(ctx);
  if (u.role === 'admin') return { ok: true, alreadyAdmin: true };
  if (hasAdmin()) throw new HttpError(403, 'This instance already has an admin', 'has_admin');
  getDb().prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(u.id);
  return { ok: true, role: 'admin' };
});

router.get('/api/admin/claimable', (ctx) => {
  requireUser(ctx);
  return { claimable: !hasAdmin() };
});

router.post('/api/auth/login', (ctx) => {
  const email = str(ctx.body.email, 200).toLowerCase().trim();
  throttle(`login:${ctx.ip}:${email}`, 10);
  const row = getDb().prepare('SELECT * FROM users WHERE email = ?').get(email) as any;
  if (!row || !verifyPassword(str(ctx.body.password, 200), row.password_hash))
    throw new HttpError(401, 'Email or password is wrong', 'bad_credentials');
  getDb().prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(nowIso(), row.id);
  createSession(row.id, ctx.ip, String(ctx.req.headers['user-agent'] || ''), ctx.res);
  return { user: publicUser({ id: row.id, email: row.email, name: row.name, role: row.role }) };
});

router.post('/api/auth/logout', (ctx) => {
  destroySession(ctx);
  return { ok: true };
});

router.get('/api/me', (ctx) => {
  if (!ctx.user) return { user: null, registration: registrationMode(), llm: false };
  const profile = loadProfile(ctx.user.id);
  const stats = statsFor(ctx.user.id);
  return {
    user: publicUser(ctx.user),
    profile,
    profileReady: profileReady(profile),
    cv: profile.cv_facts
      ? {
          skills: profile.cv_facts.skills.length,
          years: profile.cv_facts.years,
          seniority: profile.cv_facts.seniority,
          titles: profile.cv_facts.titles,
          languages: profile.cv_facts.languages,
          metrics: profile.cv_facts.metrics.length,
          lines: profile.cv_facts.lines,
        }
      : null,
    stats,
    registration: registrationMode(),
    llm: llmEnabled(ctx.user.id),
    llmProvider: providerLabel(ctx.user.id),
    isAdmin: ctx.user.role === 'admin',
  };
});

// ─── Vocabulary ─────────────────────────────────────────────────────────────

/**
 * One source of truth for the pickers. The client renders these; the CV parser
 * matches against the same list, so a chip the user picks is a fact it can find.
 */
router.get('/api/catalog', () => ({
  titles: TITLES,
  skills: SKILLS,
  countries: COUNTRIES,
  languages: LANGUAGES,
  seniorities: SENIORITIES,
}));

/**
 * Turn the browser's coordinates into a place the index can filter by. The
 * lookup is server-side so we can send a proper user agent and cache it; jobs
 * do not carry coordinates, so city + country is the honest granularity.
 */
const placeCache = new Map<string, { at: number; place: any }>();
router.get('/api/geo/reverse', async (ctx) => {
  requireUser(ctx);
  const lat = Number(ctx.query.get('lat'));
  const lon = Number(ctx.query.get('lon'));
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    throw bad('A valid latitude and longitude are required');
  }
  const key = `${lat.toFixed(3)},${lon.toFixed(3)}`;
  const cached = placeCache.get(key);
  if (cached && Date.now() - cached.at < 24 * 60 * 60_000) return { place: cached.place, cached: true };
  let res: Response;
  try {
    res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=10&addressdetails=1&accept-language=en&lat=${lat}&lon=${lon}`,
      { headers: { 'user-agent': 'Sift local job index (personal use)' }, signal: AbortSignal.timeout(8_000) }
    );
  } catch {
    throw new HttpError(502, 'Could not reach the place lookup. Enter a city instead.', 'geo_unreachable');
  }
  if (!res.ok) throw new HttpError(502, 'The place lookup did not answer. Enter a city instead.', 'geo_failed');
  const data = await res.json().catch(() => null);
  const address = data?.address || {};
  const city = String(address.city || address.town || address.village || address.municipality || address.county || '').trim();
  const region = String(address.state || address.region || '').trim();
  const country = String(address.country || '').trim();
  const countryCode = String(address.country_code || '').toUpperCase();
  const place = { city, region, country, countryCode, label: [city, region, country].filter(Boolean).slice(0, 2).join(', ') || String(data?.display_name || '') };
  placeCache.set(key, { at: Date.now(), place });
  return { place, cached: false };
});

/**
 * CV upload → text. Accepts a base64 payload rather than multipart: one less
 * parser, and the browser can read the file it already has.
 */
router.post('/api/cv/parse', (ctx) => {
  const u = requireUser(ctx);
  const name = str(ctx.body.name, 200).toLowerCase();
  const b64 = str(ctx.body.data, 12_000_000);
  if (!b64) throw bad('No file sent');
  const buf = Buffer.from(b64.replace(/^data:[^;]+;base64,/, ''), 'base64');
  if (!buf.length) throw bad('That file was empty');
  if (buf.length > 8 * 1024 * 1024) throw bad('Keep the file under 8 MB');

  try {
    if (name.endsWith('.pdf') || buf.subarray(0, 5).toString('latin1') === '%PDF-') {
      const res = extractPdfText(buf);
      if (!res.text) {
        // Two different failures, two different fixes: a scan needs OCR or the
        // original file, an unreadable encoding needs a re-export.
        throw new HttpError(
          422,
          res.note === 'unreadable font encoding'
            ? 'That PDF has text, but its fonts do not carry readable character codes, so nothing can be quoted from it. Open it in Word or Google Docs and export again as PDF, or upload the .docx.'
            : 'That PDF has no text layer — it looks like a scan or an image export. Open it, select all and copy, or upload the original .docx / .txt.',
          'no_text_layer'
        );
      }
      const facts = extractCvFacts(res.text);
      return { text: res.text, pages: res.pages, kind: 'pdf', name, facts: summary(facts) };
    }
    if (name.endsWith('.docx')) {
      const text = extractDocxText(buf);
      return { text, pages: null, kind: 'docx', name, facts: summary(extractCvFacts(text)) };
    }
    if (name.endsWith('.doc')) {
      throw new HttpError(422, 'Old .doc files cannot be read. Save as .docx or PDF, or paste the text.', 'old_doc');
    }
    const text = extractPlainText(buf);
    return { text, pages: null, kind: 'text', name, facts: summary(extractCvFacts(text)) };
  } catch (e: any) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(422, e?.message || 'Could not read that file', 'cv_unreadable');
  }
});

function summary(facts: ReturnType<typeof extractCvFacts>) {
  return {
    skills: facts.skills.length,
    years: facts.years,
    seniority: facts.seniority,
    titles: facts.titles,
    languages: facts.languages,
    metrics: facts.metrics.length,
  };
}

// ─── Profile ────────────────────────────────────────────────────────────────

router.get('/api/profile', (ctx) => {
  const u = requireUser(ctx);
  return { profile: loadProfile(u.id), ready: profileReady(loadProfile(u.id)) };
});

router.put('/api/profile', async (ctx) => {
  const u = requireUser(ctx);
  const b = ctx.body || {};
  const profile = saveProfile(u.id, {
    // Only what the request actually carries. str(undefined) is '', and saving
    // '' would erase a field the client never mentioned.
    headline: b.headline !== undefined ? str(b.headline, 200) : undefined,
    location: b.location !== undefined ? str(b.location, 160) : undefined,
    countries: Array.isArray(b.countries) ? b.countries.map((c: unknown) => str(c, 8)) : undefined,
    remote_ok: b.remote_ok !== undefined ? !!b.remote_ok : undefined,
    remote_scope: b.remote_scope === 'anywhere' || b.remote_scope === 'targets' ? b.remote_scope : undefined,
    languages: Array.isArray(b.languages) ? b.languages : undefined,
    needs_sponsorship: b.needs_sponsorship !== undefined ? !!b.needs_sponsorship : undefined,
    years: b.years !== undefined ? Number(b.years) : undefined,
    seniority: b.seniority !== undefined ? str(b.seniority, 40) : undefined,
    titles: Array.isArray(b.titles) ? b.titles : undefined,
    skills: Array.isArray(b.skills) ? b.skills : undefined,
    exclude: Array.isArray(b.exclude) ? b.exclude : undefined,
    min_salary:
      b.min_salary === undefined ? undefined : b.min_salary === null || b.min_salary === '' ? null : Number(b.min_salary) || null,
    currency: b.currency !== undefined ? str(b.currency, 8) : undefined,
    cv_text: b.cv_text !== undefined ? str(b.cv_text, 120_000) : undefined,
    ui_lang:
      b.ui_lang === undefined
        ? undefined
        : b.ui_lang === 'en' || b.ui_lang === 'fr'
          ? b.ui_lang
          : (() => { throw bad('Unsupported interface language'); })(),
    translate_jobs: b.translate_jobs !== undefined ? !!b.translate_jobs : undefined,
  });
  // Facts are re-read from the text on every save, so the evidence a score
  // cites can never drift from the CV it claims to come from.
  const withFactsProfile = saveProfile(u.id, withFacts(profile));
  const ranked = b.re_rank === false ? 0 : await rankUser(u.id, { full: true });
  return {
    profile: withFactsProfile,
    ready: profileReady(withFactsProfile),
    ranked,
    cv: withFactsProfile.cv_facts
      ? {
          skills: withFactsProfile.cv_facts.skills.length,
          years: withFactsProfile.cv_facts.years,
          seniority: withFactsProfile.cv_facts.seniority,
          titles: withFactsProfile.cv_facts.titles,
        }
      : null,
  };
});

// ─── Jobs ───────────────────────────────────────────────────────────────────

function jobSelect(userId: number) {
  return `SELECT j.id, j.title, j.company, j.location, j.country, j.remote, j.employment_type,
            j.seniority, j.salary_min, j.salary_max, j.currency, j.posted_at, j.first_seen_at,
            j.canonical_url, j.apply_url, j.source, j.quality, j.department,
            j.liveness, j.liveness_checked_at,
            uj.state, uj.score, uj.note,
            (SELECT COUNT(*) FROM job_sources js WHERE js.job_id = j.id) AS source_count,
            (SELECT COUNT(*) FROM job_sources js WHERE js.job_id = j.id AND js.provider = j.source) AS own_source
          FROM jobs j
          LEFT JOIN user_jobs uj ON uj.job_id = j.id AND uj.user_id = ?`;
}

const HIDDEN_STATES = ['dismissed'];


// ─── The public reading room ────────────────────────────────────────────────
// No account, no CV and no score. These routes expose only what a posting
// already says in public, so a person can read the index before deciding
// whether to install anything. They deliberately never touch users, kits or
// user_jobs.

// The public reading room asks the same aggregate questions on every visit.
// Cache the answers: a sweep is the only writer, and the cache is emptied when
// its new numbers are in. The queries themselves run on the reader threads.
const PUBLIC_CACHE_TTL = 15_000;
const PUBLIC_LIST_TTL = 10 * 60_000;
const PUBLIC_CACHE_MAX = 500;
const publicCache = new Map<string, { at: number; value: any }>();

// Set SIFT_TRACE=1 to print per-step timings for the heaviest reads.
const traceOn = process.env.SIFT_TRACE === '1';
function trace<T>(label: string, run: () => T): T {
  if (!traceOn) return run();
  const t0 = performance.now();
  try {
    return run();
  } finally {
    console.error(`[trace] ${label} ${(performance.now() - t0).toFixed(0)}ms`);
  }
}

// The feed's "N results" per filter set. A count over 148k rows is cheap warm
// and expensive cold, and the answer only changes when a sweep writes.
const feedTotals = new Map<string, { at: number; n: number }>();
// A save, a dismissal or a fresh score changes what the feed counts describe.
// Drop the short copies instead of letting the user watch a stale number.
function forgetFeed(userId?: number): void {
  feedTotals.clear();
  if (userId != null) insightsCache.delete(userId);
}

function feedTotal(key: string, load: () => number): number {
  const hit = feedTotals.get(key);
  if (hit && Date.now() - hit.at < 20_000) return hit.n;
  const n = load();
  if (feedTotals.size > 80) feedTotals.clear();
  feedTotals.set(key, { at: Date.now(), n });
  return n;
}

// Insights walks the whole corpus twice (per-source totals, per-company
// applications). It is a dashboard, not a live feed: a 20-second copy keeps a
// second visit instant without ever hiding work the person just did.
const insightsCache = new Map<number, { at: number; value: any }>();

// Some feeds hand us UTF-8 bytes already decoded as Windows-1252. Repair one
// damaged run at a time; a real accent must never turn into a replacement
// character, so a failed round-trip leaves that run untouched.
const CP1252_BACK: Record<string, number> = {
  '€': 0x80, '‚': 0x82, 'ƒ': 0x83, '„': 0x84, '…': 0x85, '†': 0x86, '‡': 0x87,
  'ˆ': 0x88, '‰': 0x89, 'Š': 0x8a, '‹': 0x8b, 'Œ': 0x8c, 'Ž': 0x8e,
  '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97,
  '˜': 0x98, '™': 0x99, 'š': 0x9a, '›': 0x9b, 'œ': 0x9c, 'ž': 0x9e, 'Ÿ': 0x9f,
};

function repairMojibake(text: string): string {
  // Repair one damaged sequence at a time. A description can mix clean Unicode
  // (a real en dash, a curly quote) with a few Windows-1252 runs; refusing the
  // whole string would leave every one of those runs broken.
  return text.replace(/(?:Ã[\u0080-\u00BF]|â[\u0080-\u00BF\u2018-\u2122]{1,2}|Â[\u0080-\u00BF])/g, (chunk) => {
    const bytes: number[] = [];
    for (const ch of chunk) {
      const cp = ch.codePointAt(0)!;
      if (cp <= 0xff) bytes.push(cp);
      else if (CP1252_BACK[ch] !== undefined) bytes.push(CP1252_BACK[ch]);
      else return chunk;
    }
    const fixed = Buffer.from(bytes).toString('utf8');
    return fixed.includes('\uFFFD') ? chunk : fixed;
  });
}

function publicCached<T>(key: string, load: () => T, ttl = PUBLIC_CACHE_TTL): T {
  const hit = publicCache.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.value as T;
  // A promise is kept as it is, so two readers asking at once share one query.
  const value = load();
  publicCache.delete(key);
  if (publicCache.size >= PUBLIC_CACHE_MAX) publicCache.delete(publicCache.keys().next().value as string);
  publicCache.set(key, { at: Date.now(), value });
  if (value instanceof Promise) value.catch(() => publicCache.delete(key));
  return value;
}

// New numbers mean new postings: forget the old answers, then ask the common
// questions once so that the first visitor does not wait on a cold disk.
onSnapshot(() => {
  publicCache.clear();
  Promise.all([
    publicJobs(new URLSearchParams()),
    publicJobs(new URLSearchParams('remote=1')),
    publicOpenings(new URLSearchParams()),
    deckPool(7),
  ]).catch((err) => console.error('cache warm-up failed:', err));
});

function publicAggregate() {
  const s = snapshot();
  return { jobs: s.jobs, open: s.open, companies: s.companies, sources: s.sources, facets: s.facets };
}

router.get('/api/public/stats', () => {
  const db = getDb();
  const s = snapshot();
  const counts = { jobs: s.jobs, open: s.open, sources: s.sourceCount, companies: s.companies };
  return { ...counts, lastScan: setting('last_scan_at'), generatedAt: nowIso() };
});

router.get('/api/public/jobs', (ctx) => publicJobs(ctx.query));

function publicJobs(query: URLSearchParams) {
  return publicCached(`jobs:${query}`, () => loadPublicJobs(query), PUBLIC_LIST_TTL);
}

async function loadPublicJobs(query: URLSearchParams) {
  const ctx = { query };
  const q = str(ctx.query.get('q'), 200).trim();
  const remote = ctx.query.get('remote');
  const seniority = str(ctx.query.get('seniority'), 30).toLowerCase();
  const city = str(ctx.query.get('city'), 80).trim();
  const source = str(ctx.query.get('source'), 60);
  const sort = str(ctx.query.get('sort') || 'new', 20);
  const rawMinSalary = Number(ctx.query.get('minSalary') || 0);
  const minSalary = Number.isFinite(rawMinSalary) ? rawMinSalary : 0;
  const rawMaxAge = Number(ctx.query.get('maxAge') || 0);
  const maxAge = Number.isFinite(rawMaxAge) ? Math.min(3650, Math.max(0, Math.floor(rawMaxAge))) : 0;
  const rawLimit = Number(ctx.query.get('limit') || 24);
  const rawOffset = Number(ctx.query.get('offset') || 0);
  const limit = Number.isFinite(rawLimit) ? Math.min(50, Math.max(1, Math.floor(rawLimit))) : 24;
  const offset = Number.isFinite(rawOffset) ? Math.min(10_000_000, Math.max(0, Math.floor(rawOffset))) : 0;
  const where: string[] = ["j.liveness <> 'gone'"];
  const params: any[] = [];
  if (q) {
    const terms = q.replace(/[^\p{L}\p{N}\s+#.-]/gu, ' ').split(/\s+/).filter(Boolean).slice(0, 8).map((t) => `\"${t}\"*`).join(' AND ');
    if (terms) {
      where.push('j.id IN (SELECT rowid FROM jobs_fts WHERE jobs_fts MATCH ?)');
      params.push(terms);
    }
  }
  // Newest first walks the date index. The leading + stops SQLite from taking the
  // index on remote instead, which reads every such posting and then sorts them
  // (thirty seconds on a cold disk against a few milliseconds).
  const column = sort === 'salary' || sort === 'company' ? 'j.remote' : '+j.remote';
  if (remote === '1') where.push(`${column} = 1`);
  else if (remote === '0') where.push(`${column} = 0`);
  if ((SENIORITIES as readonly string[]).includes(seniority)) {
    where.push('j.seniority = ?');
    params.push(seniority);
  }
  if (city) { where.push('j.location LIKE ?'); params.push(`%${city}%`); }
  if (source) { where.push('j.source = ?'); params.push(source); }
  const visa = str(ctx.query.get('visa'), 10);
  if (visa === 'yes' || visa === 'no') { where.push('j.visa = ?'); params.push(visa); }
  // Asked through the small index: reading the column itself means walking past
  // each posting's whole text, which took 48 seconds to count.
  else if (visa === 'unknown') where.push('j.id NOT IN (SELECT id FROM jobs WHERE visa IS NOT NULL)');
  if (minSalary > 0) { where.push('COALESCE(j.salary_max, j.salary_min, 0) >= ?'); params.push(minSalary); }
  if (maxAge > 0) { where.push('j.first_seen_at >= ?'); params.push(new Date(Date.now() - maxAge * 864e5).toISOString()); }
  const countrySet = str(ctx.query.get('countries'), 160).split(',').map((c) => c.trim().toUpperCase()).filter((c) => /^[A-Z]{2}$/.test(c)).slice(0, 30);
  const country = str(ctx.query.get('country'), 2).toUpperCase();
  if (countrySet.length) {
    where.push(`j.country IN (${countrySet.map(() => '?').join(',')})`);
    params.push(...countrySet);
  } else if (country) {
    where.push('j.country = ?');
    params.push(country);
  }
  const order = sort === 'salary'
    ? 'COALESCE(j.salary_max, j.salary_min, 0) DESC, COALESCE(j.posted_at, j.first_seen_at) DESC'
    : sort === 'company'
      ? 'j.company COLLATE NOCASE ASC, COALESCE(j.posted_at, j.first_seen_at) DESC'
      : 'COALESCE(j.posted_at, j.first_seen_at) DESC, j.id DESC';
  const whereSql = `WHERE ${where.join(' AND ')}`;
  const rows = await readAll(
    `SELECT j.id, j.title, j.company, j.location, j.country, j.remote, j.employment_type,
            j.seniority, j.salary_min, j.salary_max, j.currency, j.posted_at, j.first_seen_at,
            j.canonical_url, j.apply_url, j.source, j.department, j.liveness, j.visa
       FROM jobs j ${whereSql}
      ORDER BY ${order} LIMIT ? OFFSET ?`,
    ...params, limit, offset
  );
  // The landing page asks for three rows and never reads the facet blocks.
  // Let it skip the global aggregate so the reading room opens immediately.
  const includeFacets = ctx.query.get('facets') !== '0';
  const aggregate = includeFacets ? publicAggregate() : null;
  // The two totals nearly every visitor asks for are already counted.
  const total = where.length === 1
    ? snapshot().open
    : where.length === 2 && remote === '1'
      ? snapshot().facets.remote
      : where.length === 2 && visa === 'unknown'
      ? Math.max(0, snapshot().open - (await readGet<{ n: number }>('SELECT COUNT(*) AS n FROM jobs WHERE visa IS NOT NULL'))!.n)
      : (await readGet<{ n: number }>(`SELECT COUNT(*) AS n FROM jobs j ${whereSql}`, ...params))!.n;
  return {
    jobs: rows,
    total,
    sources: aggregate?.sources ?? [],
    facets: aggregate?.facets ?? null,
    hasMore: offset + rows.length < total,
    generatedAt: nowIso(),
  };
}

/** A posting, or the one it was folded into. */
function jobById(db: ReturnType<typeof getDb>, id: number): any {
  const one = db.prepare('SELECT * FROM jobs WHERE id = ?');
  const job = one.get(id);
  if (job) return job;
  const moved = db.prepare('SELECT job_id FROM job_merges WHERE old_id = ?').get(id) as any;
  return moved ? one.get(moved.job_id) : undefined;
}

router.get('/api/public/jobs/:id', (ctx) => {
  const id = Number(ctx.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) throw bad('Invalid job id');
  const db = getDb();
  const job = jobById(db, id);
  if (!job) throw notFound('That posting is not in the index');
  const description = repairMojibake(String(job.description || '')).slice(0, 30000);
  const contacts = findContacts(description)
    .filter((c) => c.kind === 'linkedin' || (c.kind === 'email' &&
      !/no-?reply|do-?not-?reply/i.test(c.value) &&
      !/^(privacy|legal|press|media|security|abuse|billing|unsubscribe)@/i.test(c.value)))
    .slice(0, 6)
    .map((c) => ({ kind: c.kind, value: c.value }));
  const sources = db.prepare(
    `SELECT js.provider, js.url, p.label FROM job_sources js
       LEFT JOIN provider_health p ON p.provider = js.provider
      WHERE js.job_id = ? ORDER BY js.seen_at ASC`
  ).all(job.id) as any[];
  const similar = db.prepare(
    `SELECT id, title, company, location, remote, posted_at, first_seen_at FROM jobs
      WHERE company_norm = ? AND id != ? AND liveness <> 'gone'
      ORDER BY COALESCE(posted_at, first_seen_at) DESC LIMIT 4`
  ).all(job.company_norm, job.id) as any[];
  return {
    job: {
      id: job.id, title: job.title, company: job.company, location: job.location, country: job.country,
      remote: job.remote, employment_type: job.employment_type, seniority: job.seniority,
      salary_min: job.salary_min, salary_max: job.salary_max, currency: job.currency,
      posted_at: job.posted_at, first_seen_at: job.first_seen_at, department: job.department,
      source: job.source, liveness: job.liveness, description,
      canonical_url: job.canonical_url, apply_url: job.apply_url || job.canonical_url,
      source_count: (db.prepare('SELECT COUNT(*) AS n FROM job_sources WHERE job_id = ?').get(job.id) as any).n as number,
    },
    contacts,
    sources,
    similar,
  };
});

const TRAINING_TITLE =
  "(lower(j.title) LIKE '%trainee%' OR lower(j.title) LIKE '%apprentice%' OR lower(j.title) LIKE '%alternance%' " +
  "OR lower(j.title) LIKE '%graduate program%' OR lower(j.title) LIKE '%graduate scheme%' " +
  "OR lower(j.title) LIKE '%working student%' OR lower(j.title) LIKE '%werkstudent%')";
let opportunityCountCache: { at: number; counts: Record<string, number> } | null = null;

/**
 * The four registers behind /opportunities. Internships, trainee roles and
 * volunteering are already postings, so they are read from jobs and keep their
 * score and detail page; scholarships live in their own table and link out.
 */
router.get('/api/opportunities', async (ctx) => {
  requireUser(ctx);
  const db = getDb();
  const rawKind = str(ctx.query.get('kind') || 'internship', 20);
  const kind = ['internship', 'training', 'volunteer', 'scholarship'].includes(rawKind) ? rawKind : 'internship';
  const q = str(ctx.query.get('q') || '', 120).trim().toLowerCase().replace(/[%_]/g, ' ');
  const rawLimit = Number(ctx.query.get('limit') || 48);
  const rawOffset = Number(ctx.query.get('offset') || 0);
  const limit = Number.isFinite(rawLimit) ? Math.min(100, Math.max(1, Math.floor(rawLimit))) : 48;
  const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.floor(rawOffset)) : 0;

  if (!opportunityCountCache || Date.now() - opportunityCountCache.at > PUBLIC_LIST_TTL) {
    // These read every posting, so they run on a reader thread.
    const count = async (sql: string) => Number((await readGet<{ c: number }>(sql))?.c || 0);
    opportunityCountCache = {
      at: Date.now(),
      counts: {
        scholarship: await count("SELECT COUNT(*) AS c FROM opportunities WHERE kind = 'scholarship'"),
        internship: await count("SELECT COUNT(*) AS c FROM jobs WHERE employment_type = 'internship'"),
        volunteer: await count("SELECT COUNT(*) AS c FROM jobs WHERE employment_type = 'volunteer'"),
        training: await count(`SELECT COUNT(*) AS c FROM jobs j WHERE ${TRAINING_TITLE} AND COALESCE(j.employment_type, '') NOT IN ('internship', 'volunteer')`),
      },
    };
  }

  if (kind === 'scholarship') {
    const where = ["kind = 'scholarship'"];
    const params: any[] = [];
    if (q) {
      where.push('(lower(title) LIKE ? OR lower(summary) LIKE ?)');
      params.push(`%${q}%`, `%${q}%`);
    }
    const clause = where.join(' AND ');
    const total = Number((db.prepare(`SELECT COUNT(*) AS c FROM opportunities WHERE ${clause}`).get(...params) as any)?.c || 0);
    const rows = db
      .prepare(
        `SELECT id, title, summary, deadline, level, source, url, posted_at
         FROM opportunities WHERE ${clause}
         ORDER BY (deadline IS NULL), (deadline < date('now')), deadline ASC, last_seen_at DESC
         LIMIT ? OFFSET ?`,
      )
      .all(...params, limit, offset) as any[];
    return {
      kind,
      total,
      counts: opportunityCountCache.counts,
      items: rows.map((r) => ({
        id: `opportunity-${r.id}`,
        kind,
        title: r.title,
        org: null,
        location: null,
        href: r.url,
        source: r.source,
        postedAt: r.posted_at,
        deadline: r.deadline,
        level: r.level,
        summary: r.summary,
        external: true,
        remote: false,
      })),
    };
  }

  const filter =
    kind === 'internship'
      ? "j.employment_type = 'internship'"
      : kind === 'volunteer'
        ? "j.employment_type = 'volunteer'"
        : `(${TRAINING_TITLE}) AND COALESCE(j.employment_type, '') NOT IN ('internship', 'volunteer')`;
  const search = q ? ' AND (lower(j.title) LIKE ? OR lower(j.company) LIKE ?)' : '';
  const params: any[] = q ? [`%${q}%`, `%${q}%`] : [];
  const where = `WHERE ${filter}${search}`;
  const total = Number((await readGet<{ c: number }>(`SELECT COUNT(*) AS c FROM jobs j ${where}`, ...params))?.c || 0);
  const rows = await readAll(`SELECT j.id, j.title, j.company, j.location, j.canonical_url, j.apply_url, j.source,
              j.posted_at, j.remote, j.employment_type
       FROM jobs j ${where}
       ORDER BY (j.posted_at IS NULL), j.posted_at DESC, j.id DESC
       LIMIT ? OFFSET ?`, ...params, limit, offset);
  return {
    kind,
    total,
    counts: opportunityCountCache.counts,
    items: rows.map((r) => ({
      id: `job-${r.id}`,
      kind,
      title: r.title,
      org: r.company,
      location: r.location,
      href: `/jobs/${r.id}`,
      source: r.source,
      postedAt: r.posted_at,
      deadline: null,
      level: r.employment_type || null,
      summary: null,
      external: false,
      remote: !!r.remote,
    })),
  };
});

/**
 * The deck behind /swipe. Deliberately a small sample: the browser learns from
 * what the reader keeps and asks again, so a handful of cards is enough, and a
 * sample keeps the first card on screen fast on a cold cache.
 */
// A card shows a gist; the whole description belongs to /jobs/:id.
/** The opening line a card shows. Long enough for a paragraph, short enough that
 * a hand of cards stays a small payload; the rest of the posting is one click away. */
const SENTENCE_CHARS = 620;

/**
 * A card has to be worth a swipe. Postings without a country cannot be sorted
 * by market, and postings too thin to summarize are a blank card with a title;
 * both are dropped before the reader ever sees them.
 */
async function publicDeckCards(ids: number[]): Promise<any[]> {
  if (!ids.length) return [];
  const rows = await readAll(
      `SELECT id, title, company, company_norm, location, country, remote, seniority, salary_min, salary_max,
              currency, posted_at, first_seen_at, source, employment_type, department, liveness,
              substr(description, 1, 8000) AS body
         FROM jobs WHERE id IN (${ids.map(() => '?').join(',')})`,
      ...ids
    );
  // The other cities the same company is hiring this title in.
  const companies = [...new Set(rows.map((row) => row.company_norm))];
  const titles = [...new Set(rows.map((row) => row.title))];
  const elsewhere = await readAll<{ company_norm: string; title: string; places: number }>(
    `SELECT company_norm, title, COUNT(DISTINCT location) AS places FROM jobs
      WHERE company_norm IN (${companies.map(() => '?').join(',')})
        AND title IN (${titles.map(() => '?').join(',')}) AND liveness <> 'gone' AND location <> ''
      GROUP BY company_norm, title`,
    ...companies, ...titles
  );
  const places = new Map(elsewhere.map((row) => [roleKey(row.company_norm, row.title), Number(row.places)]));
  const byId = new Map(
    rows.map(({ body, company_norm, ...row }) => {
      const text = String(body || '');
      const duty = dutyLine(text);
      return [
        Number(row.id),
        {
          ...row,
          // The likes page shows this line too, so it travels under the old name.
          gist: duty || '',
          duty,
          skills: skillsIn(`${row.title}\n${text}`),
          years: yearsIn(text),
          more_cities: Math.max(0, (places.get(roleKey(company_norm, row.title)) || 1) - 1),
        },
      ];
    })
  );
  return ids.map((id) => byId.get(id)).filter(Boolean);
}
function publicOpeningWhere(kind: string, q: string) {
  const column =
    kind === 'internship'
      ? "j.employment_type = 'internship'"
      : kind === 'volunteer'
        ? "j.employment_type = 'volunteer'"
        : `(${TRAINING_TITLE}) AND COALESCE(j.employment_type, '') NOT IN ('internship', 'volunteer')`;
  const search = q ? ' AND (lower(j.title) LIKE ? OR lower(j.company) LIKE ?)' : '';
  return { where: `WHERE ${column}${search} AND j.liveness <> 'gone'`, params: q ? [`%${q}%`, `%${q}%`] : [] };
}

/** One full scan over the sample, reused for fifteen seconds across views. */
function publicOpeningCounts(): Promise<Record<string, number>> {
  return publicCached('openings:counts', async () => {
    const count = async (sql: string) => Number((await readGet<{ c: number }>(sql))?.c || 0);
    return {
      internship: await count("SELECT COUNT(*) AS c FROM jobs WHERE employment_type = 'internship' AND liveness <> 'gone'"),
      training: await count(`SELECT COUNT(*) AS c FROM jobs j WHERE (${TRAINING_TITLE}) AND COALESCE(j.employment_type, '') NOT IN ('internship', 'volunteer') AND j.liveness <> 'gone'`),
      volunteer: await count("SELECT COUNT(*) AS c FROM jobs WHERE employment_type = 'volunteer' AND liveness <> 'gone'"),
    };
  }, PUBLIC_LIST_TTL);
}

router.get('/api/public/openings', (ctx) => publicOpenings(ctx.query));

function publicOpenings(query: URLSearchParams) {
  const ctx = { query };
  const rawKind = str(ctx.query.get('kind') || 'internship', 20);
  const kind = ['internship', 'training', 'volunteer'].includes(rawKind) ? rawKind : 'internship';
  const q = str(ctx.query.get('q') || '', 120).trim().toLowerCase().replace(/[%_]/g, ' ');
  // Rows are the expensive half: a landing page asks for a handful. The counts
  // hammer one sample of every posting, so they are reused across views.
  const limit = Math.min(50, Math.max(1, Math.floor(Number(ctx.query.get('limit') || 12)) || 12));
  const offset = Math.max(0, Math.floor(Number(ctx.query.get('offset') || 0)) || 0);
  return publicCached(`openings:${kind}:${q}:${limit}:${offset}`, async () => {
    const { where, params } = publicOpeningWhere(kind, q);
    const total = Number((await readGet<{ c: number }>(`SELECT COUNT(*) AS c FROM jobs j ${where}`, ...params))?.c || 0);
    const rows = await readAll(
      `SELECT j.id, j.title, j.company, j.location, j.country, j.remote, j.currency,
              j.posted_at, j.first_seen_at, j.source
       FROM jobs j ${where}
       ORDER BY (j.posted_at IS NULL), j.posted_at DESC, j.id DESC
       LIMIT ? OFFSET ?`,
      ...params, limit, offset
    );
    return {
      kind,
      total,
      counts: await publicOpeningCounts(),
      items: rows,
      hasMore: offset + rows.length < total,
      generatedAt: nowIso(),
    };
  }, PUBLIC_LIST_TTL);
}

const DECK_DAYS = [1, 3, 7];

/** `size` different items in random order, or all of them when there are fewer. */
function draw<T>(items: T[], size: number): T[] {
  const picked = new Set<number>();
  while (picked.size < Math.min(size, items.length)) picked.add(Math.floor(Math.random() * items.length));
  return [...picked].map((i) => items[i]);
}

/** Every id listed within the window, read once from the date index and kept. */
function deckPool(days: number): Promise<number[]> {
  return publicCached(`deckpool:${days}`, async () => {
    const since = new Date(Date.now() - days * 864e5).toISOString();
    // One string back from the reader thread is far cheaper than 60,000 rows.
    const row = await readGet<{ ids: string | null }>(
      'SELECT group_concat(id) AS ids FROM jobs INDEXED BY jobs_new WHERE COALESCE(posted_at, first_seen_at) >= ?',
      since
    );
    return row?.ids ? row.ids.split(',').map(Number) : [];
  }, PUBLIC_LIST_TTL);
}

/**
 * One deal for the swipe deck: the freshest postings, plus a random sample, so
 * a regular visitor meets new cards instead of the same first twenty every day.
 * The ordering is a constant, which is what lets this take the date index.
 * Cards the reader has already swiped are dropped in the browser.
 */
router.get('/api/public/deck', (ctx) => {
  // The client names its card size; this mirrors it, only to bound the work. A
  // page is a sample, not a filter: it keeps asking for more until a wrist gives out.
  const limit = Math.min(120, Math.max(1, Math.floor(Number(ctx.query.get('limit') || 60)) || 60));
  const page = Math.min(999, Math.max(0, Math.floor(Number(ctx.query.get('page') || 0)) || 0));
  // Seven days at most, whatever is asked: a card is something to apply to now.
  const asked = Number(ctx.query.get('days'));
  const days = DECK_DAYS.includes(asked) ? asked : 7;
  return publicCached(`deck:${days}:${limit}:${page}`, async () => {
    const since = new Date(Date.now() - days * 864e5).toISOString();
    const pool = await deckPool(days);
    const fresh = await readAll<DealRow>(
        `SELECT id, company_norm, title, source FROM jobs INDEXED BY jobs_new
          WHERE liveness <> 'gone' AND country IS NOT NULL AND country <> ''
            AND length(COALESCE(description, '')) >= 200
            AND COALESCE(posted_at, first_seen_at) >= ?
          ORDER BY COALESCE(posted_at, first_seen_at) DESC, id DESC
          LIMIT ?`,
      since, limit * 2
    );
    // Draw from the ids listed in the window, then drop the ones that cannot
    // make a card. Twice as many are drawn as are needed, to cover those.
    const drawn = draw(pool, limit * 2);
    const eligible = drawn.length
      ? await readAll<DealRow>(
          `SELECT id, company_norm, title, source FROM jobs
            WHERE id IN (${drawn.map(() => '?').join(',')})
              AND liveness <> 'gone' AND country IS NOT NULL AND country <> ''
              AND length(COALESCE(description, '')) >= 200`,
          ...drawn
        )
      : [];
    // Half a random draw from the window and half the newest, a role once and
    // no source taking more than a quarter of the deal.
    const byId = new Map([...fresh, ...eligible].map((row) => [Number(row.id), row]));
    const random = draw(eligible, eligible.length);
    const mixed: DealRow[] = [];
    for (let i = 0; i < Math.max(random.length, fresh.length); i++) {
      if (random[i]) mixed.push(byId.get(Number(random[i].id))!);
      if (fresh[i]) mixed.push(fresh[i]);
    }
    const ids = pickDeal(mixed, limit * 2, Math.ceil(limit / 2));
    return {
      cards: await publicDeckCards(ids),
      // How many were listed in the window, so a deal is never taken for all of them.
      total: pool.length,
      open: snapshot().open,
      generatedAt: nowIso(),
    };
  });
});

router.get('/api/jobs', (ctx) => {
  const u = requireUser(ctx);
  const q = str(ctx.query.get('q'), 200).trim();
  const state = str(ctx.query.get('state'), 40);
  const source = str(ctx.query.get('source'), 60);
  const remote = ctx.query.get('remote');
  const rawMinScore = Number(ctx.query.get('minScore') || 0);
  const rawMaxAge = Number(ctx.query.get('maxAge') || 0);
  const minScore = Number.isFinite(rawMinScore) ? rawMinScore : 0;
  const maxAge = Number.isFinite(rawMaxAge) ? rawMaxAge : 0;
  const sort = str(ctx.query.get('sort') || 'score', 20);
  // "cv" is the default view: only postings with a score, i.e. ones the scorer
  // could actually compare against a profile. "all" is the raw index.
  const scope = str(ctx.query.get('scope') || 'cv', 10);
  const rawLimit = Number(ctx.query.get('limit') || 30);
  const rawOffset = Number(ctx.query.get('offset') || 0);
  const limit = Number.isFinite(rawLimit) ? Math.min(100, Math.max(1, Math.floor(rawLimit))) : 30;
  const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.floor(rawOffset)) : 0;

  const where: string[] = [];
  const params: any[] = [u.id];
  // Set as soon as a filter touches a posting rather than the person's row.
  let jobFiltered = false;
  // A full-text filter hands back a bounded id set, so paging by score can be
  // answered in one join; the index walk is only needed on an unfiltered corpus.
  let ftsActive = false;

  if (q) {
    const terms = q
      .replace(/[^\p{L}\p{N}\s+#.-]/gu, ' ')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 8)
      .map((t) => `"${t}"*`)
      .join(' AND ');
    if (terms) {
      jobFiltered = true;
      ftsActive = true;
      where.push('j.id IN (SELECT rowid FROM jobs_fts WHERE jobs_fts MATCH ?)');
      params.push(terms);
    }
  }
  // Record exactly where the state clause sits, so the per-state count query
  // can drop that one clause and its params. `all` has no clause at all; the
  // old code still treated index 0 as one and quietly dropped the scope.
  const stateStart = params.length;
  let stateIdx = -1;
  // The same filters expressed on user_jobs alone, for the count fast path.
  // Only valid while nothing here touches a posting.
  const ujOnly: string[] = [];
  const ujOnlyArgs: any[] = [];
  let ujState = '';
  const ujStateArgs: any[] = [];
  if (state === 'saved' || state === 'applied' || state === 'interview' || state === 'offer' || state === 'rejected' || state === 'dismissed') {
    stateIdx = where.length;
    where.push('uj.state = ?');
    params.push(state);
    ujState = 'state = ?';
    ujStateArgs.push(state);
  } else if (state === 'all') {
    // no state filter
  } else {
    stateIdx = where.length;
    // "Hide what I dismissed" as NOT EXISTS rather than a predicate on the
    // joined row. Same answer, but the join made SQLite abandon the date index
    // and walk all 148k postings to keep 24 (0.7s warm, ten seconds cold).
    where.push(
      `NOT EXISTS (SELECT 1 FROM user_jobs uh WHERE uh.user_id = ? AND uh.job_id = j.id AND uh.state IN (${HIDDEN_STATES
        .map(() => '?')
        .join(',')}))`
    );
    params.push(u.id, ...HIDDEN_STATES);
    ujState = `(state IS NULL OR state NOT IN (${HIDDEN_STATES.map(() => '?').join(',')}))`;
    ujStateArgs.push(...HIDDEN_STATES);
  }
  const stateCount = params.length - stateStart;
  if (source) {
    jobFiltered = true;
    where.push('EXISTS (SELECT 1 FROM job_sources js WHERE js.job_id = j.id AND js.provider = ?)');
    params.push(source);
  }
  // "Matched to my CV" means scored *and* not vetoed by a gate: a posting in
  // the wrong country or refusing sponsorship is not a match, however well the
  // words line up. It still exists — the Everything view shows it.
  if (scope === 'cv') {
    where.push('uj.score IS NOT NULL AND uj.vetoed = 0');
    ujOnly.push('score IS NOT NULL', 'vetoed = 0');
  }
  if (str(ctx.query.get('dismissed')) === 'hide') {
    where.push("COALESCE(uj.state, '') <> 'dismissed'");
    ujOnly.push("COALESCE(state, '') <> 'dismissed'");
  }
  if (remote === '1') {
    jobFiltered = true;
    where.push('j.remote = 1');
  } else if (remote === '0') {
    jobFiltered = true;
    where.push('j.remote = 0');
  }
  const seniority = str(ctx.query.get('seniority'), 30).toLowerCase();
  if ((SENIORITIES as readonly string[]).includes(seniority)) {
    jobFiltered = true;
    where.push('j.seniority = ?');
    params.push(seniority);
  }
  const city = str(ctx.query.get('city'), 80).trim();
  if (city) {
    jobFiltered = true;
    where.push('j.location LIKE ?');
    params.push(`%${city}%`);
  }
  if (minScore > 0) {
    where.push('COALESCE(uj.score, 0) >= ?');
    params.push(minScore);
    ujOnly.push('COALESCE(score, 0) >= ?');
    ujOnlyArgs.push(minScore);
  }
  const country = str(ctx.query.get('country'), 2).toUpperCase();
  // One country is the old URL shape; the Ledger filter rail sends a set.
  const countrySet = str(ctx.query.get('countries'), 160)
    .split(',')
    .map((c) => c.trim().toUpperCase())
    .filter((c) => /^[A-Z]{2}$/.test(c))
    .slice(0, 30);
  if (countrySet.length) {
    jobFiltered = true;
    where.push(`j.country IN (${countrySet.map(() => '?').join(',')})`);
    params.push(...countrySet);
  } else if (country) {
    jobFiltered = true;
    where.push('j.country = ?');
    params.push(country);
  }
  const rawMinSalary = Number(ctx.query.get('minSalary') || 0);
  const minSalary = Number.isFinite(rawMinSalary) ? rawMinSalary : 0;
  if (minSalary > 0) {
    jobFiltered = true;
    where.push('COALESCE(j.salary_max, j.salary_min, 0) >= ?');
    params.push(minSalary);
  }
  if (maxAge > 0) {
    jobFiltered = true;
    where.push('j.first_seen_at >= ?');
    params.push(new Date(Date.now() - maxAge * 864e5).toISOString());
  }

  const order =
    sort === 'new'
      ? 'COALESCE(j.posted_at, j.first_seen_at) DESC'
      : sort === 'company'
        ? 'j.company ASC, COALESCE(uj.score,0) DESC'
        : sort === 'salary'
          ? 'COALESCE(j.salary_max, j.salary_min, 0) DESC, COALESCE(uj.score,0) DESC'
          : 'COALESCE(uj.score, -1) DESC, COALESCE(j.posted_at, j.first_seen_at) DESC';

  const db = getDb();
  if (ctx.query.get('stale') === 'hide') {
    const fresh = freshClause();
    jobFiltered = true;
    where.push(fresh.sql);
    params.push(fresh.param);
  }
  // The join is only worth paying for when the query actually reads the
  // person's row. A LEFT JOIN beside an ORDER BY on jobs is enough to make
  // SQLite scan the whole corpus; without it, "newest first" is a 24-row walk
  // down jobs_new.
  const needsUj =
    sort !== 'new' ||
    scope === 'cv' ||
    minScore > 0 ||
    str(ctx.query.get('dismissed')) === 'hide' ||
    ['saved', 'applied', 'interview', 'offer', 'rejected', 'dismissed'].includes(state);
  const joinSql = needsUj
    ? 'LEFT JOIN user_jobs uj INDEXED BY uj_feed ON uj.job_id = j.id AND uj.user_id = ?'
    : '';
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const bindParams = needsUj ? params : params.slice(1);
  // Page first, decorate second. Sorting the full jobSelect (two correlated
  // source counts and the score join) made SQLite materialise a row for every
  // posting just to keep 40.
  const wantsScore = sort !== 'new' && sort !== 'company' && sort !== 'salary';
  let pageRows: Array<{ id: number }>;
  if (wantsScore && !ftsActive) {
    // A score lives in another table, so no index can answer "top 24 by score"
    // for the filtered set on its own: sorting 148k postings to keep 24 took
    // 2.5s warm. Walk the person's own score index instead and hydrate only the
    // ids that survive the filters.
    const scored = db.prepare(
      'SELECT job_id AS id FROM user_jobs WHERE user_id = ? AND score IS NOT NULL ORDER BY score DESC LIMIT ? OFFSET ?'
    );
    const picked: Array<{ id: number; score: number; seen: string }> = [];
    const need = offset + limit;
    // 120 candidates per hop, not 400: each one is a random read of a fat job
    // row, and a page of 40 almost never needs more than one hop.
    const chunk = 120;
    for (let start = 0; picked.length < need && start < 20_000; start += chunk) {
      const ids = scored.all(u.id, chunk, start) as Array<{ id: number }>;
      if (!ids.length) break;
      const marks = ids.map(() => '?').join(',');
      const rows = db
        .prepare(`SELECT j.id, uj.score AS score, COALESCE(j.posted_at, j.first_seen_at) AS seen
             FROM jobs j JOIN user_jobs uj ON uj.job_id = j.id AND uj.user_id = ?
            WHERE ${where.length ? `${where.join(' AND ')} AND ` : ''}j.id IN (${marks})
            ORDER BY uj.score DESC, seen DESC`)
        .all(u.id, ...params.slice(1), ...ids.map((i) => i.id)) as Array<{ id: number; score: number; seen: string }>;
      picked.push(...rows);
      if (ids.length < chunk) break;
    }
    picked.sort((a, b) => b.score - a.score || String(b.seen).localeCompare(String(a.seen)));
    // An unscored posting sorts as -1, so it lives after every scored one. The
    // score index cannot walk that tail, and leaving it out made a saved job
    // with no score vanish from its own list while the count said it was there.
    if (scope !== 'cv' && picked.length < need) {
      const tailOffset = Math.max(0, offset - picked.length);
      const tail = db
        .prepare(
          `SELECT j.id FROM jobs j ${joinSql} ${whereSql ? `${whereSql} AND ` : 'WHERE '}uj.score IS NULL
            ORDER BY ${order} LIMIT ? OFFSET ?`
        )
        .all(...bindParams, need - picked.length, tailOffset) as Array<{ id: number }>;
      for (const row of tail) picked.push({ id: row.id, score: -1, seen: '' });
    }
    pageRows = picked.slice(offset, offset + limit).map((row) => ({ id: row.id }));
  } else {
    pageRows = db
      .prepare(`SELECT j.id FROM jobs j
        ${joinSql}
        ${whereSql}
        ORDER BY ${order} LIMIT ? OFFSET ?`)
      .all(...bindParams, limit, offset) as Array<{ id: number }>;
  }
  const pageIds = pageRows.map((r) => r.id);
  const byId = new Map<number, any>();
  if (pageIds.length) {
    const placeholders = pageIds.map(() => '?').join(',');
    const selected = db
      .prepare(`${jobSelect(u.id)} WHERE j.id IN (${placeholders})`)
      .all(u.id, ...pageIds) as any[];
    for (const row of selected) byId.set(Number(row.id), row);
  }
  const rows = pageIds.map((id) => byId.get(id)).filter(Boolean).map((r) => ({ ...r, ghost: ghostOf(r) }));
  // "N results" needs a count over the filtered set, and that is a full walk of
  // the index — fine warm, seconds cold. The set only moves when a sweep writes,
  // so a short per-filter cache turns every page but the first into a lookup.
  const countKey = `${u.id}|${whereSql}|${JSON.stringify(params)}`;
  const total = feedTotal(countKey, () => {
    // A "matched to my CV" page with no posting filter is a question about this
    // person's own rows only, so one covering index walk answers it. The join
    // form read 29k random pages of the 60 MB card index — four seconds cold
    // and worse while a sweep is writing.
    const ujConds = [ujOnly, ujState ? [ujState] : []].flat();
    if (scope === 'cv' && !jobFiltered) {
      const row = db
        .prepare(
          `SELECT COUNT(*) AS n FROM user_jobs INDEXED BY uj_count WHERE user_id = ?${ujConds.length ? ` AND ${ujConds.join(' AND ')}` : ''}`
        )
        .get(u.id, ...ujOnlyArgs, ...ujStateArgs) as any;
      return Number(row?.n || 0);
    }
    // The whole corpus minus the few rows this person hid. Counting the join
    // form read the posting index and probed the person's rows 148k times —
    // eight seconds on a cold cache.
    if (scope !== 'cv' && !jobFiltered && !ujOnly.length && ujState.startsWith('(state IS NULL')) {
      const plain = db.prepare('SELECT COUNT(*) AS n FROM jobs').get() as any;
      const hidden = db
        .prepare(
          `SELECT COUNT(*) AS n FROM user_jobs WHERE user_id = ? AND state IN (${HIDDEN_STATES.map(() => '?').join(',')})`
        )
        .get(u.id, ...HIDDEN_STATES) as any;
      return Math.max(0, Number(plain?.n || 0) - Number(hidden?.n || 0));
    }
    if (scope !== 'cv' && !jobFiltered && !ujOnly.length && !ujState) {
      return Number((db.prepare('SELECT COUNT(*) AS n FROM jobs').get() as any)?.n || 0);
    }
    const row = db
      .prepare(
        `SELECT COUNT(*) AS n FROM jobs j ${joinSql} ${whereSql}`
      )
      .get(...bindParams) as any;
    return Number(row?.n || 0);
  });

  // Global counts: they describe the index, not the user, and only move when
  // a sweep writes. The shared short cache keeps every feed request from
  // re-scanning 139k rows for the rail.
  const sources = publicCached('feedSources', () =>
    db
      .prepare(
        `SELECT js.provider AS id, COUNT(*) AS n FROM job_sources js
        GROUP BY js.provider ORDER BY n DESC`
      )
      .all() as any[]
  );

  // The rail needs the whole market, not just the rows on the current page.
  // These counts are deliberately global: they describe the index the person
  // is filtering, so a country does not disappear the moment it is selected.
  // Global again means cacheable: the city group-by alone is ~0.8s on a full
  // index, and none of it changes between sweeps.
  const facets = snapshot().facets;

  // Per-state counts on the same filtered set minus the state filter, so the
  // segmented control shows where the postings actually are. Without it,
  // Inbox and All look identical when nothing is dismissed, and the filter
  // feels broken even when it is not.
  const base = stateIdx >= 0 ? where.filter((_, i) => i !== stateIdx) : where.slice();
  const counts: Record<string, number> = {};
  if (!jobFiltered) {
    // No posting filter, so the segmented control is a question about this
    // person's own rows plus however much of the corpus they have not scored.
    // Counting it the generic way walked all 148k postings for a GROUP BY.
    const ujConds = ujOnly.length ? ` AND ${ujOnly.join(' AND ')}` : '';
    const rows = db
      .prepare(`SELECT state, COUNT(*) AS n FROM user_jobs WHERE user_id = ?${ujConds} GROUP BY state`)
      .all(u.id, ...ujOnlyArgs) as any[];
    let owned = 0;
    for (const c of rows) {
      const key = c.state || 'new';
      counts[key] = (counts[key] || 0) + Number(c.n);
      owned += Number(c.n);
    }
    const universe =
      scope === 'cv'
        ? Number(
            (
              db
                .prepare(
                  `SELECT COUNT(*) AS n FROM user_jobs INDEXED BY uj_count WHERE user_id = ?${ujOnly.length ? ` AND ${ujOnly.join(' AND ')}` : ''}`
                )
                .get(u.id, ...ujOnlyArgs) as any
            )?.n || 0
          )
        : snapshot().jobs;
    counts.new = (counts.new || 0) + Math.max(0, universe - owned);
  } else {
    // params[0] belongs to the LEFT JOIN, not to a where clause; the counts
    // query binds that join itself, so it is dropped here too. The state params
    // sit at stateStart - 1 in this sliced list.
    const baseParams = params.slice(1);
    if (stateIdx >= 0 && stateCount > 0) baseParams.splice(stateStart - 1, stateCount);
    const countRows = db
      .prepare(
        `SELECT uj.state AS state, COUNT(*) AS n FROM jobs j
          LEFT JOIN user_jobs uj INDEXED BY uj_feed ON uj.job_id = j.id AND uj.user_id = ?
          ${base.length ? `WHERE ${base.join(' AND ')}` : ''} GROUP BY uj.state`
      )
      .all(u.id, ...baseParams) as any[];
    let uncounted = 0;
    for (const c of countRows) {
      if (c.state) counts[c.state] = Number(c.n);
      else uncounted = Number(c.n);
    }
    // Scored-but-untouched rows are stored as 'new' now, so add the null bucket
    // rather than replacing whatever the GROUP BY already counted.
    counts.new = (counts.new || 0) + uncounted;
  }

  return { jobs: rows, total, sources, counts, facets, hasMore: offset + rows.length < total };
});

// ─── Scout ───────────────────────────────────────────────────────────────────

/**
 * The scout answers one question: what is the best the index has found for
 * this CV lately. It reads the same scored rows the feed ranks after every
 * sweep, but sorts by match quality and can report only what arrived since a
 * timestamp, so the page can keep watching without repeating itself.
 */
router.get('/api/scout', (ctx) => {
  const u = requireUser(ctx);
  const db = getDb();
  const minScore = Math.max(0, Math.min(100, Number(ctx.query.get('min') || 55) || 55));
  const days = Math.max(1, Math.min(30, Number(ctx.query.get('days') || 7) || 7));
  const sinceRaw = str(ctx.query.get('since'), 40);
  const since = sinceRaw && !Number.isNaN(Date.parse(sinceRaw)) ? new Date(Date.parse(sinceRaw)).toISOString() : null;
  const limit = Math.max(5, Math.min(60, Number(ctx.query.get('limit') || 30) || 30));

  const where = [
    'uj.user_id = ?',
    'uj.score >= ?',
    'uj.vetoed = 0',
    `(uj.state IS NULL OR uj.state = 'new')`,
    "j.liveness <> 'gone'",
    'j.first_seen_at >= ?',
  ];
  const params: (string | number)[] = [u.id, minScore, new Date(Date.now() - days * 864e5).toISOString()];
  if (since) {
    where.push('j.first_seen_at > ?');
    params.push(since);
  }

  const rows = db
    .prepare(
      `SELECT j.id, j.title, j.company, j.location, j.country, j.remote, j.employment_type,
              j.seniority, j.salary_min, j.salary_max, j.currency, j.posted_at, j.first_seen_at,
              j.canonical_url, j.apply_url, j.source, j.department, j.liveness,
              uj.state, uj.score, uj.note
         FROM user_jobs uj JOIN jobs j ON j.id = uj.job_id
        WHERE ${where.join(' AND ')}
        ORDER BY uj.score DESC, j.first_seen_at DESC
        LIMIT ?`
    )
    .all(...params, limit) as any[];
  const jobs = rows.map((r) => ({ ...r, ghost: ghostOf(r) }));

  const best = jobs[0]?.score ?? null;
  const totals = db
    .prepare(
      `SELECT COUNT(*) AS n FROM user_jobs uj JOIN jobs j ON j.id = uj.job_id
        WHERE uj.user_id = ? AND uj.score >= ? AND uj.vetoed = 0
          AND (uj.state IS NULL OR uj.state = 'new') AND j.liveness <> 'gone'
          AND j.first_seen_at >= ?`
    )
    .get(u.id, minScore, new Date(Date.now() - days * 864e5).toISOString()) as any;
  const fresh = since
    ? (
        db
          .prepare(
            `SELECT COUNT(*) AS n FROM user_jobs uj JOIN jobs j ON j.id = uj.job_id
              WHERE uj.user_id = ? AND uj.score >= ? AND uj.vetoed = 0
                AND (uj.state IS NULL OR uj.state = 'new') AND j.liveness <> 'gone'
                AND j.first_seen_at > ? AND j.first_seen_at >= ?`
          )
          .get(u.id, minScore, since, new Date(Date.now() - 30 * 864e5).toISOString()) as any
      ).n
    : 0;

  return {
    jobs,
    best,
    watched: Number(totals?.n || 0),
    fresh,
    minScore,
    days,
    since,
    lastScan: setting('last_scan_at'),
    generatedAt: nowIso(),
  };
});

router.get('/api/jobs/:id', async (ctx) => {
  const u = requireUser(ctx);
  const db = getDb();
  const job = jobById(db, Number(ctx.params.id));
  if (!job) throw notFound('That posting is not in the index');
  await enrichIfThin(job);
  const uj = db.prepare('SELECT * FROM user_jobs WHERE user_id = ? AND job_id = ?').get(u.id, job.id) as any;
  const sources = db
    .prepare(
      `SELECT js.provider, js.url, p.label FROM job_sources js
        LEFT JOIN provider_health p ON p.provider = js.provider
        WHERE js.job_id = ? ORDER BY js.seen_at ASC`
    )
    .all(job.id) as any[];
  const profile = loadProfile(u.id);
  const memo = uj?.score_json ? JSON.parse(uj.score_json) : null;
  const verdict = memo && memo.dimensions ? memo : profileReady(profile) ? scoreJob(job, profile) : null;
  const kit = db.prepare('SELECT kind, content, created_at FROM kits WHERE user_id = ? AND job_id = ?').all(u.id, job.id);
  const ghost = ghostOf(job);
  return {
    job,
    ghost,
    ghostNote: ghostNote(ghost),
    state: uj?.state || 'new',
    note: uj?.note || '',
    verdict,
    sources,
    kit,
    similar: db
      .prepare(
        `SELECT id, title, company, location, remote FROM jobs
          WHERE company_norm = ? AND id != ? ORDER BY last_seen_at DESC LIMIT 5`
      )
      .all(job.company_norm, job.id),
  };
});

/**
 * A translated posting is opt-in twice: the reader switched job translation on,
 * and they opened one posting. The cache is shared because a posting's text is
 * shared; no note, CV or account detail is ever sent to the model.
 */
router.get('/api/jobs/:id/translation', async (ctx) => {
  const u = requireUser(ctx);
  const lang = ctx.query.get('lang');
  if (!isTranslatable(lang)) return { translated: false, reason: 'unsupported' };
  const profile = loadProfile(u.id);
  if (!profile.translate_jobs) {
    return { translated: false, reason: 'off' };
  }
  const db = getDb();
  const job = db.prepare('SELECT id, title, description FROM jobs WHERE id = ?').get(Number(ctx.params.id)) as any;
  if (!job) throw notFound('That posting is not in the index');
  return translateJob(job, lang, u.id);
});

router.get('/api/jobs/:id/salary', (ctx) => {
  requireUser(ctx);
  const db = getDb();
  const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(Number(ctx.params.id)) as any;
  if (!job) throw notFound();
  const word = roleWordOf(job.title);
  const company = db
    .prepare('SELECT salary_min, salary_max, currency FROM jobs WHERE company_norm = ? AND salary_min IS NOT NULL')
    .all(job.company_norm) as any[];
  // A posting with no country has no local market: comparing it to every
  // null-country posting on earth produced "13k–675k USD", which is true and
  // useless. Only a known country gets a market row.
  const role = job.country
    ? (db
        .prepare(
          `SELECT salary_min, salary_max, currency FROM jobs
             WHERE salary_min IS NOT NULL AND country = ? AND lower(title) LIKE ?
             AND salary_min >= ? AND salary_min <= ?`
        )
        .all(job.country, `%${word}%`, SALARY_FLOOR, SALARY_CEIL) as any[])
    : [];
  const mine =
    job.salary_min || job.salary_max
      ? {
          min: job.salary_min ?? job.salary_max,
          max: job.salary_max ?? job.salary_min,
          currency: (job.currency || '').toUpperCase(),
        }
      : null;
  return {
    word,
    mine,
    company: aggregateSalary(company),
    role: aggregateSalary(role),
    roleNote: job.country ? null : 'This posting has no country, so there is no local market to compare against.',
  };
});

router.post('/api/jobs/:id/state', (ctx) => {
  const u = requireUser(ctx);
  const state = str(ctx.body.state, 20);
  const allowed = ['new', 'saved', 'applied', 'interview', 'offer', 'rejected', 'dismissed'];
  if (!allowed.includes(state)) throw bad('Unknown state');
  const db = getDb();
  const job = db.prepare('SELECT id FROM jobs WHERE id = ?').get(Number(ctx.params.id)) as any;
  if (!job) throw notFound();
  const before = db.prepare('SELECT state FROM user_jobs WHERE user_id = ? AND job_id = ?').get(u.id, job.id) as any;
  db.prepare(
    `INSERT INTO user_jobs (user_id, job_id, state, note, updated_at) VALUES (?,?,?,?,?)
     ON CONFLICT(user_id, job_id) DO UPDATE SET state = excluded.state,
       note = COALESCE(excluded.note, user_jobs.note), updated_at = excluded.updated_at`
  ).run(u.id, job.id, state, ctx.body.note != null ? str(ctx.body.note, 2000) : null, nowIso());
  if (before?.state !== state) {
    db.prepare('INSERT INTO events (user_id, job_id, type, payload, created_at) VALUES (?,?,?,?,?)').run(
      u.id, job.id, 'state', JSON.stringify({ from: before?.state || null, to: state }), nowIso()
    );
    const activityType = state === 'applied' ? 'applied' : state === 'interview' ? 'interview' : state === 'offer' || state === 'rejected' ? 'outcome' : 'state';
    const activityPayload = state === 'offer' || state === 'rejected' ? { from: before?.state || null, outcome: state } : { from: before?.state || null, to: state };
    appendApplicationActivity(db as any, { userId: u.id, jobId: job.id, type: activityType, occurredAt: nowIso(), payload: activityPayload });
    forgetFeed(u.id);
  }
  return { ok: true, state };
});

router.post('/api/jobs/:id/score', async (ctx) => {
  const u = requireUser(ctx);
  const db = getDb();
  const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(Number(ctx.params.id)) as any;
  if (!job) throw notFound();
  const profile = loadProfile(u.id);
  if (!profileReady(profile)) throw bad('Add your targets first — a score with no profile is noise', 'no_profile');
  const rules = scoreJob(job, profile);
  if (!llmEnabled(u.id)) return { rules, deep: null, hint: 'Rules-only. Add a model key in Settings for a second opinion.' };
  const deep = await deepScore(job, profile, rules, u.id);
  db.prepare(
    `UPDATE user_jobs SET score_json = ?, updated_at = ? WHERE user_id = ? AND job_id = ?`
  ).run(JSON.stringify({ ...rules, deep }), nowIso(), u.id, job.id);
  return { rules, deep };
});

/**
 * The kit for one posting: what the posting asks for, what the CV proves, and a
 * letter built from the two. Local by default; the model is opt-in.
 */
router.get('/api/jobs/:id/kit', (ctx) => {
  const u = requireUser(ctx);
  const db = getDb();
  const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(Number(ctx.params.id)) as any;
  if (!job) throw notFound();
  const profile = loadProfile(u.id);
  const saved = db
    .prepare("SELECT content, created_at FROM kits WHERE user_id = ? AND job_id = ? AND kind = 'cover_letter'")
    .get(u.id, job.id) as any;
  return {
    letter: saved?.content || '',
    savedAt: saved?.created_at || null,
    analysis: analyse(profile, job),
    summary: tailoredSummary(profile, job),
    terms: postingSkills(job, 12),
    hasCv: !!profile.cv_text,
  };
});

router.post('/api/jobs/:id/kit', async (ctx) => {
  const u = requireUser(ctx);
  const db = getDb();
  const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(Number(ctx.params.id)) as any;
  if (!job) throw notFound();
  const profile = loadProfile(u.id);
  if (!profile.cv_text) throw bad('Upload your CV first — a letter written from nothing is a lie', 'no_cv');

  const mode = str(ctx.body.mode || 'local', 10);
  const tone = str(ctx.body.tone || 'direct', 20);
  const length = str(ctx.body.length || 'standard', 10) === 'short' ? 'short' : 'standard';
  const emphasis = Array.isArray(ctx.body.emphasis) ? ctx.body.emphasis.map((x: unknown) => str(x, 40)).slice(0, 6) : [];

  let content: string;
  if (mode === 'model') {
    if (!llmEnabled(u.id)) throw bad('No model key configured. Settings → AI, or generate locally.', 'no_llm');
    content = await draftLetter(job, profile, tone, u.id);
  } else {
    content = draftLocalLetter(profile, job, { tone, length, emphasis });
  }

  // An edited letter is saved separately from a generated one, so regenerating
  // never destroys work the user did by hand.
  db.prepare(
    `INSERT INTO kits (user_id, job_id, kind, content, created_at) VALUES (?,?,?,?,?)
     ON CONFLICT(user_id, job_id, kind) DO UPDATE SET content = excluded.content, created_at = excluded.created_at`
  ).run(u.id, job.id, 'cover_letter', content, nowIso());
  return { letter: content, mode };
});

router.put('/api/jobs/:id/kit', (ctx) => {
  const u = requireUser(ctx);
  const db = getDb();
  const content = str(ctx.body.letter, 20_000);
  db.prepare(
    `INSERT INTO kits (user_id, job_id, kind, content, created_at) VALUES (?,?,?,?,?)
     ON CONFLICT(user_id, job_id, kind) DO UPDATE SET content = excluded.content, created_at = excluded.created_at`
  ).run(u.id, Number(ctx.params.id), 'cover_letter', content, nowIso());
  return { ok: true, savedAt: nowIso() };
});

router.post('/api/jobs/:id/letter', async (ctx) => {
  const u = requireUser(ctx);
  const db = getDb();
  const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(Number(ctx.params.id)) as any;
  if (!job) throw notFound();
  const profile = loadProfile(u.id);
  if (!profile.cv_text) throw bad('Add your CV text in Profile first', 'no_cv');
  const tone = str(ctx.body.tone || 'direct', 40);
  const text = await draftLetter(job, profile, tone, u.id);
  db.prepare(
    `INSERT INTO kits (user_id, job_id, kind, content, created_at) VALUES (?,?,?,?,?)
     ON CONFLICT(user_id, job_id, kind) DO UPDATE SET content = excluded.content, created_at = excluded.created_at`
  ).run(u.id, job.id, 'cover_letter', text, nowIso());
  return { content: text };
});

router.get('/api/jobs/:id/application-documents', (ctx) => {
  const u = requireUser(ctx);
  const jobId = Number(ctx.params.id);
  if (!Number.isSafeInteger(jobId) || jobId <= 0) throw bad('Invalid job id');
  const db = getDb();
  if (!db.prepare('SELECT id FROM jobs WHERE id = ?').get(jobId)) throw notFound();
  return { documents: getPacketVersions(db as any, u.id, jobId) };
});

router.post('/api/jobs/:id/application-documents/:kind/draft', async (ctx) => {
  const u = requireUser(ctx);
  const jobId = Number(ctx.params.id);
  const kind = str(ctx.params.kind, 40);
  if (!Number.isSafeInteger(jobId) || jobId <= 0) throw bad('Invalid job id');
  if (!['tailored_cv', 'cover_letter', 'application_answers', 'application_email'].includes(kind)) throw bad('Unknown packet document kind');
  const db = getDb();
  const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(jobId) as any;
  if (!job) throw notFound();
  const profile = loadProfile(u.id);
  const canAi = llmEnabled(u.id) && profile.cv_text.trim().length > 0;
  let content: string;
  let warning: string | null = null;
  if (kind === 'tailored_cv') {
    if (!profile.cv_text.trim()) throw bad('Upload your CV first', 'no_cv');
    const snapshot = createTailoredCvSnapshot(profile, job);
    if (canAi) {
      await draftCvSummary(job, profile, u.id)
        .then((summary) => { if (summary.trim()) snapshot.summary = summary.trim(); })
        .catch((error: any) => { warning = String(error?.message || 'AI summary failed'); });
    }
    content = JSON.stringify({ ...snapshot, source: canAi && !warning ? 'ai_cv' : 'local_cv' });
  } else if (kind === 'cover_letter') {
    if (!profile.cv_text.trim()) throw bad('Upload your CV first', 'no_cv');
    let text = draftLocalLetter(profile, job);
    if (canAi) {
      await draftLetter(job, profile, 'direct', u.id)
        .then((written) => { if (written.trim()) text = written.trim(); })
        .catch((error: any) => { warning = String(error?.message || 'AI letter failed'); });
    }
    content = JSON.stringify({ text, createdAt: nowIso(), source: canAi && !warning ? 'ai_cv' : 'local_cv' });
  } else if (kind === 'application_email') {
    const local = draftApplicationEmail(profile, job, { name: displayName(u) });
    let email = local;
    if (canAi) {
      await draftApplicationEmailAi(job, profile, { name: displayName(u), userId: u.id })
        .then((written) => { email = { ...local, ...written }; })
        .catch((error: any) => { warning = String(error?.message || 'AI email failed'); });
    }
    content = JSON.stringify({ ...email, text: applicationEmailText(email), createdAt: nowIso(), source: canAi && !warning ? 'ai_cv' : 'local_cv' });
  } else {
    content = JSON.stringify({ answers: [], createdAt: nowIso() });
  }
  return { document: savePacketVersion(db as any, { userId: u.id, jobId, kind: kind as any, content, status: 'draft' }), warning };
});

/** One click: tailored CV snapshot, cover letter and application email,
 * written together so the same facts and gaps appear in all three. */
router.post('/api/jobs/:id/application-packet', async (ctx) => {
  const u = requireUser(ctx);
  const jobId = Number(ctx.params.id);
  if (!Number.isSafeInteger(jobId) || jobId <= 0) throw bad('Invalid job id');
  const db = getDb();
  const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(jobId) as any;
  if (!job) throw notFound();
  const profile = loadProfile(u.id);
  if (!profile.cv_text.trim()) throw bad('Add your CV in Profile first', 'no_cv');

  const localLetter = draftLocalLetter(profile, job);
  const localEmail = draftApplicationEmail(profile, job, { name: displayName(u) });
  const warnings: string[] = [];
  const canAi = llmEnabled(u.id);
  const fallbackEmail = {
    subject: localEmail.subject,
    greeting: localEmail.greeting,
    body: localEmail.body,
    words: localEmail.words,
  };

  /** One document can fall back while the others are written by the model.
   * Track that per item so the saved source label is honest. The work is a
   * factory on purpose: with no model connected the draft functions reject
   * immediately, and a promise created and never awaited would take the whole
   * process down as an unhandled rejection. */
  const attempt = async <T>(label: string, work: () => Promise<T>, value: T): Promise<{ value: T; ai: boolean }> => {
    if (!canAi) return { value, ai: false };
    try {
      return { value: await work(), ai: true };
    } catch (error: any) {
      warnings.push(`${label}: ${String(error?.message || 'model failed').slice(0, 240)}`);
      return { value, ai: false };
    }
  };

  const [cvAttempt, letterAttempt, emailAttempt] = await Promise.all([
    attempt('CV profile', () => draftCvSummary(job, profile, u.id), ''),
    attempt('Cover letter', () => draftLetter(job, profile, 'direct', u.id), localLetter),
    attempt('Email', () => draftApplicationEmailAi(job, profile, { name: displayName(u), userId: u.id }), fallbackEmail),
  ]);
  const summary = cvAttempt.value;
  const letterText = letterAttempt.value;
  const email = emailAttempt.value;

  const snapshot = createTailoredCvSnapshot(profile, job);
  if (cvAttempt.ai && summary.trim()) snapshot.summary = summary.trim();
  const at = nowIso();
  const cvDoc = savePacketVersion(db as any, {
    userId: u.id, jobId, kind: 'tailored_cv',
    content: JSON.stringify({ ...snapshot, source: cvAttempt.ai ? 'ai_cv' : 'local_cv', createdAt: at }),
    status: 'draft',
  });
  const letterDoc = savePacketVersion(db as any, {
    userId: u.id, jobId, kind: 'cover_letter',
    content: JSON.stringify({ text: letterText.trim(), createdAt: at, source: letterAttempt.ai ? 'ai_cv' : 'local_cv' }),
    status: 'draft',
  });
  const emailDoc = savePacketVersion(db as any, {
    userId: u.id, jobId, kind: 'application_email',
    content: JSON.stringify({
      ...email,
      attachments: localEmail.attachments,
      notes: localEmail.notes,
      text: applicationEmailText({ ...email, attachments: localEmail.attachments, notes: localEmail.notes }),
      createdAt: at,
      source: emailAttempt.ai ? 'ai_cv' : 'local_cv',
    }),
    status: 'draft',
  });
  const documents = [
    { ...cvDoc, kind: 'tailored_cv' as const },
    { ...letterDoc, kind: 'cover_letter' as const },
    { ...emailDoc, kind: 'application_email' as const },
  ];
  const allAi = canAi && cvAttempt.ai && letterAttempt.ai && emailAttempt.ai;

  return { documents, ai: allAi, warnings, provider: canAi ? llmConfig(u.id)?.label || null : null };
});

router.put('/api/jobs/:id/application-documents/:kind', (ctx) => {
  const u = requireUser(ctx);
  const jobId = Number(ctx.params.id);
  const kind = str(ctx.params.kind, 40);
  if (!Number.isSafeInteger(jobId) || jobId <= 0 || !['tailored_cv', 'cover_letter', 'application_answers', 'application_email'].includes(kind)) throw bad('Invalid document request');
  const db = getDb();
  if (!db.prepare('SELECT id FROM jobs WHERE id = ?').get(jobId)) throw notFound();
  const content = typeof ctx.body?.content === 'string' ? ctx.body.content : '';
  if (!content || content.length > 120_000) throw bad('Document content is empty or too large');
  return { document: savePacketVersion(db as any, { userId: u.id, jobId, kind: kind as any, content, status: 'draft' }) };
});

router.post('/api/jobs/:id/application-documents/:kind/:version/review', (ctx) => {
  const u = requireUser(ctx);
  const jobId = Number(ctx.params.id);
  const version = Number(ctx.params.version);
  const kind = str(ctx.params.kind, 40);
  const db = getDb();
  const row = db.prepare('SELECT id FROM application_documents WHERE user_id = ? AND job_id = ? AND kind = ? AND version = ?').get(u.id, jobId, kind, version) as any;
  if (!row) throw notFound('Document version not found');
  const document = updatePacketStatus(db as any, u.id, jobId, row.id, 'reviewed');
  return { document };
});

router.post('/api/jobs/:id/application-documents/:kind/:version/used', (ctx) => {
  const u = requireUser(ctx);
  const jobId = Number(ctx.params.id);
  const version = Number(ctx.params.version);
  const kind = str(ctx.params.kind, 40);
  const db = getDb();
  const row = db.prepare('SELECT id, status FROM application_documents WHERE user_id = ? AND job_id = ? AND kind = ? AND version = ?').get(u.id, jobId, kind, version) as any;
  if (!row) throw notFound('Document version not found');
  if (row.status !== 'reviewed' && row.status !== 'used') throw bad('Review the document before marking it used');
  return { document: updatePacketStatus(db as any, u.id, jobId, row.id, 'used') };
});

router.get('/api/jobs/:id/application-answers', (ctx) => {
  const u = requireUser(ctx);
  const jobId = Number(ctx.params.id);
  const db = getDb();
  if (!db.prepare('SELECT id FROM jobs WHERE id = ?').get(jobId)) throw notFound();
  const memory = db.prepare('SELECT key, answer, updated_at FROM answers WHERE user_id = ? ORDER BY key').all(u.id);
  const documents = getPacketVersions(db as any, u.id, jobId).filter((d) => d.kind === 'application_answers');
  return { memory, documents };
});

router.put('/api/jobs/:id/application-answers', (ctx) => {
  const u = requireUser(ctx);
  const jobId = Number(ctx.params.id);
  const db = getDb();
  if (!db.prepare('SELECT id FROM jobs WHERE id = ?').get(jobId)) throw notFound();
  const answers = Array.isArray(ctx.body?.answers) ? ctx.body.answers.slice(0, 40) : [];
  if (answers.some((a: any) => typeof a?.question !== 'string' || typeof a?.answer !== 'string' || a.question.length > 500 || a.answer.length > 4000)) throw bad('Invalid application answers');
  const content = JSON.stringify({ answers, createdAt: nowIso() });
  return { document: savePacketVersion(db as any, { userId: u.id, jobId, kind: 'application_answers', content, status: 'draft' }) };
});

router.get('/api/jobs/:id/application-activity', (ctx) => {
  const u = requireUser(ctx);
  const jobId = Number(ctx.params.id);
  const db = getDb();
  if (!db.prepare('SELECT id FROM jobs WHERE id = ?').get(jobId)) throw notFound();
  return { activity: getApplicationActivity(db as any, u.id, jobId) };
});

router.post('/api/jobs/:id/application-reminders/:activityId/done', (ctx) => {
  const u = requireUser(ctx);
  const jobId = Number(ctx.params.id);
  const activityId = Number(ctx.params.activityId);
  const db = getDb();
  const reminder = db.prepare(`SELECT id FROM application_activity WHERE id = ? AND user_id = ? AND job_id = ? AND type = 'reminder'`).get(activityId, u.id, jobId) as any;
  if (!reminder) throw notFound('Reminder not found');
  const existing = db.prepare(`SELECT id FROM application_activity WHERE user_id = ? AND job_id = ? AND type = 'reminder_done' AND json_extract(payload, '$.reminderId') = ?`).get(u.id, jobId, activityId);
  if (!existing) appendApplicationActivity(db as any, { userId: u.id, jobId, type: 'reminder_done' as any, occurredAt: nowIso(), payload: { reminderId: activityId } });
  return { ok: true };
});

router.post('/api/jobs/:id/application-activity', (ctx) => {
  const u = requireUser(ctx);
  const db = getDb();
  const jobId = Number(ctx.params.id);
  const type = str(ctx.body?.type, 20);
  const occurredAt = str(ctx.body?.occurredAt, 40) || nowIso();
  if (!Number.isSafeInteger(jobId) || jobId <= 0) throw bad('Invalid job id');
  if (!db.prepare('SELECT id FROM jobs WHERE id = ?').get(jobId)) throw notFound();
  try { isoDate(occurredAt); } catch { throw bad('Use a valid ISO timestamp'); }
  const payload = ctx.body?.payload && typeof ctx.body.payload === 'object' ? ctx.body.payload : {};
  const allowedTypes = ['applied', 'reply', 'note', 'interview', 'reminder', 'outcome'];
  if (!allowedTypes.includes(type)) throw bad('Unknown activity type');
  if (type === 'note' && (typeof payload.note !== 'string' || !payload.note.trim() || payload.note.length > 1000)) throw bad('A note is required (up to 1,000 characters)');
  if (type === 'outcome' && !['offer', 'rejected', 'withdrawn'].includes(payload.outcome)) throw bad('Unknown application outcome');
  if (type === 'reminder' && (typeof payload.label !== 'string' || payload.label.length > 200)) throw bad('Invalid reminder');
  if (type === 'applied') {
    const versions = Array.isArray(payload.documentVersionIds) ? payload.documentVersionIds.slice(0, 10) : [];
    for (const id of versions) {
      if (!Number.isSafeInteger(Number(id)) || Number(id) <= 0) throw bad('Invalid attached document version');
      const doc = db.prepare('SELECT status FROM application_documents WHERE id = ? AND user_id = ? AND job_id = ?').get(Number(id), u.id, jobId) as any;
      if (!doc || !['reviewed', 'used'].includes(doc.status)) throw bad('Only reviewed documents for this job can be attached');
    }
    payload.documentVersionIds = versions;
  }
  const activity = appendApplicationActivity(db as any, { userId: u.id, jobId, type: type as any, occurredAt, payload });
  if (type === 'applied') {
    const versions = Array.isArray(payload.documentVersionIds) ? payload.documentVersionIds.slice(0, 10) : [];
    for (const id of versions) db.prepare(`UPDATE application_documents SET status = 'used' WHERE id = ? AND user_id = ? AND job_id = ? AND status = 'reviewed'`).run(Number(id), u.id, jobId);
  }
  if (type === 'applied' || type === 'outcome' || type === 'interview') {
    const state = type === 'applied' ? 'applied' : type === 'interview' ? 'interview' : payload.outcome === 'withdrawn' ? 'dismissed' : payload.outcome;
    db.prepare(`INSERT INTO user_jobs (user_id, job_id, state, updated_at) VALUES (?,?,?,?) ON CONFLICT(user_id, job_id) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at`).run(u.id, jobId, state, nowIso());
    db.prepare('INSERT INTO events (user_id, job_id, type, payload, created_at) VALUES (?,?,?,?,?)').run(u.id, jobId, 'state', JSON.stringify({ to: state, applicationActivityId: activity.id }), nowIso());
    forgetFeed(u.id);
  }
  return { activity };
});

// ─── Documents: CV, letter, email ───────────────────────────────────────────

/** The name a CV should carry: the account name, or the email local part. */
function displayName(u: { name?: string | null; email: string }): string {
  const name = String(u.name || '').trim();
  if (name) return name;
  return (u.email.split('@')[0] || 'Your name').replace(/[._-]+/g, ' ').trim() || 'Your name';
}

function sendPdf(ctx: any, pdf: Buffer, filename: string, download: boolean, cache = 'no-store') {
  ctx.res.writeHead(200, {
    'content-type': 'application/pdf',
    'content-length': String(pdf.length),
    'content-disposition': `${download ? 'attachment' : 'inline'}; filename="${filename}"`,
    'cache-control': cache,
  });
  ctx.res.end(pdf);
}

/** A saved packet version, if the caller asked for one and it belongs to them. */
function savedDocument(userId: number, jobId: number, kind: string, version: number | null) {
  if (!version || !Number.isSafeInteger(version) || version <= 0) return null;
  const row = getDb()
    .prepare('SELECT content, version, created_at FROM application_documents WHERE user_id = ? AND job_id = ? AND kind = ? AND version = ?')
    .get(userId, jobId, kind, version) as any;
  return row || null;
}

function savedLetterText(userId: number, jobId: number, version: number | null): string | null {
  const row = savedDocument(userId, jobId, 'cover_letter', version);
  if (!row) return null;
  try {
    const parsed = JSON.parse(row.content);
    if (parsed && typeof parsed.text === 'string') return parsed.text;
  } catch {}
  return typeof row.content === 'string' && row.content.trim() ? row.content : null;
}

router.get('/api/documents/themes', () => ({ themes: themeList(), default: DEFAULT_THEME }));

/**
 * The CV as a PDF. `version` renders the CV text a saved draft was built from, so
 * downloading an old version gives back the document that was actually sent.
 */
router.get('/api/jobs/:id/documents/:kind/pdf', (ctx) => {
  const u = requireUser(ctx);
  const jobId = Number(ctx.params.id);
  const kind = str(ctx.params.kind, 40);
  if (!Number.isSafeInteger(jobId) || jobId <= 0) throw bad('Invalid job id');
  if (!['tailored_cv', 'cover_letter'].includes(kind)) throw bad('Unknown document kind');
  const db = getDb();
  const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(jobId) as any;
  if (!job) throw notFound();
  const profile = loadProfile(u.id);
  if (!profile.cv_text.trim()) throw bad('Add your CV in Profile first — there is nothing to render yet', 'no_cv');

  const theme = str(ctx.query.get('theme') || '', 24) || undefined;
  const version = Number(ctx.query.get('version') || 0) || null;
  const download = ctx.query.get('download') === '1';

  if (kind === 'cover_letter') {
    const saved = savedLetterText(u.id, jobId, version);
    const kit = db.prepare("SELECT content FROM kits WHERE user_id = ? AND job_id = ? AND kind = 'cover_letter'").get(u.id, jobId) as any;
    const body = saved || (version ? '' : kit?.content) || '';
    const payload = letterPayload({ profile, name: displayName(u), job, theme, body });
    return sendPdf(ctx, payload.pdf, payload.filename, download);
  }

  const snapshot = savedDocument(u.id, jobId, 'tailored_cv', version);
  const payload = resumePayload({
    profile,
    name: displayName(u),
    job,
    theme,
    cvText: snapshot ? cvTextFromSnapshot(snapshot.content) || undefined : undefined,
  });
  return sendPdf(ctx, payload.pdf, payload.filename, download);
});

/** The same CV as HTML, for the preview pane before anything is downloaded. */
router.get('/api/jobs/:id/documents/:kind/preview', (ctx) => {
  const u = requireUser(ctx);
  const jobId = Number(ctx.params.id);
  const kind = str(ctx.params.kind, 40);
  if (!Number.isSafeInteger(jobId) || jobId <= 0) throw bad('Invalid job id');
  if (kind !== 'tailored_cv') throw bad('Only the CV has an HTML preview; letters and emails are PDF only');
  const db = getDb();
  const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(jobId) as any;
  if (!job) throw notFound();
  const profile = loadProfile(u.id);
  if (!profile.cv_text.trim()) throw bad('Add your CV in Profile first', 'no_cv');
  const theme = str(ctx.query.get('theme') || '', 24) || undefined;
  const version = Number(ctx.query.get('version') || 0) || null;
  const snapshot = savedDocument(u.id, jobId, 'tailored_cv', version);
  const { html } = resumePreview({
    profile,
    name: displayName(u),
    job,
    theme,
    cvText: snapshot ? cvTextFromSnapshot(snapshot.content) || undefined : undefined,
  });
  // The preview is meant to be framed by the app, so it allows same-origin framing.
  ctx.res.setHeader('x-frame-options', 'SAMEORIGIN');
  ctx.res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  ctx.res.end(html);
});

/** Parse the generated PDF back and report what an ATS would see. */
router.get('/api/jobs/:id/documents/:kind/ats', (ctx) => {
  const u = requireUser(ctx);
  const jobId = Number(ctx.params.id);
  const kind = str(ctx.params.kind, 40);
  if (!Number.isSafeInteger(jobId) || jobId <= 0) throw bad('Invalid job id');
  if (kind !== 'tailored_cv') throw bad('The ATS check applies to the CV');
  const db = getDb();
  const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(jobId) as any;
  if (!job) throw notFound();
  const profile = loadProfile(u.id);
  if (!profile.cv_text.trim()) throw bad('Add your CV in Profile first', 'no_cv');
  const theme = str(ctx.query.get('theme') || '', 24) || undefined;
  const version = Number(ctx.query.get('version') || 0) || null;
  const snapshot = savedDocument(u.id, jobId, 'tailored_cv', version);
  const payload = resumePayload({
    profile,
    name: displayName(u),
    job,
    theme,
    cvText: snapshot ? cvTextFromSnapshot(snapshot.content) || undefined : undefined,
  });
  return { report: payload.ats, theme: payload.theme.id, filename: payload.filename };
});

/** The CV without a posting: the file you keep on disk and send to recruiters. */
router.get('/api/profile/resume/pdf', (ctx) => {
  const u = requireUser(ctx);
  const profile = loadProfile(u.id);
  if (!profile.cv_text.trim()) throw bad('Add your CV in Profile first', 'no_cv');
  const theme = str(ctx.query.get('theme') || '', 24) || undefined;
  const download = ctx.query.get('download') === '1';
  const payload = resumePayload({ profile, name: displayName(u), theme });
  return sendPdf(ctx, payload.pdf, payload.filename, download);
});

router.get('/api/profile/resume/ats', (ctx) => {
  const u = requireUser(ctx);
  const profile = loadProfile(u.id);
  if (!profile.cv_text.trim()) throw bad('Add your CV in Profile first', 'no_cv');
  const theme = str(ctx.query.get('theme') || '', 24) || undefined;
  const payload = resumePayload({ profile, name: displayName(u), theme });
  return { report: payload.ats, theme: payload.theme.id, filename: payload.filename };
});

router.get('/api/answers', (ctx) => {
  const u = requireUser(ctx);
  return { answers: getDb().prepare('SELECT key, answer, updated_at FROM answers WHERE user_id = ? ORDER BY key').all(u.id) };
});

router.put('/api/answers/:key', (ctx) => {
  const u = requireUser(ctx);
  const key = str(ctx.params.key, 80).trim();
  const answer = str(ctx.body?.answer, 4000);
  if (!key || !answer.trim()) throw bad('A question and answer are required');
  getDb()
    .prepare(
      `INSERT INTO answers (user_id, key, answer, updated_at) VALUES (?,?,?,?)
       ON CONFLICT(user_id, key) DO UPDATE SET answer = excluded.answer, updated_at = excluded.updated_at`
    )
    .run(u.id, key, answer, nowIso());
  return { ok: true };
});

// ─── Pipeline & stats ───────────────────────────────────────────────────────

// Every page footer says "146,260 postings". The count comes from the index
// snapshot, not from a COUNT over 146k rows on a disk that reads a megabyte a
// second: a 15-second cache was still a ten-second stall every quarter minute.
function totalJobs(): number {
  return snapshot().jobs;
}

function statsFor(userId: number) {
  const db = getDb();
  const states = db
    .prepare('SELECT state, COUNT(*) AS n FROM user_jobs WHERE user_id = ? GROUP BY state')
    .all(userId) as any[];
  const map: Record<string, number> = {};
  for (const s of states) map[s.state] = Number(s.n);
  const snap = snapshot();
  const total = snap.jobs;
  // Counting "posted in the last three days" is a scan of posted_at across the
  // whole table; the snapshot already has it.
  const fresh = snap.fresh24h;
  const fresh3d = snap.fresh3d;
  const withScore = (
    db.prepare('SELECT COUNT(*) AS n FROM user_jobs WHERE user_id = ? AND score >= 55').get(userId) as any
  ).n as number;
  return {
    total,
    fresh24h: fresh,
    fresh3d,
    states: map,
    saved: map.saved || 0,
    applied: map.applied || 0,
    interview: map.interview || 0,
    offer: map.offer || 0,
    strongMatches: withScore,
    lastScan: setting('last_scan_at'),
  };
}

router.get('/api/stats', (ctx) => {
  const u = requireUser(ctx);
  const db = getDb();
  // Two steps, on purpose. Sorting the join asked SQLite to read all ~17k
  // scored postings of the user (wide rows, descriptions included) to keep
  // six, so the first Today load after a restart took seconds. The top scores
  // come from the covering index first; only that shortlist is joined.
  const top = trace('stats.top', () => db
    .prepare(
      `WITH best AS (
         SELECT job_id, score, state FROM user_jobs
          WHERE user_id = ? AND score IS NOT NULL
            AND (state IS NULL OR state NOT IN ('dismissed','rejected'))
          ORDER BY score DESC, updated_at DESC LIMIT 200
       )
       SELECT j.id, j.title, j.company, j.location, j.country, j.remote, j.posted_at, best.score, best.state
         FROM best JOIN jobs j ON j.id = best.job_id
        ORDER BY best.score DESC, COALESCE(j.posted_at, j.first_seen_at) DESC LIMIT 6`
    )
    .all(u.id));
  const runs = trace('stats.runs', () => db.prepare('SELECT * FROM runs ORDER BY id DESC LIMIT 5').all());
  // Pick the four ids on the primary key first. Written as one statement the
  // LEFT JOIN made SQLite scan the whole covering index in id order — 148k rows
  // to keep four — which was a five-second block every time Today loaded cold.
  const recentIds = trace('stats.recentIds', () =>
    (db.prepare('SELECT id FROM jobs ORDER BY id DESC LIMIT 4').all() as Array<{ id: number }>).map((row) => row.id)
  );
  const recent = recentIds.length
    ? trace('stats.recent', () =>
        db
          .prepare(`${jobSelect(u.id)} WHERE j.id IN (${recentIds.map(() => '?').join(',')}) ORDER BY j.id DESC`)
          .all(u.id, ...recentIds)
      )
    : [];
  return { stats: trace('stats.statsFor', () => statsFor(u.id)), top, recent, runs, scan: scanProgress(), llm: llmEnabled() };
});

/**
 * Auto-pilot, one step short of the send button — deliberately. For the top
 * scored, non-vetoed postings with no letter yet, draft the letter locally
 * from the CV and save it. Everything is then waiting in the Outbox for one
 * human look. No model needed, no auto-submission, no account bans.
 */
router.post('/api/autopilot', async (ctx) => {
  const u = requireUser(ctx);
  const profile = loadProfile(u.id);
  if (!profile.cv_text) throw bad('Upload your CV first — Auto-pilot writes from it, not from nothing', 'no_cv');
  const limit = Math.min(40, Math.max(1, Number(ctx.body?.limit) || 20));
  const db = getDb();
  const targets = db
    .prepare(
      `WITH candidates AS (
         SELECT uj.job_id, uj.score FROM user_jobs uj
          WHERE uj.user_id = ? AND uj.score >= 35 AND uj.vetoed = 0
            AND (uj.state IS NULL OR uj.state = 'new' OR uj.state = 'saved')
            AND NOT EXISTS (SELECT 1 FROM kits k WHERE k.user_id = ? AND k.job_id = uj.job_id AND k.kind = 'cover_letter')
          ORDER BY uj.score DESC LIMIT 300
       )
       SELECT j.* FROM candidates c JOIN jobs j ON j.id = c.job_id
        ORDER BY c.score DESC, COALESCE(j.posted_at, j.first_seen_at) DESC LIMIT ?`
    )
    .all(u.id, u.id, limit) as any[];
  let prepared = 0;
  for (const job of targets) {
    const content = draftLocalLetter(profile, job, { tone: 'direct', length: 'standard' });
    db.prepare(
      `INSERT INTO kits (user_id, job_id, kind, content, created_at) VALUES (?,?,?,?,?)
       ON CONFLICT(user_id, job_id, kind) DO UPDATE SET content = excluded.content, created_at = excluded.created_at`
    ).run(u.id, job.id, 'cover_letter', content, nowIso());
    prepared++;
  }
  return { prepared, scanned: targets.length };
});

router.get('/api/pipeline', (ctx) => {
  const u = requireUser(ctx);
  const rows = getDb()
    .prepare(
      `${jobSelect(u.id)} WHERE uj.state IN ('saved','applied','interview','offer','rejected')
        ORDER BY COALESCE(uj.score, -1) DESC, uj.updated_at DESC`
    )
    .all(u.id) as any[];
  const by: Record<string, any[]> = { saved: [], applied: [], interview: [], offer: [], rejected: [] };
  for (const r of rows) (by[r.state] ||= []).push(r);
  // The outbox: letters drafted and waiting for one human look. Sending stays
  // yours — automated submits are what get accounts banned.
  const outbox = getDb()
    .prepare(
      `SELECT j.id, j.title, j.company, j.location, j.canonical_url, j.apply_url, uj.state, uj.score,
              k.content AS letter, k.created_at AS drafted_at
         FROM kits k JOIN jobs j ON j.id = k.job_id
         LEFT JOIN user_jobs uj ON uj.job_id = j.id AND uj.user_id = ?
        WHERE k.user_id = ? AND k.kind = 'cover_letter' AND k.content != ''
          AND COALESCE(uj.state, 'new') NOT IN ('applied','interview','offer','rejected')
        ORDER BY k.created_at DESC LIMIT 50`
    )
    .all(u.id, u.id) as any[];
  return { columns: by, total: rows.length, outbox };
});

router.get('/api/insights', (ctx) => {
  const u = requireUser(ctx);
  const db = getDb();
  const cached = insightsCache.get(u.id);
  if (cached && Date.now() - cached.at < 20_000) return cached.value;
  // The per-user activity lives in tiny CTEs, so the 139k-row jobs table is
  // only probed by PK from the user's own rows — never one correlated EXISTS
  // per job, which made this endpoint take seconds on a full index.
  // Corpus-wide per-source totals already live in the snapshot, computed once
  // when the sweep ends. What is left is this person's own rows: a few thousand
  // id -> source lookups through a narrow index, instead of materialising all
  // 155k (id, source) pairs on every visit.
  const mineRows = db
    .prepare(
      `SELECT j.source AS source,
              SUM(CASE WHEN m.state = 'saved' THEN 1 ELSE 0 END) AS saved,
              SUM(CASE WHEN m.state IN ('applied','interview','offer','rejected') OR a.job_id IS NOT NULL THEN 1 ELSE 0 END) AS applied,
              SUM(CASE WHEN m.state IN ('interview','offer') OR r.job_id IS NOT NULL THEN 1 ELSE 0 END) AS replied,
              ROUND(AVG(CASE WHEN m.score IS NOT NULL THEN m.score END), 1) AS avg_score
         FROM user_jobs m
         JOIN jobs j INDEXED BY jobs_id_source ON j.id = m.job_id
         LEFT JOIN (SELECT DISTINCT job_id FROM application_activity WHERE user_id = ? AND type = 'applied') a ON a.job_id = m.job_id
         LEFT JOIN (SELECT DISTINCT job_id FROM application_activity WHERE user_id = ? AND (type IN ('reply','interview') OR (type = 'outcome' AND json_extract(payload, '$.outcome') = 'offer'))) r ON r.job_id = m.job_id
        WHERE m.user_id = ? AND (m.score IS NOT NULL OR m.state IS NOT NULL)
        GROUP BY j.source`
    )
    .all(u.id, u.id, u.id) as any[];
  const mineBy = new Map<string, any>(mineRows.map((row: any) => [String(row.source), row]));
  const bySource = snapshot()
    .sources.map((s) => {
      const mine = mineBy.get(s.id);
      return {
        source: s.id,
        seen: s.n,
        saved: Number(mine?.saved || 0),
        applied: Number(mine?.applied || 0),
        replied: Number(mine?.replied || 0),
        avg_score: mine?.avg_score ?? null,
      };
    })
    .sort((a, b) => b.applied - a.applied || b.seen - a.seen)
    .slice(0, 20);
  // Filter on the person's own rows first, then read the few postings that
  // survive. Joining jobs before the filter pulled every one of this person's
  // 57k rows — a 10 KB description each — and took twelve seconds cold.
  const appliedIds = `SELECT uj.job_id AS job_id, uj.score AS score, uj.state AS state
        FROM user_jobs uj
       WHERE uj.user_id = ? AND (uj.state IN ('applied','interview','offer','rejected')
             OR EXISTS (SELECT 1 FROM application_activity aa WHERE aa.user_id = uj.user_id AND aa.job_id = uj.job_id AND aa.type = 'applied'))`;
  const byCompany = db
    .prepare(
      `SELECT j.company, COUNT(*) AS applied
         FROM (${appliedIds}) mine JOIN jobs j ON j.id = mine.job_id
        GROUP BY j.company ORDER BY applied DESC LIMIT 10`
    )
    .all(u.id);
  const funnel = db
    .prepare(
      `SELECT state, COUNT(*) AS n FROM user_jobs WHERE user_id = ? GROUP BY state`
    )
    .all(u.id);
  // Close the loop by the words that name the role: titles, not boards, get you
  // replies.
  const appliedRows = db
    .prepare(
      `SELECT j.title, j.source, mine.score, mine.state,
              EXISTS (SELECT 1 FROM application_activity aa WHERE aa.user_id = ? AND aa.job_id = mine.job_id AND aa.type = 'applied') AS has_application,
              EXISTS (SELECT 1 FROM application_activity ar WHERE ar.user_id = ? AND ar.job_id = mine.job_id AND (ar.type IN ('reply','interview') OR (ar.type = 'outcome' AND json_extract(ar.payload, '$.outcome') = 'offer'))) AS has_reply
         FROM (${appliedIds}) mine JOIN jobs j ON j.id = mine.job_id`
    )
    .all(u.id, u.id, u.id) as any[];
  const titleBuckets = new Map<string, { sent: number; replied: number }>();
  const bandBuckets = new Map<string, { sent: number; replied: number }>();
  for (const r of appliedRows) {
    const word = roleWordOf(r.title);
    const t = titleBuckets.get(word) || { sent: 0, replied: 0 };
    t.sent++;
    if (r.has_reply || r.state === 'interview' || r.state === 'offer') t.replied++;
    titleBuckets.set(word, t);
    const band = Number(r.score) >= 75 ? '75+' : Number(r.score) >= 55 ? '55-74' : Number(r.score) >= 35 ? '35-54' : 'under 35';
    const b = bandBuckets.get(band) || { sent: 0, replied: 0 };
    b.sent++;
    if (r.has_reply || r.state === 'interview' || r.state === 'offer') b.replied++;
    bandBuckets.set(band, b);
  }
  const byTitle = [...titleBuckets.entries()]
    .map(([word, v]) => ({ word, ...v }))
    .sort((a, b) => b.sent - a.sent || b.replied - a.replied)
    .slice(0, 8);
  const order = ['75+', '55-74', '35-54', 'under 35'];
  const byScore = order
    .filter((b) => bandBuckets.has(b))
    .map((b) => ({ band: b, ...bandBuckets.get(b)! }));
  const health = db
    .prepare(
      `SELECT provider, label, group_name, last_ok_at, last_error, consecutive_failures, total_found, total_inserted,
              ROUND(avg_ms) AS avg_ms
         FROM provider_health
        ORDER BY (consecutive_failures > 0) DESC, total_inserted DESC, provider`
    )
    .all();
  const applications = applicationStats(db as any, u.id);
  const dueReminders = db.prepare(`SELECT a.id, a.job_id, a.occurred_at, a.payload, j.title, j.company FROM application_activity a JOIN jobs j ON j.id = a.job_id WHERE a.user_id = ? AND a.type = 'reminder' AND NOT EXISTS (SELECT 1 FROM application_activity d WHERE d.user_id = a.user_id AND d.job_id = a.job_id AND d.type = 'reminder_done' AND json_extract(d.payload, '$.reminderId') = a.id) ORDER BY a.occurred_at LIMIT 30`).all(u.id);
  const payload = { bySource, byCompany, funnel, health, byTitle, byScore, stats: statsFor(u.id), applications, dueReminders };
  if (insightsCache.size > 20) insightsCache.clear();
  insightsCache.set(u.id, { at: Date.now(), value: payload });
  return payload;
});

// ─── Sources ────────────────────────────────────────────────────────────────

router.get('/api/sources', (ctx) => {
  const viewer = requireUser(ctx);
  const db = getDb();
  // The catalog, the board page and the health table are identical for every
  // user and only move when a sweep writes. A short shared copy keeps a visit
  // from re-counting 60 boards (nine seconds on a busy disk).
  const sQ = str(ctx.query.get('q'), 80).trim();
  const sLimit = Math.min(200, Math.max(20, Math.floor(Number(ctx.query.get('limit') || 60)) || 60));
  const sOffset = Math.max(0, Math.floor(Number(ctx.query.get('offset') || 0)) || 0);
  const shared: any = publicCached(`sources|${sQ}|${sLimit}|${sOffset}`, () => {
  const health = db
    .prepare(
      `SELECT provider, label, group_name, last_run_at, last_ok_at, last_error, consecutive_failures,
              total_found, total_inserted, last_found, last_new, ROUND(avg_ms) AS avg_ms
         FROM provider_health
        ORDER BY (consecutive_failures > 0) DESC, (last_found > 0) DESC, provider`
    )
    .all() as any[];
  // The board list is 15k rows: return one page plus a search, never the whole
  // table. Each page row's posting count comes from the (source, company_norm)
  // covering index; the old query read every wide job row of the ATS per board
  // and blocked the event loop for minutes.
  const q = str(ctx.query.get('q'), 80).trim();
  const rawLimit = Number(ctx.query.get('limit') || 60);
  const limit = Number.isFinite(rawLimit) ? Math.min(200, Math.max(20, Math.floor(rawLimit))) : 60;
  const rawOffset = Number(ctx.query.get('offset') || 0);
  const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.floor(rawOffset)) : 0;
  const where = q ? 'WHERE c.name LIKE ? OR c.token LIKE ? OR c.ats LIKE ?' : '';
  const params = q ? [`%${q}%`, `%${q}%`, `%${q}%`] : [];
  const companyTotal = (db.prepare(`SELECT COUNT(*) AS n FROM companies c ${where}`).get(...params) as any).n as number;
  const companies = db
    .prepare(`SELECT c.* FROM companies c ${where} ORDER BY c.name LIMIT ? OFFSET ?`)
    .all(...params, limit, offset) as any[];
  const approxStmt = db.prepare('SELECT COUNT(*) AS n FROM jobs WHERE source = ? AND company_norm = ?');
  for (const c of companies) c.approx = Number((approxStmt.get(c.ats, normCompany(c.name)) as any)?.n || 0);
  const catalog = ALL_PROVIDERS.map((p) => ({
    id: p.id,
    label: p.label,
    group: p.group,
    needsToken: p.needsToken,
    note: p.note,
    disabled: !!p.disabled,
    env: p.env || [],
    // What the sweep would say right now, so the UI can explain a skip instead
    // of leaving a row that has never run.
    blockedOn: (p.env || []).filter((v) => !process.env[v]),
  }));
  return {
    health,
    companies,
    companyTotal,
    page: { q, limit, offset },
    catalog,
    scan: scanProgress(),
    runs: db.prepare('SELECT * FROM runs ORDER BY id DESC LIMIT 15').all(),
  };
  });
  // Outside the shared copy: who may edit a board differs from one viewer to the next.
  return { ...shared, companies: shared.companies.map((c: any) => ({ ...c, can_edit: mayEditBoard(viewer, c) })) };
});

router.post('/api/sources/companies', async (ctx) => {
  const u = requireUser(ctx);
  const db = getDb();
  const bulk = str(ctx.body.urls, 20000).trim();

  // One path for both shapes: a single careers URL, or a pasted list of them.
  const lines = bulk
    ? bulk.split(/[\r\n,]+/).map((l) => l.trim()).filter(Boolean)
    : [str(ctx.body.url, 500).trim()];
  // Each line can be a fetch of a page somewhere else, so the list is bounded.
  const most = u.role === 'admin' ? 200 : 25;
  if (lines.length > most) throw bad(`Add at most ${most} boards at a time`, 'too_many');

  type Ok = { name: string; ats: string; token: string; id: number };
  const added: Ok[] = [];
  const skipped: Array<{ input: string; reason: string }> = [];

  for (const input of lines) {
    const atsInput = lines.length === 1 ? str(ctx.body.ats, 40) : '';
    const tokenInput = lines.length === 1 ? str(ctx.body.token, 200) : '';
    let name = lines.length === 1 ? str(ctx.body.name, 120) : '';
    let ats = atsInput;
    let token = tokenInput;

    if (input && (!ats || !token)) {
      try {
        const detected = await detectAts(input);
        ats = ats || detected.ats;
        token = token || detected.token;
        name = name || detected.name;
      } catch (e: any) {
        skipped.push({ input, reason: e?.message || 'Could not read that page' });
        continue;
      }
    }
    if (!ats || !token) {
      skipped.push({ input: input || '(empty)', reason: 'No ATS recognised' });
      continue;
    }
    if (!ALL_PROVIDERS.some((p) => p.id === ats && p.needsToken)) {
      skipped.push({ input, reason: `Unknown ATS: ${ats}` });
      continue;
    }
    if (!validBoardToken(ats, token)) {
      skipped.push({ input: input || token, reason: 'That board token has characters a token never has' });
      continue;
    }
    if (db.prepare('SELECT id FROM companies WHERE ats = ? AND token = ?').get(ats, token)) {
      skipped.push({ input, reason: 'Already on the list' });
      continue;
    }
    const info = db
      .prepare('INSERT INTO companies (name, ats, token, careers_url, added_by, created_at) VALUES (?,?,?,?,?,?)')
      .run(name || token, ats, token, input || null, u.id, nowIso());
    added.push({ id: Number(info.lastInsertRowid), name: name || token, ats, token });
  }

  if (!added.length) {
    const first = skipped[0];
    if (lines.length === 1) throw bad(first?.reason || 'Give a careers URL, or an ATS and token');
    throw new HttpError(422, skipped.map((s) => `${s.input}: ${s.reason}`).join(' · '), 'none_added');
  }
  return { added, skipped, company: added[0] };
});


/** A token ends up inside a vendor address, often as its hostname. */
function validBoardToken(ats: string, token: string): boolean {
  const part = '[A-Za-z0-9][A-Za-z0-9._-]{0,99}';
  // Workday is "tenant|SiteId".
  return new RegExp(ats === 'workday' ? `^${part}\\|${part}$` : `^${part}$`).test(token);
}

/** Boards are shared by everyone: admins edit any, a member only their own. */
function mayEditBoard(user: { id: number; role: string }, board: { added_by?: number | null }): boolean {
  return user.role === 'admin' || board.added_by === user.id;
}

function requireBoardAccess(ctx: Ctx): number {
  const user = requireUser(ctx);
  const id = Number(ctx.params.id);
  const board = getDb().prepare('SELECT added_by FROM companies WHERE id = ?').get(id) as any;
  if (!board) throw notFound('No such board');
  if (!mayEditBoard(user, board)) throw forbidden('Only an admin, or whoever added this board, can change it');
  return id;
}

router.delete('/api/sources/companies/:id', (ctx) => {
  const id = requireBoardAccess(ctx);
  getDb().prepare('DELETE FROM companies WHERE id = ?').run(id);
  return { ok: true };
});

router.put('/api/sources/companies/:id', (ctx) => {
  const id = requireBoardAccess(ctx);
  getDb()
    .prepare('UPDATE companies SET enabled = ?, name = COALESCE(?, name) WHERE id = ?')
    .run(ctx.body.enabled ? 1 : 0, ctx.body.name ? str(ctx.body.name, 120) : null, id);
  return { ok: true };
});

router.post('/api/scan', (ctx) => {
  const u = requireUser(ctx);
  const cooldown = 120_000;
  const last = setting('last_manual_scan');
  if (last && Date.now() - Date.parse(last) < cooldown && u.role !== 'admin') {
    const wait = Math.ceil((cooldown - (Date.now() - Date.parse(last))) / 1000);
    throw new HttpError(429, `A sweep just ran. Try again in ${wait}s.`, 'cooldown');
  }
  const scope = str(ctx.body?.scope || 'all', 40);
  if (!['all', 'feeds'].includes(scope) && !ALL_PROVIDERS.some((p) => p.id === scope)) throw bad('Unknown sweep scope');
  if (scanProgress().running) return { started: false, reason: 'A sweep is already running' };
  setSetting('last_manual_scan', nowIso());
  // The sweep runs in the background; the UI polls GET /api/scan for progress.
  void runScan({ scope, triggeredBy: u.id }).catch((e) => console.error('[scan]', e));
  return { started: true, scope };
});

router.get('/api/scan', (ctx) => {
  requireUser(ctx);
  return { scan: scanProgress() };
});

// ─── Import ─────────────────────────────────────────────────────────────────

/**
 * Pull a public dataset dump into the index. This is how a fresh install is
 * useful on minute one, before a single board has answered: a few thousand
 * postings, upserted through the same merger as a live sweep, so duplicates
 * across sources collapse instead of piling up.
 */
router.post('/api/import', async (ctx) => {
  requireAdmin(ctx);
  const source = str(ctx.body?.source || ctx.body?.url || ctx.body?.path, 2000).trim();
  if (!source) throw bad('Give a dataset URL, or a path on this server');
  const limit = Math.max(1, Math.min(50_000, Number(ctx.body?.limit) || 5000));
  const startedAt = Date.now();
  const dataset = await readDataset({ source, limit });
  const result = upsertMany(dataset.jobs, 'dataset');
  setSetting('last_import_at', nowIso());
  setSetting(
    'last_import_summary',
    JSON.stringify({ source, format: dataset.format, rows: dataset.rows, inserted: result.inserted, merged: result.merged })
  );
  return {
    imported: result.inserted,
    merged: result.merged,
    rows: dataset.rows,
    format: dataset.format,
    bytes: dataset.bytes,
    read: dataset.jobs.length,
    ms: Date.now() - startedAt,
  };
});

// ─── Settings ───────────────────────────────────────────────────────────────

router.get('/api/settings', (ctx) => {
  requireAdmin(ctx);
  const cfg = llmConfig();
  return {
    llm: {
      baseUrl: cfg?.baseUrl || setting('llm_base_url') || process.env.LLM_BASE_URL || 'https://api.openai.com/v1',
      model: cfg?.model || setting('llm_model') || process.env.LLM_MODEL || 'gpt-4o-mini',
      hasKey: !!cfg,
    },
    scan: {
      everyHours: Number(setting('scan_every_hours') || process.env.SCAN_EVERY_HOURS || 6),
      pageCap: Number(setting('scan_page_cap') || process.env.SCAN_PAGE_CAP || 2000),
    },
    registration: registrationMode(),
    lastImportAt: setting('last_import_at') || null,
  };
});

router.put('/api/settings', (ctx) => {
  requireAdmin(ctx);
  const body = ctx.body || {};
  if (body.llm && typeof body.llm === 'object') {
    const baseUrl = str(body.llm.baseUrl, 300).trim();
    const model = str(body.llm.model, 120).trim();
    const apiKey = str(body.llm.apiKey, 500).trim();
    if (baseUrl) setSetting('llm_base_url', baseUrl.replace(/\/$/, ''));
    if (model) setSetting('llm_model', model);
    // An empty key is "leave it alone", not "forget it": the form never shows
    // the saved key, so resubmitting the rest of the form must not erase it.
    if (apiKey) setSetting('llm_api_key', apiKey);
  }
  if (body.scan && typeof body.scan === 'object') {
    const hours = Math.max(0, Math.min(168, Number(body.scan.everyHours) || 0));
    const cap = Math.max(50, Math.min(5000, Number(body.scan.pageCap) || 2000));
    setSetting('scan_every_hours', String(hours));
    setSetting('scan_page_cap', String(cap));
  }
  return { ok: true, llm: llmEnabled() };
});

router.post('/api/llm/test', async (ctx) => {
  requireAdmin(ctx);
  return testModel();
});

/** Personal model connections. Every account can bring its own keys. */
router.get('/api/ai/providers', (ctx) => {
  const u = requireUser(ctx);
  return { providers: publicProviders(u.id), enabled: llmEnabled(u.id) };
});

router.put('/api/ai/providers', (ctx) => {
  const u = requireUser(ctx);
  try {
    const providers = saveProviders(u.id, ctx.body?.providers);
    return { providers, enabled: providers.some((p) => p.enabled && p.hasKey) };
  } catch (e: any) {
    throw bad(e?.message || 'Could not save model connections');
  }
});

router.post('/api/ai/test', async (ctx) => {
  const u = requireUser(ctx);
  const id = str(ctx.body?.id, 60).trim() || undefined;
  try {
    return await testModel(u.id, id);
  } catch (error: any) {
    throw new HttpError(502, error?.message || 'No connected model answered', 'ai_unavailable');
  }
});

// ─── Page views ─────────────────────────────────────────────────────────────

const VIEW_COOKIE = 'sift_view';
const VIEW_COOKIE_SECONDS = 2;
// Long enough for '1st..10th of last month', short enough that a stale window
// cannot be mistaken for an hour ago.
const VIEW_SKEW_MS = 15 * 60 * 1000;
const PRUNE_EVERY_MS = 60 * 60 * 1000;

let estimate: DailyEstimate | null = null;
let estimateTouched = 0;
let lastPrune = Date.now();

/**
 * The IP is a parameter on purpose: it is used here to put one bit in a
 * bitmap and nowhere else. It is never written to a row, a log or a file.
 */
function recordView(address: string) {
  const day = utcDay();
  if (!estimate || estimate.day !== day) {
    const row = getDb().prepare('SELECT rows_seen, bits FROM visitor_estimates WHERE day = ?').get(day) as any;
    estimate = DailyEstimate.fromBuffer(day, row?.bits ? Buffer.from(row.bits) : null);
    estimate.restoreSeen(Number(row?.rows_seen) || 0);
  }
  return estimate.add(address);
}

function saveEstimate(force = false) {
  if (!estimate) return;
  const now = Date.now();
  if (!force && (!estimate.takeChanged() || now - estimateTouched < 5000)) return;
  estimateTouched = now;
  withBusyRetry(() =>
    getDb()
      .prepare(
        `INSERT INTO visitor_estimates(day, rows_seen, pages, bits, updated_at) VALUES(?,?,?,?,?)
         ON CONFLICT(day) DO UPDATE SET rows_seen = excluded.rows_seen, pages = excluded.pages,
         bits = excluded.bits, updated_at = excluded.updated_at`
      )
      .run(
        estimate.day,
        estimate.seen,
        estimate.estimate(),
        estimate.toBuffer(),
        nowIso()
      )
  ).catch((e) => console.error('[analytics] could not save the visitor estimate', e?.message || e));
}

function pruneViews() {
  const now = Date.now();
  if (now - lastPrune < PRUNE_EVERY_MS) return;
  lastPrune = now;
  const cutoff = new Date(now - KEEP_DAYS * 864e5).toISOString().slice(0, 10);
  const db = getDb();
  db.prepare('DELETE FROM page_views WHERE day < ?').run(cutoff);
  db.prepare('DELETE FROM visitor_estimates WHERE day < ?').run(cutoff);
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const sum = (rows: any[], field = 'views') => rows.reduce((n, r) => n + Number(r[field] || 0), 0);

function daySeries(days: number) {
  const db = getDb();
  const now = Date.now();
  const rows = db
    .prepare(
      `SELECT p.day, SUM(p.views) AS views, COALESCE(MAX(v.pages), 0) AS visitors
       FROM page_views p LEFT JOIN visitor_estimates v ON v.day = p.day
       WHERE p.day >= ? GROUP BY p.day`
    )
    .all(utcDay(new Date(now - (days - 1) * 864e5))) as any[];
  const byDay = new Map(rows.map((r) => [String(r.day), r]));
  const out: Array<{ day: string; weekday: string; views: number; visitors: number }> = [];
  for (let i = days - 1; i >= 0; i--) {
    const at = new Date(now - i * 864e5);
    const day = utcDay(at);
    const row = byDay.get(day);
    out.push({
      day,
      weekday: WEEKDAYS[at.getUTCDay()],
      views: Number(row?.views || 0),
      visitors: Number(row?.visitors || 0),
    });
  }
  return out;
}

const count = (sql: string, ...params: any[]) =>
  Number((getDb().prepare(sql).get(...params) as any)?.n || 0);

router.get('/api/admin/analytics', (ctx) => {
  requireAdmin(ctx);
  const db = getDb();
  const days = Math.max(1, Math.min(365, Number(ctx.query.get('days')) || 30));
  // Save the in-memory estimate before reading, so the page agrees with itself.
  saveEstimate(true);
  const now = new Date();
  const today = utcDay(now);
  const yesterday = utcDay(new Date(now.getTime() - 864e5));
  const since = utcDay(new Date(now.getTime() - (days - 1) * 864e5));
  const monthStart = `${today.slice(0, 7)}-01`;
  // Last calendar month, whatever day of the month it is now.
  const lastMonthStart = utcDay(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)));
  const lastMonthEnd = utcDay(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0)));

  const todayRows = db.prepare('SELECT hour, views FROM page_views WHERE day = ?').all(today) as any[];
  const hourly = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    views: Number(todayRows.find((r) => Number(r.hour) === hour)?.views || 0),
  }));

  const topPages = db
    .prepare(
      'SELECT route, kind, SUM(views) AS views FROM page_views WHERE day >= ? GROUP BY route, kind ORDER BY views DESC LIMIT 15'
    )
    .all(since) as any[];
  const kinds = db
    .prepare('SELECT kind, SUM(views) AS views FROM page_views WHERE day >= ? GROUP BY kind ORDER BY views DESC')
    .all(since) as any[];
  const topRow = (dayText: string) => {
    const row = db
      .prepare('SELECT route, SUM(views) AS views FROM page_views WHERE day = ? GROUP BY route ORDER BY views DESC LIMIT 1')
      .get(dayText) as any;
    return row ? { route: row.route, views: Number(row.views) } : null;
  };

  return {
    today,
    days,
    since,
    todayViews: sum(todayRows),
    yesterdayViews: count('SELECT SUM(views) AS n FROM page_views WHERE day = ?', yesterday),
    sinceViews: count('SELECT SUM(views) AS n FROM page_views WHERE day >= ?', since),
    todayVisitors: count('SELECT pages AS n FROM visitor_estimates WHERE day = ?', today),
    sinceVisitors: count('SELECT SUM(pages) AS n FROM visitor_estimates WHERE day >= ?', since),
    monthViews: count('SELECT SUM(views) AS n FROM page_views WHERE day >= ?', monthStart),
    lastMonthViews: count('SELECT SUM(views) AS n FROM page_views WHERE day >= ? AND day <= ?', lastMonthStart, lastMonthEnd),
    monthVisitors: count('SELECT SUM(pages) AS n FROM visitor_estimates WHERE day >= ?', monthStart),
    allTimeViews: count('SELECT SUM(views) AS n FROM page_views'),
    allTimeVisitors: count('SELECT SUM(pages) AS n FROM visitor_estimates'),
    firstDay: (db.prepare('SELECT MIN(day) AS d FROM page_views').get() as any)?.d || null,
    series: daySeries(Math.min(days, 90)),
    hourly,
    topToday: topRow(today),
    topYesterday: topRow(yesterday),
    topPages: topPages.map((r) => ({ route: r.route, kind: r.kind, views: Number(r.views) })),
    kinds: kinds.map((r) => ({ kind: r.kind, views: Number(r.views) })),
  };
});
/** The browser half of the count. Never fails: a page view is not worth an error. */
router.post('/api/views', (ctx) => {
 const raw = String(ctx.body?.path ?? '').trim();
 const rawPath = raw.split('#')[0].split('?')[0];
 // A script posting an endpoint is not a reader opening a page.
 if (!rawPath.startsWith('/') || /^\/api(\/|$)/.test(rawPath)) return { counted: false, reason: 'not a page view' };
 const route = cleanRoute(rawPath);
 const headers = ctx.req.headers;
 const isPage = looksLikeAPageView(
 {
 method: 'POST',
 path: route,
 userAgent: String(headers['user-agent'] || ''),
 dnt: String(headers.dnt || ''),
 gpc: String(headers['sec-gpc'] || ''),
 },
 { beacon: true }
 );
 if (!isPage) return { counted: false, reason: 'not a page view' };
 if (ctx.user?.role === 'admin') return { counted: false, reason: 'admin' };
 if (String(headers['sec-fetch-site'] || '') === 'cross-site') return { counted: false, reason: 'cross-site' };
 // A two-second cookie is a throttle, not an identity: it stops a reload from
 // becoming a second visit, holds a 1, and says nothing about the reader.
 if (headers.cookie && parseCookies(headers.cookie)[VIEW_COOKIE]) {
 return { counted: false, reason: 'already counted' };
 }
 // Every page open is a view, including a reader's second page of the day.
 // The bitmap only answers 'a new address or a returning one?'; it must not
 // decide whether this page read is written, or a visitor's whole session
 // would show up as their landing page alone.
 const freshVisitor = recordView(ctx.ip);
 setCookie(ctx.res, VIEW_COOKIE, '1', { maxAge: VIEW_COOKIE_SECONDS, secure: process.env.SECURE_COOKIES === 'true' });
 const today = utcDay();
 const minutes = new Date().getUTCHours() * 60 + new Date().getUTCMinutes();
 const claimed = Number(ctx.body?.minute);
 const skewOk = Number.isFinite(claimed) && claimed >= 0 && claimed <= 1439 && Math.abs(claimed - minutes) * 60_000 <= VIEW_SKEW_MS;
 const hour = Math.floor((skewOk ? claimed : minutes) / 60);
 const kind = classifyPath(route, !!ctx.user);
 // One posting is one page for a reader: keep /jobs/:id, not 90,000 ids.
 const page = groupRoute(route);
 void withBusyRetry(() =>
 getDb()
 .prepare(
 `INSERT INTO page_views(day, hour, route, kind, views) VALUES(?,?,?,?,1)
 ON CONFLICT(day, hour, route, kind) DO UPDATE SET views = views + 1`
 )
 .run(today, hour, page, kind)
 ).catch((e) => console.error('[analytics] could not write a page view', e?.message || e));
 if (freshVisitor) saveEstimate();
 pruneViews();
 return { counted: true };
});

router.get('/api/admin/analytics/export', (ctx) => {
  requireAdmin(ctx);
  const days = Math.max(1, Math.min(366, Number(ctx.query.get('days')) || 30));
  const since = utcDay(new Date(Date.now() - (days - 1) * 864e5));
  const rows = getDb()
    .prepare(
      `SELECT p.day, p.hour, p.route, p.kind, p.views, COALESCE(v.pages, 0) AS visitors
       FROM page_views p LEFT JOIN visitor_estimates v ON v.day = p.day
       WHERE p.day >= ? ORDER BY p.day, p.hour`
    )
    .all(since) as any[];
  const lines = ['day,hour,route,kind,views,day_visitors_estimate'];
  for (const r of rows) {
    lines.push([r.day, r.hour, r.route, r.kind, r.views, r.visitors].map(csvCell).join(','));
  }
  const body = Buffer.from(lines.join('\n') + '\n');
  ctx.res.writeHead(200, {
    'content-type': 'text/csv; charset=utf-8',
    'content-disposition': `attachment; filename="sift-page-views-${since}-to-${utcDay()}.csv"`,
    'content-length': String(body.length),
    'cache-control': 'no-store',
  });
  ctx.res.end(body);
  return undefined;
});

router.delete('/api/admin/analytics', (ctx) => {
  requireAdmin(ctx);
  getDb().exec('DELETE FROM page_views; DELETE FROM visitor_estimates;');
  estimate = null;
  return { ok: true };
});

// ─── Admin ──────────────────────────────────────────────────────────────────

router.get('/api/admin/users', (ctx) => {
  requireAdmin(ctx);
  const db = getDb();
  const users = db
    .prepare(
      `SELECT u.id, u.email, u.name, u.role, u.created_at, u.last_seen_at,
              (SELECT COUNT(*) FROM user_jobs WHERE user_id = u.id AND state = 'applied') AS applied
         FROM users u ORDER BY u.id`
    )
    .all();
  const invites = db
    .prepare('SELECT code, created_by, created_at, used_by, used_at FROM invites ORDER BY created_at DESC')
    .all();
  return { users, invites };
});

router.post('/api/admin/invites', (ctx) => {
  const admin = requireAdmin(ctx);
  const code = randomToken(6).replace(/[^a-zA-Z0-9]/g, '').slice(0, 8).toUpperCase();
  getDb().prepare('INSERT INTO invites (code, created_by, created_at) VALUES (?,?,?)').run(code, admin.id, nowIso());
  return { code };
});

router.delete('/api/admin/users/:id', (ctx) => {
  const admin = requireAdmin(ctx);
  const id = Number(ctx.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) throw bad('Invalid user id');
  if (id === admin.id) throw bad('You cannot remove your own account');
  const db = getDb();
  const row = db.prepare('SELECT id, role FROM users WHERE id = ?').get(id) as any;
  if (!row) throw notFound('User not found');
  if (row.role === 'admin') {
    const admins = Number((db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").get() as any).n);
    if (admins <= 1) throw bad('The last admin cannot be removed');
  }
  db.prepare('DELETE FROM users WHERE id = ?').run(id);
  return { ok: true };
});

// ─── Application workspace: email, interview, outreach, negotiation ─────────

function jobOr404(ctx: any) {
  const id = Number(ctx.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) throw bad('Invalid job id');
  const job = getDb().prepare('SELECT * FROM jobs WHERE id = ?').get(id) as any;
  if (!job) throw notFound();
  return job;
}

/** The email the application travels in: subject, body, what to attach. */
router.get('/api/jobs/:id/email', async (ctx) => {
  const u = requireUser(ctx);
  const job = jobOr404(ctx);
  const profile = loadProfile(u.id);
  const local = draftApplicationEmail(profile, job, { name: displayName(u) });
  if (!llmEnabled(u.id) || !profile.cv_text.trim()) return { email: local, text: applicationEmailText(local), ai: false };
  try {
    const written = await draftApplicationEmailAi(job, profile, { name: displayName(u), userId: u.id });
    const email = { ...local, ...written, attachments: local.attachments, notes: local.notes };
    return { email, text: applicationEmailText(email), ai: true };
  } catch (error: any) {
    return { email: local, text: applicationEmailText(local), ai: false, warning: error?.message || 'AI email failed; the local draft is shown.' };
  }
});

/** Questions that will be asked, the CV lines to build stories from, and a plan. */
router.get('/api/jobs/:id/interview', (ctx) => {
  const u = requireUser(ctx);
  const job = jobOr404(ctx);
  return { kit: buildInterviewKit(loadProfile(u.id), job) };
});

/** Who to write to (only contacts the posting actually names), and what to say. */
router.get('/api/jobs/:id/outreach', (ctx) => {
  const u = requireUser(ctx);
  const job = jobOr404(ctx);
  return { outreach: draftOutreach(loadProfile(u.id), job, { name: displayName(u) }) };
});

/** Offer arithmetic from the posting, the index's own salary rows, and your floor. */
router.get('/api/jobs/:id/negotiation', (ctx) => {
  const u = requireUser(ctx);
  const job = jobOr404(ctx);
  const db = getDb();
  const company = String(job.company_norm || '');
  const word = roleWordOf(job.title || '');
  const seniority = ['principal', 'staff', 'senior', 'lead', 'junior'].find((s) => new RegExp(`\\b${s}\\b`, 'i').test(job.title || '')) || null;
  const rows = db
    .prepare(
      `SELECT salary_min, salary_max, currency FROM jobs
        WHERE salary_min IS NOT NULL AND salary_max IS NOT NULL
          AND (company_norm = ? OR (title LIKE ? AND (? IS NULL OR title LIKE ?)))
        LIMIT 400`
    )
    .all(company, `%${word}%`, seniority, seniority ? `%${seniority}%` : null) as any[];
  return { negotiation: buildNegotiation(loadProfile(u.id), job, aggregateSalary(rows)) };
});

/** Applications with a follow-up that is due, or coming due. */
router.get('/api/followups', (ctx) => {
  const u = requireUser(ctx);
  const within = Math.max(0, Math.min(60, Number(ctx.query.get('within') || 3)));
  const all = followUpsFor(u.id);
  return { followUps: all, due: all.filter((f) => f.dueInDays <= within) };
});

/**
 * Is the posting still there? One request, cached on the row, and the answer
 * is shown as a fact rather than implied by a stale "first seen" date.
 */
router.post('/api/jobs/:id/verify', async (ctx) => {
  requireUser(ctx);
  const job = jobOr404(ctx);
  return { check: await verifyJob(Number(job.id)) };
});

router.post('/api/verify', async (ctx) => {
  requireAdmin(ctx);
  const { verifyJobs } = await import('./core/liveness.ts');
  const limit = Math.max(1, Math.min(200, Number(ctx.body?.limit) || 25));
  const onlyActive = ctx.body?.onlyActive !== false;
  return { run: await verifyJobs({ limit, onlyActive }) };
});

/**
 * Find a company's boards by name. The ATS endpoints are public, so this is a
 * handful of requests rather than a scrape; with add:true the found boards go
 * straight into the sweep list.
 */
router.post('/api/sources/discover', async (ctx) => {
  const u = requireUser(ctx);
  const query = str(ctx.body?.query, 300).trim();
  if (!query) throw bad('Give a company name, a domain, or a careers URL');
  const result = await discoverBoards(query);
  // Searching is read-only, so anyone can look; adding a board changes what
  // every scan fetches, so that stays with admins.
  let added: Array<{ id: number; name: string; ats: string; token: string }> = [];
  if (ctx.body?.add === true && result.found.length && u.role === 'admin') {
    const db = getDb();
    const insert = db.prepare(
      `INSERT OR IGNORE INTO companies (name, ats, token, careers_url, created_at) VALUES (?,?,?,?,?)`
    );
    for (const board of result.found) {
      const info = insert.run(board.name, board.ats, board.token, board.careersUrl, nowIso());
      if (Number(info.lastInsertRowid) > 0) {
        added.push({ id: Number(info.lastInsertRowid), name: board.name, ats: board.ats, token: board.token });
      }
    }
  }
  return { ...result, added };
});

export { router, bootstrapAdmin, ensureSeeded };
export default router;
