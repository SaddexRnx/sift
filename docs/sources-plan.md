# Source lanes implementation plan

> **For agentic workers:** execute task by task. Each task carries its own test, its own live
> probe, and its own commit. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the source atlas into four working lanes — internships, volunteering, keyed
aggregators, and (last) scholarships — without adding a second request path or slowing the app.

**Architecture:** every job source is one `Provider` in `server/src/providers/` that returns
`JobInput[]`; the scanner already batches writes, so a new feed is a file plus one registry line.
Large JSON is fetched once and cached in module memory. Scholarships are articles, not postings,
so they get their own table and page instead of being forced through `jobs`.

**Tech stack:** Node 24 ESM, `node:sqlite`, `node:test`, existing `fetchJson` / `fetchText` /
`parseFeed` helpers. No new dependency.

**Spec:** `docs/sources-research.md` (probe results and endpoint table).

## Status (2026-12-02)

- **Task 0: verified.** The key answers; France returned 118 results, Algeria 0 (Jooble has no
  Algerian inventory). The earlier 500s were transient/activation. Budget stays 20 req/day.
- **Task 1: shipped.** 5,170 live internships, 4,671 new, 499 already known through other
  sources; sweep took 69 s. The new-grad list followed: 3,111 found, 2,785 new.
- **Task 2: shipped.** 515 roles, 464 new, 51 duplicates; `employment_type='volunteer'` after
  extending the canonical set.
- **Task 3: shipped.** 9 WordPress posts.
- **Task 4: skipped.** The default body works; do not risk `resultonpage` for no gain.
- **Task 5: shipped.** `opportunities` table + `/opportunities` with four registers. 50
  scholarships from five feeds; the sixth (Opportunities for Youth) answers 403 and is omitted.
  Deadlines parse only when named. Refresh twice a day inside the scan.
- **Task 6: not started.** LinkedIn/Indeed remain a decision gate, not code.

---

## Global constraints

- **Jooble: 100 requests/day.** A sweep runs every 6 h (4/day). Jooble cost is
  `locations × pages`, so 5 locations × 1 page × 4 sweeps = 20/day. Never let a provider retry
  on failure without counting against that budget.
- **No new npm packages.** Fetching and RSS parsing already exist in `server/src/core/fetch.ts`.
- **Never fetch a 13 MB document on a request path.** Cache with a TTL and a single in-flight
  promise; the sweep may pay the first fetch, a page view may not.
- **Feeds are not boards.** Only ATS companies are capped by `boardCap`; feed providers run once
  per sweep. Do not put new feeds in the board rotation.
- **Scholarships never enter `jobs`.** They are not postings, have no company, and would poison
  every count, filter, and source total.
- **Every task ends with `node --test server/src/tests.ts` green** (52 tests today, more after).
- **Keys live in `.env`** (already gitignored). The server reads it at boot; changing a key
  needs a restart. Never commit a key.

## Decisions locked before coding

1. **Internships are jobs.** Reuse `jobs` with `source='simplify2027'`, `employment_type='Internship'`.
   No schema change in phases 1–4.
2. **Volunteering is jobs.** `source='volunteerconnector'`, `employment_type='Volunteer'`,
   `location='Canada'` (the API is Canada-only and exposes no city field).
3. **Scholarships get `opportunities`**, sorted by deadline, in phase 5 only.
4. **Jooble stays a feed provider.** No new scheduler; the existing sweep + `JOOBLE_LOCATIONS`
   control the budget.
5. **LinkedIn / Indeed scraping is a decision gate**, not a task. No code until the user accepts
   the ToS/ban risk or picks JobSpy.

## File map

| File | Responsibility |
| --- | --- |
| `server/src/providers/internships.ts` (new) | Simplify listings → JobInput; pure `mapSimplifyListing` export |
| `server/src/providers/volunteer.ts` (new) | VolunteerConnector paging + cache; pure mapper |
| `server/src/providers/feeds.ts` (edit) | WordPress Jobs RSS provider |
| `server/src/providers/aggregators.ts` (edit) | Jooble budget knobs (pages, keyword, result page size) |
| `server/src/providers/index.ts` (edit) | register the new providers in `FEED_PROVIDERS` |
| `server/src/tests.ts` (edit) | mapper + fixture tests |
| `server/src/db.ts` (phase 5) | `opportunities` table + indexes |
| `server/src/core/opportunities.ts` (phase 5, new) | feed fetchers, deadline parser, upsert |
| `server/src/app.ts` (phase 5) | `GET /api/opportunities` |
| `web/src/pages/Opportunities.tsx` (phase 5, new) | deadline list, level filter |
| `web/src/App.tsx` (phase 5) | route + nav entry |

---

## Task 0 — Prove the Jooble key answers (no code)

**Known state:** one probe returned `200 {"totalCount":0,"jobs":[]}` for Algeria; every probe
after that — including the exact body the provider sends — returned **HTTP 500** with Jooble's
generic error page. Treat the key as **unverified** until a fresh call returns 200 JSON.

- [ ] Create `.env` in the repo root (it does not exist yet):
  ```
  JOOBLE_KEY=<the key from the e-mail>
  JOOBLE_LOCATIONS=Algeria,France,Germany,Morocco,Tunisia
  ```
- [ ] Restart the server so `server/src/index.ts` reads it.
- [ ] Probe once:
  ```
  curl.exe -s -X POST "https://jooble.org/api/$env:JOOBLE_KEY" -H "content-type: application/json" --data-binary '{"keywords":"","location":"Algeria","page":"1"}'
  ```
- [ ] If 200: continue to Task 1. If 500 persists for 30 minutes: reply to the Jooble e-mail with
  the key and the failing request, and continue with Task 1 anyway — the provider is already
  written and will light up when the key does.

**Acceptance:** `provider_health` for `jooble` reads a date instead of "Needs a free key".

## Task 1 — Simplify 2027 internships (highest value)

**Files:** create `server/src/providers/internships.ts`; edit `providers/index.ts`; edit `tests.ts`.

**Endpoint:** `https://raw.githubusercontent.com/SimplifyJobs/Summer2027-Internships/dev/.github/scripts/listings.json`
— 13.3 MB, 17,799 rows, 5,128 with `active === true && is_visible !== false`.

- [ ] **Write the failing test first.** Fixture with five rows: active+visible, inactive,
  invisible, missing url, missing company. Expect exactly one mapped row with
  `source='simplify2027'`, `employmentType='Internship'`, and `postedAt` from `date_posted`.
- [ ] Run `node --test server/src/tests.ts`, confirm it fails.
- [ ] Implement `mapSimplifyListing(row)` (pure, exported) and the provider:
  - filter `active === true && is_visible !== false && url && title && company_name`;
  - `location = (locations || []).join(' · ')`, `remote = /remote/i.test(location)`;
  - `externalId = id`, `postedAt = date_posted ? new Date(date_posted * 1000).toISOString() : null`;
  - `department = category`, `description = ''` (no body in the feed — do not invent one);
  - sort by `date_posted` desc, cap at `SIMPLIFY_MAX` (default 6000), **ignore `ctx.limit`**
    on purpose: the 2,000 default would drop 60% of the active list;
  - module cache `{ at, rows }`, TTL 1 h, single in-flight promise; `fetchText` with a 60 s timeout.
- [ ] Register `simplify2027` in `FEED_PROVIDERS` (label "Simplify · internships").
- [ ] Tests green.
- [ ] Live probe in `%TEMP%`: import the provider, run `fetch({limit:2000})`, print
  `rows.length` and the first row. Expect **≥4,500**.
- [ ] Restart, `POST /api/scan` with `{"scope":"simplify2027"}`, wait, then check
  `provider_health` and `SELECT COUNT(*) FROM jobs WHERE source='simplify2027'`.
- [ ] Commit: `Add the internship JSON lane (Simplify 2027)`.

**Acceptance:** ≥4,500 rows in `jobs`; source chip appears in Feed; sweep lag stays under 2 s.

## Task 2 — VolunteerConnector

**Files:** create `server/src/providers/volunteer.ts`; edit `index.ts`; edit `tests.ts`.

**Endpoint:** `https://volunteerconnector.org/api/search/?cc=64` → `{count:515, results:[6], next}`.
The page size is fixed at 6 (confirmed: `limit`, `page_size`, `per_page` are ignored), so one
full read is **86 requests**. Cache it for 24 h.

- [ ] Fixture test for `mapVolunteer(row)`: organization name, `remote_or_online`,
  `employmentType='Volunteer'`, `location='Canada'`, `description` stripped of HTML.
- [ ] Implement: walk `next` until null or 120 pages; `minGapMs: 250`; stop on non-200;
  module cache 24 h, single in-flight promise.
- [ ] Register `volunteerconnector` (label "VolunteerConnector").
- [ ] Tests green; live probe expects **~515** rows and `count` in the response.
- [ ] Sweep `{"scope":"volunteerconnector"}`, verify rows and no lag spikes.
- [ ] Commit: `Add the Canadian volunteer lane`.

**Acceptance:** ~515 rows; second sweep in the same process makes **zero** HTTP calls.

## Task 3 — WordPress Jobs (small, optional but cheap)

**Files:** edit `server/src/providers/feeds.ts`; edit `index.ts`; edit `tests.ts`.

- [ ] Provider `wordpressjobs` using `fetchText('https://jobs.wordpress.net/feed/')` +
  `parseFeed`; map title/link/description/date; `source='wordpressjobs'`.
- [ ] Test the RSS mapping with a two-item fixture.
- [ ] Live probe expects 10–30 rows (32 KB feed).
- [ ] Commit: `Add the WordPress job feed`.

**Do not add Djinni in this pass:** its API returns 10 items per page out of 5,620 and needs
pagination plus Cyrillic cleanup — not worth the request budget for a Ukraine-only board yet.

## Task 4 — Jooble budget knobs (only after Task 0 answers)

**Files:** edit `server/src/providers/aggregators.ts`; edit `tests.ts`.

- [ ] Add `resultonpage: 20` (do not ask for 100; it was one of the 500s), `JOOBLE_PAGES`
  (default 1), `JOOBLE_KEYWORD` (default empty).
- [ ] Pure helper `joobleBudget(locations, pages)` + test: 5 × 1 = 5 per sweep; assert the
  plan stays under 100/day with 4 sweeps.
- [ ] Do not retry a failed location inside the same sweep.
- [ ] Commit: `Keep Jooble inside its free budget`.

**Acceptance:** a sweep burns exactly `locations × pages` requests; health row shows found/new.

## Task 5 — Scholarships (separate lane, phase 5)

**5a — storage + ingest (works without UI)**

- [ ] Add `opportunities` to `db.ts`:
  `id, identity UNIQUE, title, org, url, kind default 'scholarship', deadline, level, funding, country, summary, source, first_seen_at, last_seen_at`; index on `deadline`.
- [ ] New `server/src/core/opportunities.ts`: fetch the six best feeds from the atlas
  (scholars4dev, opportunitiesforyouth, scholarshipscorner, opportunitiescircle,
  opportunitiesforafricans, opportunitydesk), parse with `parseFeed`, strip HTML into
  `summary`, and extract a deadline only when a date pattern matches (`deadlineFrom(text)`
  pure + tested). No deadline guess → NULL.
- [ ] CLI: `node server/src/cli.ts opportunities` runs one ingest and prints counts.
- [ ] Tests: fixture feed → 3 rows; date parser cases ("Deadline: 15 March 2027",
  "Applications close 2027-03-15", no date).
- [ ] Commit: `Ingest scholarship feeds into their own table`.

**5b — API + page**

- [ ] `GET /api/opportunities?level=&limit=&offset=` sorted by `deadline IS NULL, deadline`.
- [ ] `web/src/pages/Opportunities.tsx`: deadline list, level chips, source label; route
  `/opportunities` and a nav entry.
- [ ] Commit: `Show scholarships by deadline`.

**Acceptance:** ≥50 opportunities; a missing deadline sorts last; jobs counts unchanged.

## Task 6 — LinkedIn / Indeed: decision gate, no code yet

Options, in order of durability:

1. **Do nothing** until Jooble answers — Jooble already covers LinkedIn/Indeed-class inventory
   in 69 countries. Cheapest and legal.
2. **Direct LinkedIn guest endpoint** — 50 cards/request today, no login, 429 after bursts.
   Violates LinkedIn's User Agreement. Only with a written "yes, I accept the ban risk".
3. **JobSpy sidecar** — `python-jobspy` 1.5.0, MIT, scrapes LinkedIn + Indeed + Glassdoor +
   ZipRecruiter. Needs Python 3.11+, a scheduled process, and proxies for volume. One-way JSON
   handoff into Sift; never called from a request.

**Do not build against:** Indeed, Glassdoor, ZipRecruiter, Monster, CareerBuilder, StepStone,
SEEK, JobStreet — all answer 403 to this host.

---

## Budget and schedule

| Lane | Requests per sweep | Per day (4 sweeps) | Cache |
| --- | --- | --- | --- |
| Jooble | 5 (locations × 1 page) | 20 | none (per sweep) |
| Simplify | 1 | 4 | 1 h in memory |
| VolunteerConnector | 86 on cold, 0 warm | 86 max | 24 h |
| WordPress Jobs | 1 | 4 | none |

The 6 h sweep already runs feeds concurrently; none of these touch `boardCap`.

## Out of scope

- The forty HTML boards in the atlas (Bayt, Ouedkniss, Emploitic, Wuzzuf, …). They need
  per-site parsers and break monthly; revisit only if a lane under-delivers.
- Adzuna (adapter exists; needs its own key — 5 minutes, no code).
- Idealist (needs an e-mail key; add after Task 2 if the volunteer lane proves useful).
- Any schema change for `terms`/season filtering. Add `tags` only when the UI can use it.

## Rollback

Every provider is one registry line. Removing it stops future writes; rows already indexed are
deleted with `DELETE FROM jobs WHERE source='<id>'` and the source chip disappears on the next
snapshot refresh.
