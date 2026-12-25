/**
 * No framework, no runner. `npm test` runs this file.
 *
 * The point of these tests is not coverage — it is to pin the handful of
 * decisions that are impossible to see in the UI and expensive to get wrong:
 * what counts as the same job, what counts as a salary, and whether a hard
 * gate can be walked past by a high keyword score.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';

import {
  normTitle,
  normCompany,
  normLocation,
  fingerprint,
  canonicalUrl,
  parseSalary,
  detectRemote,
  countryFromLocation,
  detectSeniority,
  simhash,
  hamming,
  qualityScore,
} from './core/normalize.ts';
import { upsertMany } from './core/upsert.ts';
import { getDb, DB_PATH } from './db.ts';
import { dedupeCorpus } from './core/repair.ts';
import { devItJob } from './providers/openfeeds.ts';
import { openBoards } from './providers/directory.ts';
import { yearlyPay } from './core/normalize.ts';
import { scoreJob, profileReady } from './core/rules.ts';
import { stockholmTime } from './providers/aggregators.ts';
import { greenhouse, greenhousePay } from './providers/ats.ts';
import { dutyLine, pickDeal, skillsIn, yearsIn } from './core/cardfacts.ts';
import { prepare } from './core/upsert.ts';
import { blockedAddress, safeFetch, BlockedAddressError } from './core/guard.ts';
import { DatabaseSync } from 'node:sqlite';
import { appendApplicationActivity, applicationStats, createTailoredCvSnapshot, getApplicationActivity, getPacketVersions, savePacketVersion, updatePacketStatus } from './core/application.ts';
import { extractCvFacts } from './core/cv.ts';
import { draftLocalLetter } from './core/tailor.ts';
import { buildCvPrintHtml } from '../../web/src/core/cvDocument.ts';
import { DailyEstimate, classifyPath, cleanRoute, csvCell, groupRoute, looksLikeAPageView } from './core/analytics.ts';
import {
  EMPTY_DECK,
  affinity,
  deal,
  facetsOf,
  learned,
  loadDeck,
  reasons,
  recordSwipe,
  salaryBand,
  saveDeck,
  undo,
  unlearn,
  type Card,
} from '../../web/src/core/taste.ts';
import {
  NO_FILTERS,
  activeCount,
  applyFilters,
  countriesIn,
  levelOf,
  loadFilters,
  saveFilters,
} from '../../web/src/core/deckFilters.ts';

// ── identity ────────────────────────────────────────────────────────────────

test('the same job from two boards lands on one fingerprint', () => {
  const a = fingerprint('Stripe, Inc.', 'Senior Software Engineer (m/w/d)', 'Berlin, Germany');
  const b = fingerprint('Stripe', 'Senior Software Engineer - Remote', 'Berlin');
  assert.equal(a, b);
});

test('different cities are different jobs', () => {
  assert.notEqual(fingerprint('Nebius', 'SRE', 'Berlin'), fingerprint('Nebius', 'SRE', 'Amsterdam'));
});

test('title normalisation strips the noise recruiters add', () => {
  assert.equal(normTitle('Senior Backend Engineer (m/f/d)'), 'senior backend engineer');
  assert.equal(normTitle('Data Engineer - Remote (EU)'), 'data engineer');
  assert.equal(normTitle('Werkstudent:in Softwareentwicklung'), 'werkstudent in softwareentwicklung');
});

test('legal suffixes do not split a company in two', () => {
  assert.equal(normCompany('Siemens AG'), normCompany('Siemens'));
  assert.equal(normCompany('Acme GmbH & Co. KG'), 'acme');
  assert.equal(normCompany('Acme, Inc.'), 'acme');
});

test('city names normalise across languages and diacritics', () => {
  assert.equal(normLocation('München, Bayern, Deutschland'), 'munchen');
  assert.equal(normLocation('Munich'), 'munich');
  assert.equal(normLocation('Köln'), 'koln');
});

test('tracking parameters are not part of a posting URL', () => {
  assert.equal(
    canonicalUrl('https://boards.greenhouse.io/acme/jobs/123?utm_source=x&gh_src=y'),
    'https://boards.greenhouse.io/acme/jobs/123'
  );
  assert.equal(
    canonicalUrl('https://example.com/jobs/9?ref=hn&utm_medium=social'),
    'https://example.com/jobs/9'
  );
});

test('local cover letters distinguish missing CV evidence from a negative work-history claim', () => {
  const profile: any = {
    headline: 'Backend Engineer', location: 'Berlin', years: 7, cv_text: 'Built Go services on Kubernetes.',
    cv_facts: extractCvFacts('Jordan Example\\nSenior Backend Engineer\\nBuilt Go services on Kubernetes.'),
  };
  const job: any = {
    title: 'Senior Backend Engineer', company: 'Example Co',
    description: 'Senior backend engineer with Go, Kubernetes, Observability, and incident response. '.repeat(4),
  };
  const letter = draftLocalLetter(profile, job);
  assert.match(letter, /not evidenced in the CV I have shared/i);
  assert.doesNotMatch(letter, /I have not worked with/i);
  assert.match(letter, /I will not claim them here/i);
});

// ── similarity ──────────────────────────────────────────────────────────────

test('simhash of the same body is stable and near-identical bodies are close', () => {
  const body =
    'We are looking for a senior backend engineer to build distributed systems in Go. ' +
    'You will own services end to end, from schema design through on-call. ' +
    'Experience with Kubernetes, Postgres and event-driven architecture required.';
  const near = body + ' We offer relocation support and a learning budget.';
  const other =
    'We need a product designer with a strong portfolio in mobile interfaces. ' +
    'You will run discovery interviews and ship design systems. Figma required.';

  assert.equal(hamming(simhash(body), simhash(body)), 0);
  assert.ok(hamming(simhash(body), simhash(near)) <= 10, 'edited body stays close');
  assert.ok(hamming(simhash(body), simhash(other)) > 10, 'unrelated body is far');
});

// ── salary ──────────────────────────────────────────────────────────────────

test('a stated range is read correctly', () => {
  assert.deepEqual(parseSalary('The salary range is €60,000 - €80,000 per year.'), {
    min: 60000,
    max: 80000,
    currency: 'EUR',
  });
  assert.deepEqual(parseSalary('Compensation: $120k–$160k plus equity'), {
    min: 120000,
    max: 160000,
    currency: 'USD',
  });
  assert.deepEqual(parseSalary('Gehalt: 65.000 – 85.000 EUR brutto jährlich'), {
    min: 65000,
    max: 85000,
    currency: 'EUR',
  });
});

test('numbers that are not pay are not reported as pay', () => {
  // Bullet lists are where this used to go wrong: one mention of
  // "compensation" leaked onto a gym subsidy three bullets later.
  const text =
    'Performance-based compensation\n\n• Employer-funded pension plan\n\n' +
    '• Up to €400 annual financial contribution towards sports activities\n\n' +
    '• We serve 25k users and raised €500k.';
  const got = parseSalary(text);
  assert.equal(got.min, undefined, 'no invented salary');
  assert.equal(got.max, undefined);

  assert.equal(parseSalary('Competitive salary. 40 hours per week.').min, undefined);
});

test('an implausible range is rejected rather than displayed', () => {
  assert.equal(parseSalary('salary 25k - 202k').max, undefined);
});

// ── reading the posting ─────────────────────────────────────────────────────

test('remote detection separates fully-remote from remote-friendly', () => {
  assert.equal(detectRemote('Remote (EU)', ''), true);
  assert.equal(detectRemote('Berlin', 'This role is fully remote within Germany.'), true);
  assert.equal(detectRemote('Berlin', 'Occasional remote days are possible.'), false);
  assert.equal(detectRemote('Berlin', 'Hybrid: three days in the office.'), false);
  assert.equal(detectRemote('Berlin', 'No remote work.'), false);
});

test('country inference covers the usual spellings', () => {
  assert.equal(countryFromLocation('Berlin, Germany'), 'DE');
  assert.equal(countryFromLocation('Munich, Bayern, Deutschland'), 'DE');
  assert.equal(countryFromLocation('London, United Kingdom'), 'GB');
  assert.equal(countryFromLocation('Algiers, Algeria'), 'DZ');
  assert.ok(!countryFromLocation('Remote'));
});

test('seniority is read from the title, not guessed', () => {
  assert.equal(detectSeniority('Senior Backend Engineer'), 'senior');
  assert.equal(detectSeniority('Staff Software Engineer'), 'staff');
  assert.equal(detectSeniority('Junior Data Analyst'), 'junior');
  assert.equal(detectSeniority('Head of Engineering'), 'exec');
  assert.equal(detectSeniority('Lead Platform Engineer'), 'lead');
  assert.equal(detectSeniority('Backend Engineer'), 'mid');
});

test('quality separates a real posting from a stub', () => {
  const stub = qualityScore({ description: 'Apply on our site.', apply_url: 'https://x.co/1' });
  const real = qualityScore({
    description: 'x'.repeat(2400),
    apply_url: 'https://boards.greenhouse.io/acme/jobs/1',
    salary_min: 80000,
    salary_max: 100000,
    location: 'Berlin',
  });
  assert.ok(real > stub + 30, `expected a wide gap, got ${real} vs ${stub}`);
});

// ── scoring ─────────────────────────────────────────────────────────────────

const baseProfile = {
  headline: 'Backend engineer, distributed systems',
  location: 'Berlin, Germany',
  countries: ['DE'],
  remote_ok: true,
  languages: [
    { lang: 'english', level: 'fluent' },
    { lang: 'german', level: 'b2' },
  ],
  needs_sponsorship: true,
  years: 6,
  seniority: 'senior',
  titles: ['backend engineer', 'site reliability engineer'],
  skills: ['go', 'kubernetes', 'postgres', 'terraform', 'kafka'],
  exclude: ['unpaid', 'internship'],
  min_salary: 70000,
  currency: 'EUR',
  cv_text: '',
};

const profile = (over: Record<string, any> = {}) => ({ ...baseProfile, ...over }) as any;

const job = (over: Record<string, any> = {}) => ({
  title: 'Senior Backend Engineer',
  company: 'Acme',
  location: 'Berlin, Germany',
  description:
    'We build distributed systems in Go on Kubernetes with Postgres, Kafka and Terraform. ' +
    'You have 5+ years of experience and will own services end to end. ' +
    'We sponsor visas and support relocation.',
  remote: 0,
  seniority: 'senior',
  country: 'DE',
  salary_min: 85000,
  salary_max: 105000,
  currency: 'EUR',
  posted_at: new Date().toISOString(),
  ...over,
});

test('a good match scores high and passes every gate', () => {
  const r = scoreJob(job(), profile());
  assert.ok(r.score >= 70, `score ${r.score}`);
  assert.equal(r.band, 'strong');
  assert.equal(r.gates.filter((g) => g.status === 'fail').length, 0);
});

test('a hard gate caps the score no matter how well the words match', () => {
  const r = scoreJob(job({ description: job().description + ' This role is not able to sponsor visas.' }), profile());
  const visa = r.gates.find((g) => g.id === 'visa');
  assert.equal(visa?.status, 'fail');
  assert.ok(r.score <= 35, `gate must cap the score, got ${r.score}`);
});

test('an excluded term vetoes the posting', () => {
  const r = scoreJob(job({ title: 'Unpaid Backend Internship' }), profile());
  assert.equal(r.gates.find((g) => g.id === 'exclude')?.status, 'fail');
  assert.ok(r.score <= 35);
});

test('a different country fails the location gate unless it is remote', () => {
  const onsite = scoreJob(job({ location: 'Austin, TX', country: 'US' }), profile());
  assert.equal(onsite.gates.find((g) => g.id === 'location')?.status, 'fail');
  assert.ok(onsite.score <= 35);

  const remote = scoreJob(job({ location: 'Austin, TX', country: 'US', remote: 1, description: job().description + ' Fully remote, worldwide.' }), profile());
  assert.notEqual(remote.gates.find((g) => g.id === 'location')?.status, 'fail');
});

test('seniority far below the target is a gap, not a pass', () => {
  const r = scoreJob(job({ title: 'Junior Backend Engineer', seniority: 'junior' }), profile());
  assert.ok(r.gaps.length > 0);
  assert.ok(r.score < scoreJob(job(), profile()).score);
});

test('an empty profile refuses to score instead of inventing numbers', () => {
  assert.equal(profileReady(null), false);
  assert.equal(profileReady(profile({ titles: [], skills: [], headline: '' })), false);
  assert.equal(profileReady(profile({ titles: ['backend engineer'] })), true);
  assert.equal(profileReady(profile({ titles: [], headline: 'Backend engineer' })), true);
});

// ─── Role fit: the words that name the job ──────────────────────────────────
// "Sales Engineer" and "HSE Engineer" share exactly one word. That word used to
// be worth half the dimension, which is how a sales role outranked an HSE one.

test('sharing only a generic noun is not a role match', () => {
  const hse = profile({ titles: ['HSE Engineer'], headline: 'HSE Engineer', skills: ['Risk assessment'] });
  const sales = scoreJob(job({ title: 'Sales Engineer', description: 'Sell our platform to enterprise accounts.', skills: [] }), hse);
  const real = scoreJob(
    job({ title: 'HSE Engineer', description: 'Own risk assessment and permit to work on site.', country: 'DE' }),
    hse
  );
  const salesRole = sales.dimensions.find((d) => d.id === 'role')!;
  const realRole = real.dimensions.find((d) => d.id === 'role')!;
  assert.ok(realRole.score >= 30, `exact title should own the dimension, got ${realRole.score}`);
  assert.ok(salesRole.score <= 3, `"Sales Engineer" is a sales job, got ${salesRole.score}`);
  assert.ok(real.score > sales.score);
});

test('a posting that carries every word of a target title counts as the same line of work', () => {
  const p = profile({ titles: ['HSE Engineer'], headline: '', skills: [] });
  const manager = scoreJob(job({ title: 'HSE Manager', description: 'Lead health and safety on site.', country: 'DE' }), p);
  const role = manager.dimensions.find((d) => d.id === 'role')!;
  assert.ok(role.score >= 24, `HSE Manager is HSE work, got ${role.score}`);
});

test('no skills listed means no skills score, not a free pass', () => {
  const p = profile({ skills: [] });
  const r = scoreJob(job(), p);
  assert.equal(r.dimensions.find((d) => d.id === 'skills')!.score, 0);
});

test('remote in a country you did not ask for is worth less than remote at home', () => {
  const p = profile({ countries: ['DE'], location: 'Berlin, Germany' });
  const home = scoreJob(job({ remote: 1, country: 'DE', location: 'Berlin, Germany' }), p);
  const away = scoreJob(job({ remote: 1, country: 'US', location: 'Austin, TX' }), p);
  const loc = (r: typeof home) => r.dimensions.find((d) => d.id === 'location')!.score;
  assert.equal(loc(home), 20);
  assert.equal(loc(away), 12);
});

function applicationDb() {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE application_documents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      job_id INTEGER NOT NULL,
      kind TEXT NOT NULL,
      version INTEGER NOT NULL,
      content TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(user_id, job_id, kind, version)
    );
    CREATE TABLE application_activity (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      job_id INTEGER NOT NULL,
      type TEXT NOT NULL,
      occurred_at TEXT NOT NULL,
      payload TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE user_jobs (user_id INTEGER NOT NULL, job_id INTEGER NOT NULL, state TEXT NOT NULL, updated_at TEXT NOT NULL);
  `);
  return db;
}

test('packet versions are append-only, numbered per kind, and scoped to their owner and job', () => {
  const db = applicationDb();
  const first = savePacketVersion(db, { userId: 1, jobId: 10, kind: 'tailored_cv', content: '{"text":"original"}', status: 'draft' });
  const second = savePacketVersion(db, { userId: 1, jobId: 10, kind: 'tailored_cv', content: '{"text":"revised"}', status: 'draft' });
  savePacketVersion(db, { userId: 1, jobId: 11, kind: 'tailored_cv', content: '{"text":"other job"}', status: 'draft' });
  savePacketVersion(db, { userId: 2, jobId: 10, kind: 'tailored_cv', content: '{"text":"other user"}', status: 'draft' });

  assert.equal(first.version, 1);
  assert.equal(second.version, 2);
  assert.deepEqual(getPacketVersions(db, 1, 10).map((v) => v.content), ['{"text":"original"}', '{"text":"revised"}']);
  assert.deepEqual(getPacketVersions(db, 2, 10).map((v) => v.content), ['{"text":"other user"}']);
  db.close();
});

test('application activity rejects invalid dates, oversized payloads, and unknown event types', () => {
  const db = applicationDb();
  assert.throws(() => appendApplicationActivity(db, { userId: 1, jobId: 10, type: 'interview', occurredAt: 'yesterday', payload: {} }), /date/i);
  assert.throws(() => appendApplicationActivity(db, { userId: 1, jobId: 10, type: 'unknown', occurredAt: '2026-01-01T00:00:00.000Z', payload: {} }), /type/i);
  assert.throws(() => appendApplicationActivity(db, { userId: 1, jobId: 10, type: 'note', occurredAt: '2026-01-01T00:00:00.000Z', payload: { note: 'x'.repeat(5000) } }), /payload/i);
  const row = appendApplicationActivity(db, { userId: 1, jobId: 10, type: 'note', occurredAt: '2026-01-01T00:00:00.000Z', payload: { note: 'Sent portfolio follow-up' } });
  assert.equal(row.type, 'note');
  assert.deepEqual(JSON.parse(row.payload), { note: 'Sent portfolio follow-up' });
  db.close();
});

test('tailored CV snapshot preserves the full source and points evidence to original lines', () => {
  const cvText = 'Jordan Example\nSenior Backend Engineer\n\nBuilt Go services on Kubernetes.\nReduced latency by 38% across 12 services.';
  const cvProfile = profile({ headline: 'Senior Backend Engineer', location: 'Berlin', cv_text: cvText, cv_facts: extractCvFacts(cvText) });
  const cvJob = job({ title: 'Senior Backend Engineer', company: 'Acme', description: 'Build Go services on Kubernetes and improve system latency.' });
  const snapshot = createTailoredCvSnapshot(cvProfile, cvJob as any);

  assert.equal(snapshot.sourceCvText, cvText);
  assert.ok(snapshot.summary.includes('Backend Engineer'));
  assert.ok(snapshot.evidence.some((e) => e.line === 4 && e.quote === 'Built Go services on Kubernetes.'));
  assert.ok(snapshot.evidence.some((e) => e.line === 5 && e.quote === 'Reduced latency by 38% across 12 services.'));
  assert.ok(snapshot.evidence.every((e) => cvText.split('\n')[e.line - 1] === e.quote));
  assert.ok(!JSON.stringify(snapshot).includes('unearned certification'));
});

test('packet review changes metadata without changing immutable content', () => {
  const db = applicationDb();
  const saved = savePacketVersion(db, { userId: 1, jobId: 10, kind: 'tailored_cv', content: '{"summary":"evidence-backed"}', status: 'draft' });
  const reviewed = updatePacketStatus(db, 1, 10, saved.id, 'reviewed');
  assert.equal(reviewed?.status, 'reviewed');
  assert.equal(getPacketVersions(db, 1, 10)[0].content, '{"summary":"evidence-backed"}');
  assert.equal(updatePacketStatus(db, 2, 10, saved.id, 'used'), null);
  db.close();
});

test('application statistics count unique applied jobs, ignore saved-only jobs, and expose zero-safe denominators', () => {
  const db = applicationDb();
  db.prepare(`INSERT INTO application_activity(user_id, job_id, type, occurred_at, payload, created_at) VALUES (?,?,?,?,?,?)`).run(1, 10, 'applied', '2026-01-01T00:00:00.000Z', '{}', '2026-01-01T00:00:00.000Z');
  db.prepare(`INSERT INTO application_activity(user_id, job_id, type, occurred_at, payload, created_at) VALUES (?,?,?,?,?,?)`).run(1, 10, 'applied', '2026-01-01T00:00:00.000Z', '{}', '2026-01-01T00:00:01.000Z');
  db.prepare(`INSERT INTO application_activity(user_id, job_id, type, occurred_at, payload, created_at) VALUES (?,?,?,?,?,?)`).run(1, 10, 'interview', '2026-01-05T00:00:00.000Z', '{}', '2026-01-05T00:00:00.000Z');
  db.prepare(`INSERT INTO application_activity(user_id, job_id, type, occurred_at, payload, created_at) VALUES (?,?,?,?,?,?)`).run(1, 11, 'state', '2026-01-02T00:00:00.000Z', '{"to":"saved"}', '2026-01-02T00:00:00.000Z');
  const stats = applicationStats(db, 1);
  assert.equal(stats.applications, 1);
  assert.equal(stats.replies, 1);
  assert.equal(stats.replyRate, 100);
  assert.equal(stats.replyRateDenominator, 1);
  assert.equal(stats.smallSample, true);
  assert.equal(stats.medianReplyDays, 4);
  assert.equal(applicationStats(db, 2).replyRate, 0);
  db.prepare('INSERT INTO user_jobs (user_id, job_id, state, updated_at) VALUES (?,?,?,?)').run(1, 12, 'applied', '2026-02-01T00:00:00.000Z');
  db.prepare('INSERT INTO user_jobs (user_id, job_id, state, updated_at) VALUES (?,?,?,?)').run(1, 13, 'interview', '2026-02-02T00:00:00.000Z');
  const projected = applicationStats(db, 1);
  assert.equal(projected.applications, 3, 'legacy and current applied states stay represented');
  assert.equal(projected.replies, 2, 'interview state projects reply evidence');
  db.close();
});

test('activity reads are chronological and scoped to the user and job', () => {
  const db = applicationDb();
  appendApplicationActivity(db, { userId: 1, jobId: 10, type: 'note', occurredAt: '2026-03-02T00:00:00.000Z', payload: { note: 'second' } });
  appendApplicationActivity(db, { userId: 1, jobId: 10, type: 'note', occurredAt: '2026-03-01T00:00:00.000Z', payload: { note: 'first' } });
  appendApplicationActivity(db, { userId: 2, jobId: 10, type: 'note', occurredAt: '2026-03-01T00:00:00.000Z', payload: { note: 'private' } });
  assert.deepEqual(getApplicationActivity(db, 1, 10).map((x) => JSON.parse(x.payload).note), ['first', 'second']);
  db.close();
});

test('reminder completion events are supported and excluded from outcome counts', () => {
  const db = applicationDb();
  appendApplicationActivity(db, { userId: 1, jobId: 10, type: 'reminder', occurredAt: '2026-03-01T00:00:00.000Z', payload: { label: 'Follow up' } });
  appendApplicationActivity(db, { userId: 1, jobId: 10, type: 'reminder_done', occurredAt: '2026-03-02T00:00:00.000Z', payload: { reminderId: 1 } });
  assert.equal(applicationStats(db, 1).applications, 0);
  assert.deepEqual(getApplicationActivity(db, 1, 10).map((row) => row.type), ['reminder', 'reminder_done']);
  db.close();
});

test('CV print HTML escapes user text and preserves Unicode and line breaks', () => {
  const html = buildCvPrintHtml({
    schemaVersion: 1,
    sourceCvText: 'Zoë 李\nSenior Engineer\nBuilt <script>alert(1)</script> & shipped.\n',
    sourceCvHash: 'abc',
    sourceUpdatedAt: null,
    job: { id: 4, title: 'Engineer', company: 'North & South', location: 'Remote' },
    summary: 'Senior Engineer · 7 years',
    evidence: [{ line: 3, quote: 'Built <script>alert(1)</script> & shipped.' }],
    requirementsNotEvidenced: ['Kubernetes'],
    createdAt: '2026-01-01T00:00:00.000Z',
  });
  assert.ok(html.includes('Zoë 李'));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt; &amp; shipped.'));
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(html.includes('@media print'));
  assert.ok(html.includes('North &amp; South'));
});

// ── application workspace ──────────────────────────────────────────────────

import { jobPostingsFromHtml, bestJobPosting } from './core/jsonld.ts';
import { expiredReason } from './core/liveness.ts';
import { followUpsFromRows } from './core/followup.ts';
import { draftApplicationEmail } from './core/email.ts';
import { buildInterviewKit } from './core/interview.ts';
import { findContacts, draftOutreach } from './core/outreach.ts';
import { buildNegotiation, guessCurrency } from './core/negotiation.ts';

const fixtureProfile: any = {
  cv_text: [
    'Jordan Example',
    'Senior Backend Engineer',
    '',
    'EXPERIENCE',
    '',
    'Acme, Berlin',
    'Senior Engineer',
    '2020 – 2024',
    '- Led the migration of the ledger to Go, cutting p99 latency from 420ms to 90ms.',
    '- Reduced infrastructure spend by 22% through right-sizing.',
    '',
    'SKILLS',
    'Go, Kubernetes, PostgreSQL',
  ].join('\n'),
  cv_facts: {
    skills: [{ skill: 'Go', line: 10, quote: 'Go, Kubernetes, PostgreSQL' }, { skill: 'Kubernetes', line: 10, quote: 'Go, Kubernetes, PostgreSQL' }, { skill: 'PostgreSQL', line: 10, quote: 'Go, Kubernetes, PostgreSQL' }],
    titles: ['Senior Backend Engineer'],
    seniority: 'senior',
    years: 8.5,
    languages: [],
    metrics: [
      { line: 8, quote: 'Led the migration of the ledger to Go, cutting p99 latency from 420ms to 90ms.' },
      { line: 9, quote: 'Reduced infrastructure spend by 22% through right-sizing.' },
    ],
    lines: 12,
    chars: 420,
    readAt: '2026-01-01T00:00:00.000Z',
  },
  headline: 'Senior Backend Engineer',
  seniority: 'senior',
  min_salary: 90000,
  currency: 'EUR',
  needs_sponsorship: false,
  countries: ['Germany'],
  skills: ['Go', 'Kubernetes', 'PostgreSQL'],
};

const fixtureJob: any = {
  id: 1,
  title: 'Senior Backend Engineer (Go)',
  company: 'Wolt - English',
  location: 'Berlin, Germany',
  description:
    'We are looking for a senior backend engineer to own the storage platform. You will work in Go on Kubernetes, own PostgreSQL schemas, and help us move large datasets to Cassandra. Experience with distributed systems and running production databases at scale matters more than any particular tool. Questions? Write to maria.silva@example.com.',
  salary_min: 80000,
  salary_max: 100000,
  currency: 'EUR',
  remote: 0,
  apply_url: 'https://example.com/jobs/1',
};

test('JSON-LD JobPosting is read with salary, location and body', () => {
  const html = `<html><head><script type="application/ld+json">
  {"@context":"https://schema.org","@graph":[{"@type":"WebPage"},{"@type":"JobPosting","title":"Staff Engineer","description":"<p>Own the platform &amp; the roadmap.</p>","datePosted":"2026-01-02","employmentType":"FULL_TIME","jobLocation":{"@type":"Place","address":{"addressLocality":"Berlin","addressCountry":"DE"}},"baseSalary":{"@type":"MonetaryAmount","currency":"EUR","value":{"@type":"QuantitativeValue","minValue":90000,"maxValue":120000,"unitText":"YEAR"}}}]}
  </script></head><body></body></html>`;
  const posting = bestJobPosting(html);
  assert.ok(posting);
  assert.equal(posting!.title, 'Staff Engineer');
  assert.equal(posting!.description, 'Own the platform & the roadmap.');
  assert.equal(posting!.salary?.min, 90000);
  assert.equal(posting!.salary?.max, 120000);
  assert.equal(posting!.salary?.currency, 'EUR');
  assert.equal(posting!.location, 'Berlin, DE');
  assert.equal(posting!.employmentType, 'FULL_TIME');
});

test('a malformed JSON-LD block does not lose the good one beside it', () => {
  const html = `<script type="application/ld+json">{oops}</script>
  <script type="application/ld+json">{"@type":"JobPosting","title":"Backend Engineer","description":"Body"}</script>`;
  const postings = jobPostingsFromHtml(html);
  assert.equal(postings.length, 1);
  assert.equal(postings[0].title, 'Backend Engineer');
});

test('a closed posting is detected from its own words', () => {
  assert.ok(expiredReason('This job is no longer accepting applications.'));
  assert.ok(expiredReason('Die Stelle wurde besetzt.'));
  assert.equal(expiredReason('Apply now — we review every application.'), null);
});

test('the follow-up cadence is one week, two weeks, one month', () => {
  const now = new Date('2026-03-01T00:00:00.000Z');
  const row = { id: 7, title: 'Engineer', company: 'Acme', state: 'applied', applied_at: '2026-02-19T00:00:00.000Z', last_touch_at: null, interview_at: null };
  const [first] = followUpsFromRows([row], now);
  assert.equal(first.step, 'first_nudge');
  assert.equal(first.overdue, true);

  const touched = followUpsFromRows([{ ...row, last_touch_at: '2026-02-27T00:00:00.000Z' }], now)[0];
  assert.equal(touched.step, 'second_nudge');
  assert.equal(touched.dueInDays, 4);

  const later = followUpsFromRows([{ ...row, applied_at: '2026-01-01T00:00:00.000Z' }], now)[0];
  assert.equal(later.step, 'final_note');
});

test('a thank-you follows an interview, not the application date', () => {
  const now = new Date('2026-03-10T00:00:00.000Z');
  const rows = [{ id: 3, title: 'Engineer', company: 'Acme', state: 'interview', applied_at: '2026-02-01T00:00:00.000Z', last_touch_at: null, interview_at: '2026-03-07T00:00:00.000Z' }];
  const [next] = followUpsFromRows(rows, now);
  assert.equal(next.step, 'thank_you');
  assert.equal(next.overdue, true);
});

test('the application email quotes the CV and admits the gaps', () => {
  const email = draftApplicationEmail(fixtureProfile, fixtureJob, { name: 'Jordan Example' });
  assert.match(email.subject, /Senior Backend Engineer/);
  assert.match(email.subject, /Jordan Example/);
  assert.match(email.body, /cutting p99 latency/);
  assert.match(email.body, /Cassandra/);
  assert.equal(email.greeting, 'Dear Wolt hiring team,');
  assert.ok(email.words > 40 && email.words < 200, `email was ${email.words} words`);
  assert.deepEqual(email.attachments, ['CV (PDF)', 'Cover letter (PDF)']);
});

test('the interview kit asks about what the CV cannot evidence', () => {
  const kit = buildInterviewKit(fixtureProfile, fixtureJob);
  assert.ok(kit.questions.length >= 8);
  assert.ok(kit.gaps.includes('Cassandra'));
  assert.ok(kit.questions.some((q) => q.kind === 'gap' && q.question.includes('Cassandra')));
  assert.ok(kit.stories.length >= 1);
  assert.ok(kit.stories[0].quote.length > 0);
  assert.ok(kit.questions.every((q) => q.question.length > 0));
  assert.equal(new Set(kit.questions.map((q) => q.question)).size, kit.questions.length);
});

test('contacts come only from the posting text', () => {
  const contacts = findContacts('Questions? Write to maria.silva@example.com or reach out to Jonas Weber.');
  assert.ok(contacts.some((c) => c.kind === 'email' && c.value === 'maria.silva@example.com'));
  assert.ok(contacts.some((c) => c.kind === 'name' && c.value === 'Jonas Weber'));
  assert.equal(findContacts('Apply through the form.').length, 0);

  const outreach = draftOutreach(fixtureProfile, fixtureJob, { name: 'Jordan Example' });
  assert.ok(outreach.linkedinNote.length <= 300);
  assert.ok(outreach.contacts.some((c) => c.kind === 'email'));
});

test('negotiation stays inside the posted band and respects the floor', () => {
  const market = [{ currency: 'EUR', n: 40, p25: 75000, median: 95000, p75: 110000, min: 60000, max: 130000 }];
  const offer = buildNegotiation(fixtureProfile, fixtureJob, market);
  assert.equal(offer.ask.currency, 'EUR');
  assert.ok(offer.ask.amount! > 90000, 'ask is above the midpoint');
  assert.ok(offer.ask.amount! <= 130000, 'ask stays in the band');
  assert.equal(offer.walkAway.amount, 90000);
  assert.equal(offer.market.length, 1);
  assert.ok(offer.script.length >= 3);
  assert.equal(guessCurrency('Berlin, Germany'), 'EUR');
  assert.equal(guessCurrency('London, United Kingdom'), 'GBP');
  assert.equal(guessCurrency('Toronto, Canada'), 'CAD');
});


// ── languages and posting translation ──────────────────────────────────────

test('interface languages are a closed set and French is the only posting translation', async () => {
  const { isTranslatable } = await import('./core/translate.ts');
  assert.equal(isTranslatable('fr'), true);
  assert.equal(isTranslatable('en'), false);
  assert.equal(isTranslatable('ar'), false);
  assert.equal(isTranslatable(null), false);
});

test('long postings are split without losing text', async () => {
  const { postingChunks } = await import('./core/translate.ts');
  const paragraphs = Array.from({ length: 30 }, (_, i) => `Paragraph ${i} ` + 'word '.repeat(80));
  const body = paragraphs.join('\n\n');
  const chunks = postingChunks(body, 6000);
  assert.ok(chunks.length > 1);
  for (const chunk of chunks) assert.ok(chunk.length <= 6000, `chunk was ${chunk.length} characters`);
  assert.equal(chunks.join('\n\n'), body);
  const unbroken = 'x'.repeat(13_000);
  const sliced = postingChunks(unbroken, 6000);
  assert.equal(sliced.join(''), unbroken);
});

test('language preferences default off, persist, and a cached translation needs no key', async () => {
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { createHash } = await import('node:crypto');
  const dir = mkdtempSync(join(tmpdir(), 'sift-i18n-'));
  const previous = process.env.DB_PATH;
  process.env.DB_PATH = join(dir, 'test.db');
  try {
    const { getDb } = await import('./db.ts');
    const { loadProfile, saveProfile } = await import('./core/profile.ts');
    const { translateJob } = await import('./core/translate.ts');
    const db = getDb();
    const { randomUUID } = await import('node:crypto');
    const email = `lang-${randomUUID()}@example.com`;
    const user = db.prepare("INSERT INTO users (email, name, password_hash, role, created_at) VALUES (?,?,?,?,?)")
      .run(email, 'Lang Test', 'x', 'member', new Date().toISOString());
    const userId = Number(user.lastInsertRowid);
    const defaults = loadProfile(userId);
    assert.equal(defaults.ui_lang, 'en');
    assert.equal(defaults.translate_jobs, false);
    const saved = saveProfile(userId, { ui_lang: 'fr', translate_jobs: true });
    assert.equal(saved.ui_lang, 'fr');
    assert.equal(saved.translate_jobs, true);
    assert.equal(saved.cv_facts, null);
    assert.equal(loadProfile(userId).translate_jobs, true);
    assert.equal(loadProfile(userId).cv_facts, null);
    // A profile saved without a CV must not leave a truthy empty facts object,
    // or /api/me would read .skills.length from it and fail.
    db.prepare('UPDATE profiles SET cv_facts = ? WHERE user_id = ?').run('{}', userId);
    assert.equal(loadProfile(userId).cv_facts, null);
    const now = new Date().toISOString();
    const identity = `i18n-job-${randomUUID()}`;
    const inserted = db.prepare("INSERT INTO jobs (identity, fingerprint, title, company, company_norm, description, first_seen_at, last_seen_at, canonical_url, source) VALUES (?,?,?,?,?,?,?,?,?,?)")
      .run(identity, identity, 'Senior Backend Engineer', 'Example Co', 'example', 'We build things.', now, now, `https://example.com/jobs/${identity}`, 'test');
    const jobId = Number(inserted.lastInsertRowid);
    const job = { id: jobId, title: 'Senior Backend Engineer', description: 'We build things.' };
    const noKey = await translateJob(job, 'fr', userId);
    assert.equal(noKey.translated, false);
    assert.equal(noKey.reason, 'no_key');
    const hash = createHash('sha256').update(job.title).update('\0').update(job.description).digest('hex').slice(0, 40);
    db.prepare('INSERT INTO job_translations (job_id, lang, source_hash, title, description, translated, provider, created_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(jobId, 'fr', hash, 'Ingénieur backend senior', 'Nous construisons des choses.', 1, 'test-model', now);
    const cached = await translateJob(job, 'fr', userId);
    assert.equal(cached.translated, true);
    assert.equal(cached.title, 'Ingénieur backend senior');
    assert.equal(cached.provider, 'test-model');
    db.prepare('DELETE FROM job_translations WHERE job_id = ?').run(jobId);
    db.prepare('DELETE FROM jobs WHERE id = ?').run(jobId);
    db.prepare('DELETE FROM profiles WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM users WHERE id = ?').run(userId);
  } finally {
    if (previous === undefined) delete process.env.DB_PATH; else process.env.DB_PATH = previous;
    rmSync(dir, { recursive: true, force: true });
  }
});

// ── source lanes ────────────────────────────────────────────────────────────

test('the internship list keeps only live, visible postings', async () => {
  const { mapSimplifyListing } = await import('./providers/internships.ts');
  const base = { company_name: 'Veeva', category: 'Software Engineering', terms: ['Summer 2027'], date_posted: 1775478019 };
  const rows = [
    { ...base, id: '1', title: 'Intern Software Engineer', url: 'https://careers.veeva.com/job/1', locations: ['Pleasanton, CA'], active: true, is_visible: true },
    { ...base, id: '2', title: 'Closed Intern', url: 'https://example.com/2', active: false },
    { ...base, id: '3', title: 'Hidden Intern', url: 'https://example.com/3', active: true, is_visible: false },
    { ...base, id: '4', title: 'No URL Intern', active: true },
  ];
  const mapped = rows.map((row) => mapSimplifyListing(row)).filter((x): x is NonNullable<typeof x> => x !== null);
  assert.equal(mapped.length, 1);
  assert.equal(mapped[0].provider, 'simplify2027');
  assert.equal(mapped[0].company, 'Veeva');
  assert.equal(mapped[0].employmentType, 'Internship');
  assert.equal(mapped[0].location, 'Pleasanton, CA');
  assert.equal(mapped[0].postedAt, new Date(1775478019 * 1000).toISOString());
});


test('volunteer rows keep the organisation and drop unusable ones', async () => {
  const { mapVolunteer } = await import('./providers/volunteer.ts');
  const rows = [
    { id: 1, title: 'Community Gardener', url: 'https://volunteerconnector.org/1', description: '<p>Plant things</p>', organization: { name: 'Green Co' }, remote_or_online: true },
    { id: 2, title: '', url: 'https://volunteerconnector.org/2' },
    { id: 3, title: 'No URL' },
  ];
  const mapped = rows.map(mapVolunteer).filter((x): x is NonNullable<typeof x> => x !== null);
  assert.equal(mapped.length, 1);
  assert.equal(mapped[0].company, 'Green Co');
  assert.equal(mapped[0].employmentType, 'Volunteer');
  assert.equal(mapped[0].description, 'Plant things');
  assert.equal(mapped[0].remote, true);
  assert.equal(mapped[0].location, 'Canada');
});

test('wordpress feed items become remote postings', async () => {
  const { mapWordpressItem } = await import('./providers/feeds.ts');
  const job = mapWordpressItem({ title: 'Theme Developer', link: 'https://jobs.wordpress.net/job/1', description: '<p>Build themes</p>', date: '2026-11-30T10:00:00Z', author: 'Acme' });
  assert.equal(job.provider, 'wordpressjobs');
  assert.equal(job.title, 'Theme Developer');
  assert.equal(job.company, 'Acme');
  assert.equal(job.description, 'Build themes');
  assert.equal(job.remote, true);
});


test('a volunteering role keeps its own employment type', async () => {
  const { detectEmployment } = await import('./core/normalize.ts');
  assert.equal(detectEmployment('Accounting Manager', 'Volunteer'), 'volunteer');
  assert.equal(detectEmployment('Volunteer Coordinator', 'Full-time'), 'full_time');
});


test('the new-grad list keeps its own provider and lets the title set the type', async () => {
  const { mapSimplifyListing } = await import('./providers/internships.ts');
  const row = { id: 'g1', title: 'Junior Backend Engineer', company_name: 'Acme', url: 'https://acme.test/jobs/1', locations: ['Remote'], active: true, is_visible: true, date_posted: 1775478019 };
  const job = mapSimplifyListing(row, 'simplifynewgrad', null);
  assert.ok(job);
  assert.equal(job.provider, 'simplifynewgrad');
  assert.equal(job.employmentType, null);
});


test('a deadline is read only when the sentence names one', async () => {
  const { parseDeadline, levelFrom } = await import('./core/opportunities.ts');
  assert.equal(parseDeadline('Application Deadline: March 15, 2027. Applications are open.'), '2027-03-15');
  assert.equal(parseDeadline('Deadline: 9 February 2027'), '2027-02-09');
  assert.equal(parseDeadline('Deadline: 2027-03-15'), '2027-03-15');
  assert.equal(parseDeadline('The 2027 intake begins in September 2027.'), null);
  assert.equal(levelFrom('Fully funded PhD fellowship in economics'), 'PhD');
});

test('a scholarship row drops tracking and keeps its deadline', async () => {
  const { mapOpportunity } = await import('./core/opportunities.ts');
  const row = mapOpportunity(
    { id: 'x', label: 'X', url: 'https://example.org/feed' },
    {
      title: 'Fully Funded Master Scholarship in Canada',
      link: 'https://example.org/scholarship?utm_source=rss',
      description: '<p>Deadline: April 30, 2027</p>',
      date: 'Wed, 02 Dec 2026 08:30:00 +0000',
    },
  );
  assert.ok(row);
  assert.equal(row.deadline, '2027-04-30');
  assert.equal(row.level, 'Master');
  assert.ok(!String(row.identity).includes('utm'));
});

// -- page views ---------------------------------------------------------------

test('only a browser opening a page is counted as a page view', () => {
 const browser = {
 method: 'GET',
 path: '/jobs',
 accepts: 'text/html,application/xhtml+xml',
 fetchMode: 'navigate',
 fetchDest: 'document',
 userAgent: 'Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/131 Safari/537.36',
 };
 assert.equal(looksLikeAPageView(browser), true);
 // An API call is not a page.
 assert.equal(looksLikeAPageView({ ...browser, path: '/api/me', accepts: 'application/json' }), false);
 // A subresource is not a page.
 assert.equal(looksLikeAPageView({ ...browser, path: '/assets/index.js', fetchDest: 'script' }), false);
 // A prefetch is not a read.
 assert.equal(looksLikeAPageView({ ...browser, purpose: 'prefetch' }), false);
 // A crawler and a script announce themselves; neither is a reader.
 assert.equal(looksLikeAPageView({ ...browser, userAgent: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' }), false);
 assert.equal(looksLikeAPageView({ ...browser, userAgent: 'curl/8.4.0' }), false);
 assert.equal(looksLikeAPageView({ ...browser, userAgent: '' }), false);
 // POST is never a page view.
 assert.equal(looksLikeAPageView({ ...browser, method: 'POST' }), false);
});

test('paths are grouped into page kinds, public and signed-in read differently', () => {
 assert.equal(classifyPath('/', false), 'landing');
 assert.equal(classifyPath('/jobs', false), 'public-jobs');
 assert.equal(classifyPath('/jobs', true), 'feed');
 assert.equal(classifyPath('/jobs/4021', false), 'public-posting');
 assert.equal(classifyPath('/jobs/4021', true), 'posting');
 assert.equal(classifyPath('/settings', true), 'settings');
 assert.equal(classifyPath('/analytics', true), 'analytics');
 assert.equal(classifyPath('/today', true), 'desk');
});

test('the app beacon counts a page open, and a reader who opts out is never counted', () => {
 const beacon = { method: 'POST', path: '/feed', userAgent: 'Mozilla/5.0 (X11) Firefox/133.0' };
 assert.equal(looksLikeAPageView(beacon, { beacon: true }), true);
 // A beacon is only a page open when the route is one.
 assert.equal(looksLikeAPageView({ ...beacon, path: '/api/jobs' }, { beacon: true }), false);
 assert.equal(looksLikeAPageView({ ...beacon, path: 'feed' }, { beacon: true }), false);
 assert.equal(looksLikeAPageView({ ...beacon, method: 'GET' }, { beacon: true }), false);
 // A crawler does not become a reader by sending a JSON beacon.
 assert.equal(looksLikeAPageView({ ...beacon, userAgent: 'Googlebot/2.1' }, { beacon: true }), false);
 // Asking not to be measured is honoured on both halves of the count.
 assert.equal(looksLikeAPageView({ ...beacon, dnt: '1' }, { beacon: true }), false);
 assert.equal(looksLikeAPageView({ ...beacon, gpc: '1' }, { beacon: true }), false);
 assert.equal(looksLikeAPageView({ method: 'GET', path: '/jobs', accepts: 'text/html', fetchMode: 'navigate', fetchDest: 'document', userAgent: 'Mozilla/5.0 (X11) Firefox/133.0', dnt: '1' }), false);
});

test('a client-supplied route is clamped, and a posting is stored as one page', () => {
 assert.equal(cleanRoute('/jobs?a=b#top'), '/jobs');
 assert.equal(cleanRoute('javascript:alert(1)'), '/');
 assert.equal(cleanRoute(null), '/');
 assert.equal(cleanRoute('/x'.repeat(400)).length, 160);
 // The API is not a page: a script cannot file its own endpoint as read.
 assert.equal(cleanRoute('/api/jobs'), '/');
 assert.equal(cleanRoute('/api'), '/');
 assert.equal(cleanRoute('/apis'), '/apis');
 assert.equal(groupRoute('/jobs/42'), '/jobs/:id');
 assert.equal(groupRoute('/jobs'), '/jobs');
});

test('the visitor estimate stays within a few percent of the truth', () => {
 const day = new DailyEstimate('2026-12-05');
 for (let i = 0; i < 500; i++) day.add('203.0.113.' + i);
 // The same address twice is the same visitor.
 assert.equal(day.add('203.0.113.7'), false);
 const estimate = day.estimate();
 assert.ok(Math.abs(estimate - 500) < 40, 'expected about 500, got ' + estimate);
 // A day with nothing on it reads zero, not one.
 assert.equal(new DailyEstimate('2026-12-06').estimate(), 0);
});

test('an estimate is rebuilt from its bitmap, so a restart does not reset today', () => {
 const first = new DailyEstimate('2026-12-07');
 for (let i = 0; i < 200; i++) first.add('198.51.100.' + i);
 const restored = DailyEstimate.fromBuffer('2026-12-07', first.toBuffer());
 restored.restoreSeen(first.seen);
 assert.equal(restored.seen, 200);
 assert.equal(restored.add('198.51.100.3'), false);
 assert.ok(Math.abs(restored.estimate() - 200) < 20);
});

test('a stored page view holds no address, and a CSV cell cannot become a formula', () => {
 const db = new DatabaseSync(':memory:');
 db.exec('CREATE TABLE page_views (day TEXT NOT NULL, hour INTEGER NOT NULL, route TEXT NOT NULL, kind TEXT NOT NULL, views INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, hour, route, kind))');
 const bump = db.prepare('INSERT INTO page_views(day, hour, route, kind, views) VALUES(?,?,?,?,1) ON CONFLICT(day, hour, route, kind) DO UPDATE SET views = views + 1');
 bump.run('2026-12-05', 9, '/jobs', 'public-jobs');
 bump.run('2026-12-05', 9, '/jobs', 'public-jobs');
 const columns = (db.prepare('PRAGMA table_info(page_views)').all() as any[]).map((c) => String(c.name)).sort();
 assert.deepEqual(columns, ['day', 'hour', 'kind', 'route', 'views']);
 assert.equal((db.prepare('SELECT views FROM page_views').get() as any).views, 2);
 // A route that starts with '=' must not turn into a spreadsheet formula.
 assert.equal(csvCell('=cmd|calc'), "'=cmd|calc");
 assert.equal(csvCell('a,b'), '"a,b"');
 assert.equal(csvCell('/jobs'), '/jobs');
 db.close();
});


// ── the deck ─────────────────────────────────────────────────────────────────

/** A card shaped like /api/public/deck returns them. */
function card(id: number, patch: Partial<Card> = {}): Card {
  return {
    id, title: 'Backend Engineer', company: 'Acme', location: 'Berlin, Germany', country: 'DE',
    remote: 0, seniority: 'senior', salary_min: 60000, salary_max: 85000, currency: 'EUR',
    posted_at: null, first_seen_at: new Date().toISOString(), source: 'acme_board',
    liveness: 'open', ...patch,
  };
}
/** localStorage, enough of it for the deck's one key. */
function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
    data,
  };
}

test('a salary band is read from the top of the range, and junk is not a salary', () => {
  assert.equal(salaryBand(60000, 90000), 'salary-80-120k');
  assert.equal(salaryBand(45000, null), 'salary-30-50k');
  assert.equal(salaryBand(null, 120000), 'salary-120k-plus');
  // The crawler sometimes files a visit count where money belongs.
  assert.equal(salaryBand(0, 2), 'salary-unstated');
  assert.equal(salaryBand(0, 0), 'salary-unstated');
});

test('a card carries the things a reader decides on, and the title words are pair first', () => {
  const keys = facetsOf(card(1, { title: 'Senior Product Manager' })).map((f) => f.key);
  assert.ok(keys.includes('country:DE'));
  assert.ok(keys.includes('onsite'));
  assert.ok(keys.includes('level:senior'));
  assert.ok(keys.includes('salary-80-120k'));
  assert.ok(keys.includes('company:acme'));
  assert.ok(keys.includes('source:acme_board'));
  assert.ok(keys.indexOf('word:product manager') < keys.indexOf('word:senior'));
  // A posting with nothing but a title still yields the one thing it says.
  assert.deepEqual(facetsOf({ id: 2, title: 'Driver', company: '' }).map((f) => f.key), ['onsite', 'salary-unstated', 'word:driver']);
});

test('liking teaches the deck, and it explains a card from the numbers that rank it', () => {
  let deck = EMPTY_DECK;
  for (let i = 1; i <= 6; i += 1) deck = recordSwipe(deck, card(i, { remote: 1 }), 'kept');
  const germanRemote = card(50, { remote: 1 });
  const frenchOnsite = card(51, { remote: 0, country: 'FR' });
  assert.ok(affinity(deck, germanRemote) > affinity(deck, frenchOnsite), 'a liked shape must outrank an unseen one');
  const why = reasons(deck, germanRemote);
  assert.ok(why.length > 0 && why[0].value > 0);
  assert.ok(why.some((r) => r.key === 'remote' && r.kept === 6));
  assert.equal(deck.keptCount, 6);
});

test('passing registers an aversion, never a negative count', () => {
  let deck = EMPTY_DECK;
  for (let i = 1; i <= 4; i += 1) deck = recordSwipe(deck, card(i, { country: 'GB' }), 'passed', 1000 + i);
  const gb = affinity(deck, card(60, { country: 'GB' }));
  const de = affinity(deck, card(61, { country: 'DE' }));
  assert.ok(gb < 0 && de > gb);
  assert.equal(deck.passedCount, 4);
  // Undo gives the vote back exactly.
  const back = undo(deck);
  assert.equal(back.cardId, 4);
  assert.equal(back.state.passedCount, 3);
  assert.equal(back.state.passed['country:GB'], 3);
  assert.equal(back.state.swipes['4'], undefined);
});

test('a card is never dealt twice, and a fresh deck keeps the order it was given', () => {
  const cards = [card(1), card(2), card(3), card(4)];
  const fresh = deal(cards, EMPTY_DECK, {}, 3);
  assert.deepEqual(fresh.map((c) => c.id), [1, 2, 3]);
  let deck = EMPTY_DECK;
  deck = recordSwipe(deck, cards[0], 'kept');
  const seen = Object.fromEntries(Object.entries(deck.swipes));
  const again = deal(cards, deck, seen, 4);
  assert.ok(!again.some((c) => c.id === 1), 'a swiped card must not come back');
});

test('a swipe survives a reload, and swallowing a belief leaves the swipes alone', () => {
  const store = memoryStorage();
  (globalThis as any).localStorage = store;
  let deck = EMPTY_DECK;
  deck = recordSwipe(deck, card(7, { remote: 1 }), 'kept', 1000);
  deck = recordSwipe(deck, card(8, { country: 'GB' }), 'passed', 2000);
  saveDeck(deck);
  const reloaded = loadDeck();
  assert.equal(reloaded.keptCount, 1);
  assert.equal(reloaded.passedCount, 1);
  assert.deepEqual(reloaded.saved, [7]);
  assert.equal(reloaded.kept['remote'], 1);
  const forgotten = unlearn(reloaded, 'remote');
  assert.equal(forgotten.kept['remote'], undefined);
  assert.equal(forgotten.swipes['7'].verdict, 'kept');
  assert.equal(learned(forgotten).some((row) => row.key === 'remote'), false);
  // Flipping a card withdraws the old vote instead of adding a second one.
  const flipped = recordSwipe(reloaded, card(7, { remote: 1 }), 'passed', 3000);
  assert.deepEqual(flipped.saved, []);
  assert.equal(flipped.keptCount, 0);
  assert.equal(flipped.kept['remote'], undefined);
  // Garbage in storage must not break the page.
  store.setItem('sift:deck:v1', '{not json');
  assert.deepEqual(loadDeck(), EMPTY_DECK);
  delete (globalThis as any).localStorage;
});
// ── deck filters ────────────────────────────────────────────────────────────

test('a country filter keeps only that country, and remote is its own answer', () => {
  const cards = [
    card(1, { country: 'DE' }),
    card(2, { country: 'us' }),
    card(3, { country: 'US', remote: 1 }),
    card(4, { country: null, remote: 1 }),
  ];
  assert.deepEqual(applyFilters(cards, { where: 'us', level: 'any', fresh: 'week' }).map((c) => c.id), [2, 3]);
  // Remote is not a country: it must not be treated as ISO "RE".
  assert.deepEqual(applyFilters(cards, { where: 'remote', level: 'any', fresh: 'week' }).map((c) => c.id), [3, 4]);
  assert.equal(applyFilters(cards, NO_FILTERS).length, 4);
});

test('level is read from the title, and junior means no more senior than that', () => {
  assert.equal(levelOf('Senior Backend Engineer'), 'senior');
  assert.equal(levelOf('Sr. Data Analyst'), 'senior');
  assert.equal(levelOf('Junior Designer'), 'junior');
  assert.equal(levelOf('Design Intern'), 'junior');
  assert.equal(levelOf('Backend Engineer'), 'mid');
  const cards = [
    card(1, { title: 'Backend Intern' }),
    card(2, { title: 'Backend Engineer' }),
    card(3, { title: 'Staff Backend Engineer' }),
  ];
  assert.deepEqual(applyFilters(cards, { where: '', level: 'junior', fresh: 'week' }).map((c) => c.id), [1]);
  assert.deepEqual(applyFilters(cards, { where: '', level: 'mid', fresh: 'week' }).map((c) => c.id), [1, 2]);
  assert.equal(applyFilters(cards, { where: '', level: 'senior', fresh: 'week' }).length, 3);
});

test('freshness uses the posting date, falls back to first seen, and drops undated cards', () => {
  const now = Date.now();
  const ago = (days: number) => new Date(now - days * 86_400_000).toISOString();
  const cards = [
    card(1, { posted_at: ago(2) }),
    card(2, { posted_at: ago(20) }),
    card(3, { posted_at: null, first_seen_at: ago(5) }),
    card(4, { posted_at: null, first_seen_at: null }),
  ];
  assert.deepEqual(applyFilters(cards, NO_FILTERS).map((c) => c.id), [1, 3]);
  assert.deepEqual(applyFilters(cards, { where: '', level: 'any', fresh: '3days' }).map((c) => c.id), [1]);
  assert.deepEqual(applyFilters(cards, { where: '', level: 'any', fresh: 'day' }), []);
});

test('the country picker lists real codes, most common first', () => {
  const places = countriesIn([
    card(1, { country: 'DE' }), card(2, { country: 'de' }), card(3, { country: 'US' }),
    card(4, { country: null }), card(5, { country: 'remote' }),
  ]);
  assert.deepEqual(places, [{ code: 'de', count: 2 }, { code: 'us', count: 1 }]);
});

test('filters are remembered per device, and a broken value does not throw', () => {
  const store = memoryStorage();
  saveFilters({ where: 'fr', level: 'mid', fresh: 'week' }, store);
  assert.deepEqual(loadFilters(store), { where: 'fr', level: 'mid', fresh: 'week' });
  store.setItem('sift:deck-filters:v1', '{"where":"fr","level":"wizard","fresh":"fortnight"}');
  assert.deepEqual(loadFilters(store), { where: 'fr', level: 'any', fresh: 'week' });
  store.setItem('sift:deck-filters:v1', 'not json');
  assert.deepEqual(loadFilters(store), NO_FILTERS);
  assert.equal(activeCount({ where: '', level: 'any', fresh: 'week' }), 0);
  assert.equal(activeCount({ where: 'us', level: 'mid', fresh: 'week' }), 2);
});
// ── outbound guard ──────────────────────────────────────────────────────────

test('members cannot reach this machine, its network or the metadata service', () => {
  for (const ip of ['127.0.0.1', '10.0.0.5', '172.20.1.1', '192.168.1.1', '100.100.1.1', '169.254.169.254', '0.0.0.0', '::1', '::', 'fd7a:115c:a1e0::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:169.254.169.254', 'not-an-ip']) {
    assert.equal(blockedAddress(ip), true, ip);
  }
  for (const ip of ['8.8.8.8', '1.1.1.1', '100.128.0.1', '172.32.0.1', '2606:4700::1111']) {
    assert.equal(blockedAddress(ip), false, ip);
  }
});

test('the owner may use a local model, but never the metadata service', () => {
  assert.equal(blockedAddress('127.0.0.1', true), false);
  assert.equal(blockedAddress('::1', true), false);
  assert.equal(blockedAddress('169.254.169.254', true), true);
});

test('a refused address is refused by name as well as by number', async () => {
  for (const url of ['http://127.0.0.1:1/', 'http://[::1]:1/', 'http://localhost:1/', 'http://2130706433:1/', 'file:///etc/passwd']) {
    await assert.rejects(() => safeFetch(url), BlockedAddressError, url);
  }
});

test('a redirect is checked like the first address', async () => {
  const server = createServer((_req, res) => res.writeHead(302, { location: 'http://169.254.169.254/latest' }).end());
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as { port: number };
  try {
    await assert.rejects(() => safeFetch(`http://127.0.0.1:${port}/`, { allowPrivate: true }), BlockedAddressError);
  } finally {
    server.close();
  }
});

// ── reader threads ──────────────────────────────────────────────────────────

test('a slow read leaves the serving thread free, and two readers do not queue', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sift-reads-'));
  const file = join(dir, 'sift.db');
  new DatabaseSync(file).exec('PRAGMA journal_mode = WAL; CREATE TABLE t (n INTEGER); INSERT INTO t VALUES (7)');
  // A reader thread copies the environment when it starts.
  const before = process.env.DB_PATH;
  process.env.DB_PATH = file;
  try {
    const { readAll, readGet } = await import('./core/reads.ts');
    let ticks = 0;
    const timer = setInterval(() => ticks++, 10);
    let slowDone = false;
    const slow = readGet<{ n: number }>(
      'WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c WHERE x < 3000000) SELECT COUNT(*) AS n FROM c'
    ).then((row) => ((slowDone = true), row));
    const quick = await readAll<{ n: number }>('SELECT n FROM t');
    assert.equal(quick[0].n, 7);
    assert.equal(slowDone, false, 'the quick read waited for the slow one');
    assert.equal((await slow)?.n, 3000000);
    clearInterval(timer);
    assert.ok(ticks > 3, `the main thread only ticked ${ticks} times`);
    await assert.rejects(() => readAll('SELECT x FROM missing_table'), /no such table/);
    await assert.rejects(() => readAll('DELETE FROM t'), /readonly/);
  } finally {
    if (before === undefined) delete process.env.DB_PATH;
    else process.env.DB_PATH = before;
  }
});

// ── posting dates ───────────────────────────────────────────────────────────

test('Swedish wall-clock dates become UTC, in winter and in summer', () => {
  assert.equal(stockholmTime('2026-12-13T14:28:25'), '2026-12-13T13:28:25.000Z');
  assert.equal(stockholmTime('2026-07-01T14:00:00'), '2026-07-01T12:00:00.000Z');
  assert.equal(stockholmTime('2026-07-01T14:00:00Z'), '2026-07-01T14:00:00.000Z');
  assert.equal(stockholmTime(null), null);
});

test('a posting cannot be dated in the future', () => {
  const at = (postedAt: string) =>
    prepare({ provider: 'x', externalId: '1', title: 'Engineer', company: 'Acme', location: '', url: 'https://acme.test/1', postedAt }).posted_at!;
  assert.ok(at('2027-06-01T00:00:00Z') <= new Date().toISOString());
  assert.equal(at('2026-01-02T00:00:00Z'), '2026-01-02T00:00:00.000Z');
});

test('Greenhouse dates a posting by when it was published, not last edited', async () => {
  const real = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ jobs: [{ id: 1, title: 'Engineer', first_published: '2026-01-02T00:00:00Z', updated_at: '2026-12-01T00:00:00Z' }] }))) as any;
  try {
    const rows = await greenhouse.fetch({ company: { token: 'acme', name: 'Acme' }, limit: 5 } as any);
    assert.equal(rows[0].postedAt, '2026-01-02T00:00:00.000Z');
  } finally {
    globalThis.fetch = real;
  }
});

test("a date months earlier is stored at once, a few minutes is left for the daily write", () => {
  const db = getDb();
  const company = "Redate " + Math.random().toString(36).slice(2);
  const send = (postedAt: string) =>
    upsertMany(
      [{ provider: "greenhouse", externalId: company, title: "Platform Engineer", company, location: "Berlin, Germany",
         url: "https://acme.test/" + encodeURIComponent(company), description: "Build and run the platform. ".repeat(20), postedAt }],
      "greenhouse"
    );
  const stored = () => (db.prepare("SELECT posted_at FROM jobs WHERE company = ?").get(company) as any).posted_at;
  send("2026-12-10T00:00:00Z");
  send("2026-12-09T23:55:00Z");
  assert.equal(stored(), "2026-12-10T00:00:00.000Z");
  send("2026-03-01T00:00:00Z");
  assert.equal(stored(), "2026-03-01T00:00:00.000Z");
  send("2026-12-12T00:00:00Z");
  assert.equal(stored(), "2026-03-01T00:00:00.000Z");
});

// ── card facts ──────────────────────────────────────────────────────────────

const AD = [
  'About us', 'Acme is a leading company that partners with teams across the nation.', '',
  "What you'll do", '• Build and run payment services in a small team.', '',
  'Requirements', '• 5+ years of professional experience with TypeScript, PostgreSQL, AWS and Docker.',
].join('\n');

test('a card line comes from the duties section, never from the company introduction', () => {
  assert.equal(dutyLine(AD), 'Build and run payment services in a small team.');
  assert.equal(dutyLine('Responsibilities\nAs a marketing manager here, you will:\n• Own the launch calendar for every product.'), 'Own the launch calendar for every product.');
  assert.equal(dutyLine('About us\nAcme is a leading company that partners with teams across the nation.'), null);
  assert.equal(dutyLine('The role is based in Berlin and reports to the head of the whole department.\nMore text follows here.'), null);
  assert.equal(dutyLine('Deine Aufgaben:\n- Du baust und betreibst unsere Plattform mit dem Team.'), 'Du baust und betreibst unsere Plattform mit dem Team.');
  assert.ok(dutyLine('Responsibilities\n' + 'Coordinate the warehouse '.repeat(10))!.length <= 100);
});

test('at most three skills, and years only when they are about experience', () => {
  assert.deepEqual(skillsIn(AD), ['TypeScript', 'PostgreSQL', 'AWS']);
  assert.deepEqual(skillsIn('You excel at teamwork and react to change.'), []);
  assert.equal(yearsIn(AD), 5);
  assert.equal(yearsIn('We were founded 12 years ago.'), null);
});

test('a deal shows a role once and does not let one source fill it', () => {
  const row = (id: number, source: string, title = 'Role ' + id) => ({ id, source, title, company_norm: 'acme' });
  assert.deepEqual(pickDeal([row(1, 'a', 'Cook'), row(2, 'b', 'Cook'), row(3, 'b')], 10, 5), [1, 3]);
  const busy = [1, 2, 3, 4, 5, 6].map((n) => row(n, 'a'));
  assert.deepEqual(pickDeal([...busy, row(7, 'b')], 4, 2), [1, 2, 7]);
});

test('Greenhouse pay is read in whole units, for the posting country', () => {
  const ranges = [
    { min_cents: 11520000, max_cents: 19440000, currency_type: 'USD', title: 'United States Salary Range' },
    { min_cents: 6000000, max_cents: 9000000, currency_type: 'GBP', title: 'United Kingdom Salary Range' },
  ];
  assert.deepEqual(greenhousePay(ranges, 'Remote, United Kingdom'), { salaryMin: 60000, salaryMax: 90000, currency: 'GBP', payStated: true });
  assert.equal(greenhousePay(ranges, 'Austin, TX').salaryMin, 115200);
  assert.deepEqual(greenhousePay([{ min_cents: 2500, max_cents: 3500, currency_type: 'USD' }], 'Austin, TX'), {});
});

test('monthly and hourly pay is stored as a yearly figure', () => {
  assert.deepEqual(yearlyPay('3800', '5800', 'month'), { salaryMin: 45600, salaryMax: 69600, payStated: true });
  assert.equal(yearlyPay(null, '18.50', 'hour').salaryMax, 38480);
  assert.equal(yearlyPay(88000, 150000, 'per-year-salary').salaryMax, 150000);
  assert.deepEqual(yearlyPay(null, null, 'month'), { salaryMin: null, salaryMax: null, payStated: false });
});

test('a role already answered is not dealt again under another id', () => {
  const state = recordSwipe(EMPTY_DECK, card(1), 'passed');
  assert.deepEqual(deal([card(2), card(3, { title: 'Data Engineer' })], state, state.swipes, 5).map((c) => c.id), [3]);
});

// ── never the same job twice ────────────────────────────────────────────────

const rand = () => Math.random().toString(36).slice(2);
const listing = (source: string, company: string, patch: Record<string, unknown> = {}) => ({
  provider: source, externalId: rand(), title: 'Platform Engineer', company, location: 'Berlin, Germany',
  url: `https://${source}.test/${rand()}`, description: '', postedAt: '2026-12-10T00:00:00Z', ...patch,
});
const rowsOf = (company: string) =>
  getDb().prepare('SELECT id, source, posted_at FROM jobs WHERE company = ? ORDER BY id').all(company) as any[];

test('a remote listing on a second board folds into the city posting; one board never merges its own', () => {
  const company = 'Fold ' + rand();
  upsertMany([listing('greenhouse', company)], 'greenhouse');
  upsertMany([listing('remotive', company, { location: 'Remote', postedAt: '2026-12-08T00:00:00Z' })], 'remotive');
  assert.equal(rowsOf(company).length, 1);
  assert.equal(rowsOf(company)[0].posted_at, '2026-12-08T00:00:00.000Z');

  const other = 'Keep ' + rand();
  upsertMany([listing('greenhouse', other), listing('greenhouse', other, { location: 'Remote' })], 'greenhouse');
  assert.equal(rowsOf(other).length, 2);
});

test('an apply link to the employer posting merges, whichever arrives first', () => {
  for (const aggregatorFirst of [false, true]) {
    const company = 'Link ' + rand();
    const direct = listing('greenhouse', company);
    // A different company name and city: only the link can tell them apart.
    const copy = listing('arbeitnow', company + ' Talent Partners', { location: 'Hamburg', applyUrl: direct.url });
    const order = aggregatorFirst ? [copy, direct] : [direct, copy];
    for (const item of order) upsertMany([item], item.provider);
    const ids = getDb().prepare('SELECT DISTINCT job_id FROM job_sources WHERE url IN (?, ?)').all(direct.url, copy.url);
    assert.equal(ids.length, 1, aggregatorFirst ? 'aggregator first' : 'employer first');
  }
});

test('the clean-up keeps the employer copy, the earliest date, and the old id', async () => {
  const db = getDb();
  const company = 'Clean ' + rand();
  const add = (source: string, location: string, posted: string) =>
    Number(db.prepare(
      `INSERT INTO jobs (identity, fingerprint, title, company, company_norm, location, remote, description, posted_at,
                         first_seen_at, last_seen_at, canonical_url, apply_url, source, quality)
       VALUES (?,?,'Cook',?,?,?,0,'',?,?,?,?,?,?,50)`
    ).run(rand(), rand(), company, company.toLowerCase(), location, posted, posted, posted, 'https://x.test/' + rand(), 'https://x.test/' + rand(), source).lastInsertRowid);
  const copy = add('remotive', 'Remote', '2026-11-20T00:00:00.000Z');
  const direct = add('greenhouse', 'Berlin', '2026-12-01T00:00:00.000Z');
  const dry = await dedupeCorpus({ dbPath: DB_PATH, dryRun: true });
  assert.ok(dry.merged >= 1);
  assert.equal(rowsOf(company).length, 2);
  await dedupeCorpus({ dbPath: DB_PATH });
  assert.deepEqual(rowsOf(company).map((r) => [r.id, r.posted_at]), [[direct, '2026-11-20T00:00:00.000Z']]);
  assert.equal((db.prepare('SELECT job_id FROM job_merges WHERE old_id = ?').get(copy) as any).job_id, direct);
});

// ── more sources ────────────────────────────────────────────────────────────

test('DevITjobs rows keep their stated pay and drop an unsafe apply link', () => {
  const job = devItJob({ _id: '1', name: 'Engineer', company: 'Acme', actualCity: 'Leeds', jobUrl: 'Acme-Engineer', redirectJobUrl: 'javascript:x', activeFrom: '2026-12-12T00:00:00.000+01:00', annualSalaryFrom: 40000, annualSalaryTo: 55000, technologies: ['Java'], workplace: 'hybrid' });
  assert.equal(job.location, 'Leeds, United Kingdom');
  assert.equal(job.salaryMax, 55000);
  assert.equal(job.applyUrl, null);
  assert.equal(job.url, 'https://devitjobs.uk/jobs/Acme-Engineer');
});

test('the open board lists add only boards with roles and a sane token', () => {
  const csv = 'provider,token,open_postings,board_url,api_url\nashby,acme,4,https://jobs.ashbyhq.com/acme,x\nashby,Acme,4,https://a,x\nashby,empty,0,https://b,x\nashby,../etc,4,https://c,x\nworkday,w,4,https://d,x\nteamtailor,nice-co,2,javascript:x,x\n';
  const boards = openBoards(csv, new Map([['ashby:acme', 'Acme Robotics']]));
  assert.deepEqual(boards.map((b) => [b.ats, b.token, b.name, b.careersUrl]), [
    ['ashby', 'acme', 'Acme Robotics', 'https://jobs.ashbyhq.com/acme'],
    ['teamtailor', 'nice-co', 'Nice Co', null],
  ]);
});

test('visa wording is read as yes, no, or nothing', async () => {
  const { visaOf } = await import('./core/cardfacts.ts');
  assert.equal(visaOf('We offer visa sponsorship and relocation help.'), 'yes');
  assert.equal(visaOf('Visa support is available for the right person.'), 'yes');
  assert.equal(visaOf('Relocation and visa assistance.'), 'yes');
  assert.equal(visaOf('We are unable to sponsor visas for this role.'), 'no');
  assert.equal(visaOf('Visa sponsorship is not available.'), 'no');
  assert.equal(visaOf('You must have the right to work in the UK without sponsorship.'), 'no');
  assert.equal(visaOf('We sponsor local meetups and conferences.'), null);
  assert.equal(visaOf('You will support Visa card payments.'), null);
  assert.equal(visaOf('Great team, free lunch.'), null);
  assert.equal(visaOf('Will you now or in the future require sponsorship for employment visa status (e.g., H-1B)?'), null);
  assert.equal(visaOf('Visa sponsorship: No'), 'no');
  assert.equal(visaOf('You must be eligible to work in the US without sponsorship.'), 'no');
  assert.equal(visaOf('Sponsorship is not available for this role'), 'no');
  assert.equal(visaOf('AUMOVIO may offer visa support for internal candidates.'), 'no');
  assert.equal(visaOf('Visa sponsorship is only considered in exceptional circumstances.'), 'no');
  assert.equal(visaOf('Support and oversee the implementation of new Visa products.'), null);
  assert.equal(visaOf('You will help shape the strategic direction of Visa.'), null);
  assert.equal(visaOf('Run team surveys and support visa paperwork and expense reporting'), null);
  assert.equal(visaOf('We support you in your visa process if needed.'), 'yes');
  assert.equal(visaOf('Support with HSM visa and 30% ruling'), 'yes');
  assert.equal(visaOf("We can't offer relocation, but we sponsor visas."), 'yes');
  assert.equal(visaOf('Candidates requiring visa sponsorship will not be considered.'), 'no');
});

test('a plain title asking six years or more is senior', async () => {
  const { levelFor } = await import('./core/cardfacts.ts');
  assert.equal(levelFor('mid', '6+ years of experience with React'), 'senior');
  assert.equal(levelFor('mid', '3 years of experience with React'), 'mid');
  assert.equal(levelFor('junior', '8 years of experience'), 'junior');
  assert.equal(levelFor(null, 'no experience needed'), null);
});

test('Ashby pay is read from the salary component', async () => {
  const { ashbyPay } = await import('./providers/ats.ts');
  const pay = ashbyPay({ compensationTierSummary: '€110K – €160K', summaryComponents: [
    { compensationType: 'Salary', interval: '1 YEAR', currencyCode: 'EUR', minValue: 110000, maxValue: 160000 },
  ] });
  assert.equal(pay.salaryMin, 110000);
  assert.equal(pay.salaryMax, 160000);
  assert.equal(pay.currency, 'EUR');
  assert.deepEqual(ashbyPay({ compensationTierSummary: 'Offers Equity', summaryComponents: [] }), {});
});
