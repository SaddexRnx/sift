<div align="center">

# Sift

**The posting, not the repost.**

A self-hosted job index that crawls company ATS boards and public feeds, keeps
every source, folds proven duplicates, and shows the rule behind every score.

[![Node](https://img.shields.io/badge/node-22.18%2B-52705a?style=flat-square)](https://nodejs.org)
[![Dependencies](https://img.shields.io/badge/runtime%20deps-0-52705a?style=flat-square)](#quick-start)
[![Database](https://img.shields.io/badge/db-sqlite%20%28built%20in%29-52705a?style=flat-square)](#configuration)
[![License](https://img.shields.io/badge/license-MIT-52705a?style=flat-square)](#license)
[![CI](https://github.com/SaddexRnx/sift/actions/workflows/ci.yml/badge.svg)](https://github.com/SaddexRnx/sift/actions/workflows/ci.yml)

[Try it](https://sift.sdxrnx.xyz) · [Quick start](#quick-start) · [Features](#features) · [Deploy](#put-it-live) · [How it works](#how-a-posting-travels) · [Configuration](#configuration) · [API](#api) · [Author](#author)

</div>

---

## Why this exists

Job boards are a lossy middleman: they repost the same role from six places,
drop the salary, and hide the company. Every posting in Sift comes from the
place it was actually published: a Greenhouse board, a Lever account, an Ashby
posting API, a company's own RSS feed. The index keeps every source it found,
so you can always click through to the original.

Three rules shape the whole thing:

1. **Rules first, models second.** Location, language, seniority, years and visa
   gates run in plain code. Only postings that survive a gate are worth spending
   a token on. Scanning costs nothing; scoring and drafting are opt-in.
2. **Nothing is invented.** A tailored letter is written from your CV text and
   the posting, never from a model's imagination. Scores show the rule behind
   every number.
3. **Every source is monitored.** A scraper that silently returns zero looks
   exactly like a scraper that works. Sources has a health table with last
   success, yield, latency and failure class for all 35 adapters.

---

## Features

**The index**

- 35 adapters on by default: Greenhouse, Ashby, Lever, Workable, SmartRecruiters,
  Recruitee, Teamtailor, BambooHR, Breezy, Personio and Workday, plus public feeds
  and JobTech open data — including three national and community boards that need
  no key of their own: the Bundesagentur für Arbeit (Germany's largest job database,
  read with its published developer key), Jobs Every Hour (26,000 employer-direct
  facet feeds, read a rotating slice at a time) and NoFluffJobs (the EU tech board,
  salary and seniority included). Simplify carries the 2027 internship and new-grad
  lists; VolunteerConnector and WordPress Jobs join as their own feeds.
- Add any company by name or careers URL; board search asks the ATS which token
  answers, and shows the live posting count before anything is written
- Thin rows are enriched: the posting page is fetched once and read for its
  text, JSON-LD, salary and real posting date
- Cross-board dedupe you can audit: fold only when bodies are near-identical
  (simhash distance ≤ 10) and titles share their words; every source preserved
- Liveness per posting: expiry phrases in English, German and French, redirects,
  dropped posting ids; a dead link is marked gone, not left to rot

**The opportunities desk**

- Four registers on one page: internships, training, volunteering and scholarships.
  The first three are ordinary postings, so they keep the same record, score and
  detail page; scholarships live in their own table and link to the funder.
- Internships include the Simplify Summer 2027 and New-Grad lists, refreshed hourly.
  Training is read from the index by title (trainee, apprentice, working student,
  graduate programme); volunteering comes from VolunteerConnector and WordPress Jobs
  and is kept out of the salary sort on purpose.
- Scholarships come from five public feeds (Scholars4Dev, Scholarships Corner,
  Opportunities Circle, Opportunities for Africans, Opportunity Desk). A deadline is
  only trusted when the sentence names one; a bare year in a headline never becomes
  a date. The sweep runs twice a day inside the regular scan.
- `/openings` is the public half: internships, training and volunteering read
  without an account, with register counts and search. Scholarships stay behind
  the account.

**The score**

- 5 weighted dimensions (role 35, skills 30, location 20, comp 10, freshness 5)
- 5 gates that veto first; any failed gate caps the score at 35
- Scoring reads your CV, not a guess about it: title vocabulary, skill aliases
  with the CV line that proves them, dated experience, published pay
- The receipt on every job page: the rule that fired, the CV line behind a
  skill, and the gap you should not claim

**The application workspace**

- One click prepares the packet: a tailored CV, a cover letter and the
  application email, all written from the same CV facts, each versioned so what
  you sent stays comparable with what you first wrote
- Real PDFs written by the app itself, no headless browser, four themes
- An ATS read-back that parses the exported PDF and reports what a parser would
  see: text layer, contact block, headings, dated history, page count,
  which of the posting's named skills made it in
- Interview kit: questions the posting implies, STAR prompts built from your own
  CV lines, and the gaps to prepare one honest sentence for
- Recruiter note inside the 300-character limit, contacts only ever copied from
  the posting text, never invented
- Offer panel: market band from the index, an ask, a walk-away number, and the
  clauses worth negotiating
- Follow-up cadence: day 7, day 14, day 30, thank-you two days after an
  interview; silence is tracked, not guessed

**Scout**

- Keeps searching for you: after every sweep the index is re-ranked against
  your CV, and the Scout page surfaces the strongest matches it finds
- With "keep searching" on, it re-checks every 30 seconds, counts what arrived
  since you last looked, and only moves the "seen" line when you tell it to
- Adjustable score floor from 0 to 95

**The desk**

- Append-only pipeline: `new → saved → applied → interview → offer`, a kanban
  over the state log, plus reply rate per source in Insights, the only metric
  that says whether a board is worth your time
- Import your own postings: CSV, JSON, JSONL, NDJSON, up to 48 MB through the
  UI, normalised and deduped like everything else
- English and French interface, written by hand; AI posting translation is
  opt-in, off by default, cached per posting
- 10 colorways, each with light and dark; ⌘K command palette; keyboard-first
  feed (`j`/`k` move, `s` save, `x` dismiss)
- Public reading rooms at `/jobs` and `/openings`: the same index with no account,
  no CV and no install, so people can browse before they ever clone anything

---

## Quick start

Requires **Node 22.18 or newer** (for the built-in `node:sqlite`). No database
server, no Python, no Docker required.

```bash
git clone https://github.com/SaddexRnx/sift.git sift
cd sift
npm run setup     # installs and builds the web app
npm start
```

Open `http://localhost:4173`, create the first account, paste your CV, and press
**Sweep everything**. The first scan visits a directory of about 15,600 boards through a
rotating 1,200-board batch, plus public feeds, and yields tens of thousands of
postings. Later sweeps pick up where the rotation left off.

The server has **zero runtime npm dependencies**; `node_modules` exists only to
build the frontend. If `web/dist` is already built, `npm start` alone is enough.

### Docker

```bash
docker compose up -d
```

The image is `node:24-alpine`, builds the frontend in a first stage, and keeps
SQLite in a named volume at `/data`. See `docker-compose.yml` for the two
settings worth changing before a public box: `REGISTRATION` and `ADMIN_EMAIL`.

### Put it live

Sift is one Node process and one SQLite file. It does not belong on a serverless
host with an ephemeral filesystem: a cold start would re-crawl boards and lose
every score. The honest setup is a small VPS with a persistent disk:

1. **Host** — Hetzner CX22 (2 vCPU, 4 GB) is enough for the crawler, the database
   and Caddy. Fly.io, Railway or Render also work if you attach a 5 GB volume.
2. **DNS** — point a subdomain at the box, e.g. `sift.example.com`. A subdomain
   is free, keeps the brand on your own domain, and avoids the `sift.com` collision.
   Cloudflare Registrar sells domains at cost; Porkbun is a fine alternative.
3. **HTTPS** — Caddy in front, no certificate work:

   ```
   sift.example.com {
     reverse_proxy 127.0.0.1:4173
   }
   ```

4. **Environment** — before the first public boot set
   `SECURE_COOKIES=true`, `TRUST_PROXY=true`, `REGISTRATION=invite` (or
   `closed`), and `ADMIN_EMAIL`/`ADMIN_PASSWORD`. Remove the bootstrap password
   after the account exists.
5. **Run and back up** — `docker compose up -d`, then copy the `sift-data`
   volume (or `data/sift.db`) somewhere else on a timer. That file is the app.

If the machine is behind NAT, `cloudflared tunnel --url http://localhost:4173`
gives a public HTTPS URL without opening a port. Do not put this on Vercel or
Netlify: their functions have no durable SQLite, and the sweep takes minutes.

---

## Configuration

Everything lives in `.env` (copy `.env.example`). All of it is optional.

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `4173` | HTTP port |
| `HOST` | all interfaces | Set to `127.0.0.1` behind a reverse proxy on the same machine |
| `DATA_DIR` | `./data` | Where `sift.db` lives; back up this folder |
| `REGISTRATION` | `open` | `open`, `invite`, or `closed` |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | none | Bootstrap the first admin on an empty database |
| `SECURE_COOKIES` | `false` | Set to `true` behind HTTPS |
| `TRUST_PROXY` | `false` | Trust `X-Forwarded-For` for client IP; only behind a proxy |
| `API_KEY` | none | Bearer token for read-only automation (`GET` requests only) |
| `SCAN_EVERY_HOURS` | `6` | Sweep cadence; `0` disables the scheduler |
| `SCAN_PAGE_CAP` | `2000` | Max postings kept per provider per sweep |
| `SCAN_CONCURRENCY` | `6` | Boards and feeds fetched at once |
| `BOARDS_PER_SCAN` | `1200` | Company boards visited per full sweep; the rest rotate |
| `ADZUNA_APP_ID` / `ADZUNA_APP_KEY` / `ADZUNA_COUNTRIES` | none / `fr,de,gb,nl` | Aggregator, 16 countries |
| `FT_CLIENT_ID` / `FT_CLIENT_SECRET` | none | France Travail (official French source) |
| `JOOBLE_KEY` / `JOOBLE_LOCATIONS` | none / `France,Germany` | Aggregator, 69 countries |

Source keys belong to the machine (environment variables). Model keys are set in
**Settings → AI** and stored in the database, so a restart never loses them and a
regular user never sees them. An adapter whose key is missing is skipped and
shown as *needs key* in Sources, never as a failed sweep.

---

## How a posting travels

```
 DISCOVER           VERIFY                 SCORE               TRACK
 35 adapters   →   dedupe + liveness   →   rules → model   →   pipeline
```

**Discover.** Each adapter knows one API shape. ATS boards are queried per
company; public feeds are queried whole. A company can be added by pasting its
careers URL, or by name: `POST /api/sources/discover` asks the ATS boards
themselves which token answers for that name, and returns the board with its
live posting count before anything is written to the index.

**Verify.** Liveness is checked per posting, not per board. Two keys decide
identity: `identity = sha1(provider|external_id)` is unique and never merged
away, so a board's inventory stays intact; `fingerprint = company|title|city`
is the cross-board grouping key, and two rows only fold when their bodies are
near-identical and their titles share most tokens. When a merge happens, the
richer description wins, the earliest posting date is kept, and every source is
preserved.

**Score.** Five weighted dimensions with five gates that can veto first. Any
failed gate caps the score at 35; a posting that refuses sponsorship caps at 25.
You can always see which rule fired, and override the gate with a reason.
A second opinion from a connected model is one click on the job page, never a
background sweep.

**Track.** States are append-only events. The pipeline is a view over that log,
and Insights turns it into reply rate per source.

---

## The pages

| Page | What it is for |
| --- | --- |
| **Today** | What changed since yesterday: fresh postings, strong matches, follow-ups that are due, sweep status |
| **Scout** | The best the index has found for your CV lately, re-checked every 30 seconds while "keep searching" is on |
| **Feed** | Every posting, filterable by market, state, score, source and remote |
| **Opportunities** | Four registers — internships, training, volunteering, scholarships — with live counts, search and deadline stamps; the first three also read publicly at `/openings` |
| **The deck** | Public, at `/swipe`: one posting at a time. Swipe right to keep it, left to pass, up to read it. A country, level and freshness bar narrows the hand before it is dealt, and likes collect at `/likes` |
| **Job** | The posting as prose, the fit panel with gates and CV evidence, the application workspace (CV and letter as PDF, ATS report, email, interview kit, outreach, negotiation) |
| **Pipeline** | Five columns over the state log: saved, applied, interview, offer, closed |
| **Sources** | Adapter health, company boards, board search, dataset import, sweep history |
| **Insights** | Reply rate per source, applications by company, boards that stopped answering |
| **Profile** | Targets, skills, languages, gates, CV; saving re-derives the facts and re-ranks the index |
| **Settings** | Account, model connections, sweep cadence, people and invites |
| **Analytics** | Admin only: page views, estimated visitors, most-read pages, and the privacy note that says what is never kept |

---

## What the deck keeps, and what it does not

The deck has no account and no server state. Three things live in the visitor's
own browser, under `sift:deck:v1` and `sift:deck-filters:v1`, and nowhere else:

- **Swipes.** Each one is a vote for the posting's country, level, pay band,
  remote or on-site, and the words in its title. The learner adds up the votes,
  smooths the ones it has seen little of, and deals the next hand from the
  result. "What it learned" shows every belief with its count, and any of them
  can be forgotten in one click.
- **Likes.** Kept postings are a list of ids in that same store; `/likes` reads
  them back from the public API, in batches, and says plainly when a posting has
  left the index.
- **The filters.** Where, up to which level, and how fresh. Country is the
  question most people open a job board with, so it is first.

Filtering happens after the page arrives, in the browser. The request for a deal
is the same request for everyone: no country, no level, no cookie and no
identifier travels with it, so the server cannot tell a visitor filtering for
France from a visitor filtering for Japan. The filters use only the country
codes the cards already carry - nothing guesses at where the reader is.

---

## The board directory

The built-in list is a starting point. StoreSignal publishes a free directory of
15,647 public ATS boards. Import it with:

```bash
npm run directory
```

A full sweep visits 1,200 boards, ordered by the one that has waited longest, so
the whole directory rotates without hammering every ATS on every run. Set
`BOARDS_PER_SCAN` to change the batch size. The directory is by
[StoreSignal](https://github.com/storesignalhq/ats-job-boards), CC BY 4.0.

### What it does not do

- **No auto-apply.** It prepares, scores and tracks; you press submit.
- **No LinkedIn, Indeed or Glassdoor scraping.** Their terms forbid it and a ban
  is not a feature. Adzuna and Jooble license much of the same inventory through
  a free key, and France Travail is the official source for France.
- **No cloud dependency.** Nothing leaves the machine unless you add a model
  key, and then only the posting text you explicitly send.

---

### The wider open lists

`node server/src/cli.ts open-boards` adds every board with something open from
[veresk06/open-ats-feed](https://github.com/veresk06/open-ats-feed) (MIT), with company names
from [kalil0321/ats-scrapers](https://github.com/kalil0321/ats-scrapers) (MIT). `--dry` only
counts. A larger list means a slower rotation: raise `BOARDS_PER_SCAN` with it.

## What the count does not keep

The Analytics page answers one question - how many people opened the index, and
which pages they read - and it is built so that it cannot answer another. Every
visit is written as one anonymous tally row: a day, an hour, a route, a page kind,
a count. There is no column for an address, a cookie, an account, a referrer or a
country, because none of them are stored.

- **Visitors are estimated, not counted.** Telling people apart needs a memory of
  who has been seen. A visit address is hashed into a 64 KiB bitmap for that day;
  the bitmap answers "have I seen this one before?" and cannot be turned back
  into an address. It reads 500 visitors as 499, and the page marks every figure
  that comes from it as *estimated*.
- **Only a browser opening a page counts.** API calls, static assets, 404s,
  redirects, prefetches and searches are never counted. A crawler that announces
  itself is skipped, so a scripted flood cannot inflate the numbers.
- **A reader who asks not to be measured is not measured.** DNT: 1 and Sec-GPC: 1
  are honoured by the browser half of the count.
- **One cookie, two seconds, no identifier.** It holds a 1, so a reload is not a
  second visit, and it expires before the next thing you read.
- **Old counts are deleted.** Rows and their bitmaps are pruned after 400 days, the
  admin's own visits are not counted, and *Delete data* erases everything on demand.

The page is admin-only and hidden from every other account. To turn the count off
entirely, remove the useTrackViews call in web/src/app.tsx and delete
web/src/useViews.ts; the endpoint then has no caller and the table stays empty.

---

## CLI

```bash
npm start                            # run the server
node server/src/cli.ts scan          # sweep everything, print progress, exit
node server/src/cli.ts doctor        # probe every adapter and report
node server/src/cli.ts repair        # recompute derived fields after an upgrade
node server/src/cli.ts dedupe        # fold duplicates that predate the current rules
node server/src/cli.ts verify 50     # fetch 50 postings, mark the closed ones
node server/src/cli.ts discover acme.com   # which board answers for this name
node server/src/cli.ts opportunities # sweep the five scholarship feeds
npm test # normaliser, dedupe, scoring, opportunities and workspace tests
```

---

## API

Session cookie auth for the web app; `Authorization: Bearer $API_KEY` for
scripts (read-only, acts as the first admin).

```
GET  /api/health          GET  /api/me                  GET  /api/catalog
GET  /api/scout?min=&days=&since=          →  best matches for your CV
GET  /api/jobs?q=&state=&source=&remote=&minScore=&sort=&scope=cv|all
GET  /api/jobs/:id        POST /api/jobs/:id/state      { state, reason? }
POST /api/jobs/:id/score  { deep?: true }
GET  /api/jobs/:id/email  GET  /api/jobs/:id/interview  GET /api/jobs/:id/outreach
GET  /api/jobs/:id/negotiation            GET /api/followups?within=7
GET  /api/jobs/:id/documents/:kind/pdf?theme=paper&version=
GET  /api/jobs/:id/documents/:kind/ats?version=
GET /api/opportunities?kind=internship|training|volunteer|scholarship&q=
GET /api/public/jobs?q=&country=&remote=&sort= GET /api/public/jobs/:id
GET /api/public/openings?kind=internship|training|volunteer&q=
GET /api/public/stats
GET /api/stats GET /api/pipeline GET /api/insights
GET /api/sources POST /api/scan { scope? } POST /api/sources/discover
POST /api/views { path, minute } -> count one page view, anonymously
GET /api/admin/analytics?days=
GET /api/admin/analytics/export?days=     -> the same rows as CSV
DELETE /api/admin/analytics -> erase every stored page view
```

---

## Where the AI is (and is not)

Sift works with **no model at all**, and that is the default. The `AI off` chip
in the top bar is the honest status: nothing you see is generated.

Rules, never a model: fetching, dedupe, liveness, every fit score, the coverage
figure, cover letters written from lines of your CV.

A model can be asked, one click at a time: a second opinion on one posting, a
tailored summary, a polished letter, the application email. Connect any
OpenAI-compatible endpoint in **Settings → AI**:

```
Base URL   http://localhost:11434/v1     (Ollama on your own machine)
Model      llama3.1:8b
API key    anything                      (Ollama ignores it)
```

Only an admin can point a model at this machine or a private network. Member
accounts can use public addresses only.

Press **Test** and Sift sends one short prompt and prints the answer. When a
packet is prepared with a model connected, the CV summary, letter and email are
written by the model, with your local drafts kept as the fallback if a provider
fails, so the click always returns something usable.

---

## Project structure

```
server/src/
  index.ts        boot: .env, database, scheduler, one port
  app.ts          the API, one file
  http.ts         the router: no framework, no dependencies
  auth.ts         accounts, sessions, the bootstrap admin
  core/           the engine: rules, tailor, cv, pdf, liveness, upsert, llm
  providers/      one file per adapter shape: ats, feeds, aggregators
web/src/
  pages/          one file per screen
  components/     the shared rows, pickers and the application workspace
  i18n.ts         the whole language, en and fr
data/             sift.db lives here; the only thing to back up
```

## The name

Sift is the verb: put a heap of postings through a mesh and keep what survives.
The heap is 168,000 rows from 35 sources; the mesh is dedupe, liveness, gates and
a score with a receipt. It is not an acronym. If one helps you remember it:
**S**ource-first **I**ndex of **F**it and **T**racking.

## License

MIT.

## Author

Built by [Saddek Renane](https://github.com/SaddexRnx), a developer in Algeria.
Questions: [Telegram](https://t.me/Saddex_x).
