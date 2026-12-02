# Source atlas: internships, scholarships, volunteering, and the big boards

Checked **2026-12-02** from this machine, plain `fetch`, browser user-agent, redirects followed.
Status is what the endpoint actually answered today - not what a listicle says. A few answers
changed inside 24 hours (ReliefWeb went from 200 to "bot activity" between yesterday and today),
so treat every row as perishable.

**Nothing here is wired into the app.** This is a shopping list with prices.

---

## TL;DR - the five worth doing first

| # | Source | Lane | Access | Why it matters | Effort |
| --- | --- | --- | --- | --- | --- |
| 1 | SimplifyJobs `Summer2027-Internships` | internships | raw JSON, no key | 17,799 rows, **5,128 active**, ATS URLs that can seed company boards | 1 file, ~40 lines |
| 2 | VolunteerConnector | volunteering | JSON, no key | 514 live Canadian listings, paginated, real descriptions | 1 file, ~30 lines |
| 3 | Adzuna + Jooble keys | fresh jobs / Algeria | free key, adapters already written | Jooble covers 69 countries incl. Algeria; Adzuna 16 with structured JSON | 5 min signup |
| 4 | Idealist Listings API | volunteering | key by e-mail | 100k opportunities; VolunteerMatch now redirects into Idealist | application + 1 adapter |
| 5 | LinkedIn guest endpoint | fresh jobs | HTML scrape | **still answers**: 50 job cards per request today | rate-limited scraper |

The one-line answer to "LinkedIn and Indeed?": LinkedIn is scrapeable right now, Indeed is not
(403 even for RSS). The legal shortcut for both is Jooble or Adzuna, and both adapters already
exist in `providers/` - they are off only because there is no key.

---

## 1. Internships and new-grad

### 1.1 The JSON lists - best value per line of code

| List | Raw URL | Answer | Rows |
| --- | --- | --- | --- |
| SimplifyJobs/Summer2027-Internships | `raw.githubusercontent.com/SimplifyJobs/Summer2027-Internships/dev/.github/scripts/listings.json` | 200, **13.3 MB** | 17,799 total, 5,128 `active && is_visible` |
| SimplifyJobs/New-Grad-Positions | `raw.githubusercontent.com/SimplifyJobs/New-Grad-Positions/dev/.github/scripts/listings.json` | 200, 12.6 MB | new-grad roles |
| vanshb03/Summer2027-Internships | `.../dev/README.md` | 200, 529 KB | markdown table |
| zapplyjobs/Internships-2027 | `.../main/README.md` | 200, 154 KB | markdown, 5.3k stars |
| speedyapply/2026-AI-College-Jobs | `.../main/README.md` | 200, 275 KB | markdown (rename to 2027 expected) |
| speedyapply/2026-SWE-College-Jobs | `.../main/README.md` | 200, 266 KB | markdown (same caveat) |
| northwesternfintech/2027QuantInternships | `.../main/README.md` | 200, 22 KB | quant, US |
| negarprh/Canadian-Tech-Internships-2027 | `.../main/README.md` | 200, 116 KB | Canada |
| spacejobsnow/Summer2027-Space-Internships | `.../main/README.md` | 200, 90 KB | space/aerospace |
| vinaynarahari/Summer2027-Biotech-Internships | `.../main/README.md` | 200, 133 KB | biotech, US |
| pittcsc/Summer2026-Internships | `.../dev/README.md` | 200, 429 KB | legacy list, check freshness |
| deepanshu1422/List-Of-Open-Source-Internships-Programs | `.../master/README.md` | 200, 9.6 KB | OSS programs, not jobs |

Notes that matter before writing the adapter:

- The 2026 repos now **redirect to 2027**. Fetch the 2027 path directly; the old one still works via redirect but costs a hop.
- The file is 13 MB, not the 416 KB it was last month. Cache it (1 fetch/hour, ETag) and never read it per request.
- Row shape (one live row, trimmed):

```json
{ "source": "DereC4", "category": "Software Engineering", "company_name": "Veeva",
  "id": "d07dc6c0-...", "title": "Intern Software Engineer", "active": true, "terms": ["Summer 2026"],
  "date_posted": 1775478019, "date_updated": 1775478019, "url": "https://careers.veeva.com/job/...",
  "locations": ["Pleasanton, CA"], "company_url": "", "is_visible": true,
  "sponsorship": "Does Not Offer Sponsorship", "degrees": ["Bachelor's"] }
```

- `terms` gives you the season (`Summer 2027` 2,327 / `N/A` 1,388 / `Summer 2026` 412 / `Winter 2026` 294 live rows). Filter on `active === true && is_visible !== false`.
- There is **no description**. The `url` points at the employer ATS, so the body comes from there (section 1.2), or the row stays a title-only stub.
- `sponsorship` and `degrees` are free filters the scorer can use later.

Skip: `Ouckah/Summer2026-Internships` (404), `bsovs/Fall2025-Internships` (859 bytes, just a pointer to Simplify), `acmalexandria/internships` (Egypt, last updated 2023).

### 1.2 Turning an internship row into a full posting

These public ATS endpoints answer with JSON and need no key. Verified live against real boards from `companies`:

| ATS | Endpoint | Answer |
| --- | --- | --- |
| Greenhouse | `boards-api.greenhouse.io/v1/boards/<token>/jobs?content=true` | 200, 182 KB, full descriptions |
| Lever | `api.lever.co/v0/postings/<token>?mode=json` | 200, 82 KB |
| Ashby | `api.ashbyhq.com/posting-api/job-board/<token>` | 200, 67 KB |
| SmartRecruiters | `api.smartrecruiters.com/v1/companies/<id>/postings?limit=100` | 200 |
| Recruitee | `<token>.recruitee.com/api/offers/` | 200, 152 KB |
| Teamtailor | `<token>.teamtailor.com/jobs.json` | 200, 15 KB |
| Workable | `apply.workable.com/api/v1/widget/accounts/<token>?details=true` | 200 (returned an empty list for that board) |
| Personio / Breezy / BambooHR / Workday | - | no enabled boards in `companies` to test against |

So the internship adapter has two outputs: index the row now (title, company, location, URL, posted date),
and hand `url` to `detectAts()` to grow the tracked-board directory. That is the same code path the
existing ATS providers already use; no new dependency.

### 1.3 LinkedIn, Indeed, Glassdoor, ZipRecruiter

| Endpoint | Today | Notes |
| --- | --- | --- |
| `linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search?keywords=...&location=...&start=0` | **200**, 28 KB, **50 cards** | Real cards: `data-entity-urn="urn:li:jobPosting:..."`, title, company, location, `href` to `dz.linkedin.com/jobs/view/...`. No login. Rate-limits with 429 after bursts. |
| `indeed.com/rss` | 403 | RSS is gone; the whole host answers 403 to this UA/IP. |
| `indeed.com/jobs` | 403 | same |
| `glassdoor.com/Job/...` | 403 | "Security | Glassdoor" page |
| `ziprecruiter.com/jobs-search` | 403 | |

Three ways to cover those listings, in order of durability:

1. **Jooble / Adzuna key** (both adapters exist). Jooble aggregates LinkedIn/Indeed-class inventory in
   69 countries and lists Algeria; Adzuna gives structured JSON in 16 countries. Legal, stable, one key.
2. **JobSpy sidecar** (section 5). Python, MIT, scrapes LinkedIn + Indeed + Glassdoor + ZipRecruiter +
   Bayt + Naukri + BDJobs + HelloWork + SEEK. Run it as a separate process on a schedule; never inside
   the Node event loop, never per request.
3. **Direct LinkedIn guest scrape** - works today, 50 cards/request, ~10 requests/minute before 429.
   LinkedIn's User Agreement forbids scraping, so this is an IP-ban/legal risk decision, not a
   technical one. If we do it: one host, one page per query per hour, no proxies, no auth.

### 1.4 Reddit and communities

Reddit no longer serves anonymous JSON/RSS from this host: `r/csMajors/new.json` 403, `r/forhire` 403,
`r/scholarships/.rss` 429, `r/volunteer/.rss` 429. A free OAuth "script" app fixes it (client id/secret,
`oauth.reddit.com/r/<sub>/new`), but the signal is thin: weekly threads, referrals, and questions,
not structured postings. Worth it only as a *lead* feed, not as an index.

Useful subreddits if we ever wire it: r/csMajors, r/internships, r/EngineeringStudents,
r/cscareerquestions, r/scholarships, r/studyAbroad, r/volunteer, r/volunteering, r/forhire.

### 1.5 Closed, dead, or not a source

| Thing | Status |
| --- | --- |
| Handshake | closed API, university-only |
| RippleMatch / WayUp / AfterCollege / Chegg Internships | closed or login-walled |
| Internships.com | defunct |
| Ouckah list | 404 |
| bsovs Fall2025 | pointer to Simplify |
| The Muse | API retired (403/404) - already disabled in Sift |

---

## 2. Scholarships

These are **announcement feeds**, not structured postings: each item is an article with the deadline in
the body. They belong in their own table with a deadline parser, not pushed through the job merger.

### 2.1 Verified RSS (all 200, real `application/rss+xml`)

| Feed | Size | Focus |
| --- | --- | --- |
| `scholars4dev.com/feed/` | 157 KB | developing-country scholarships |
| `opportunitiesforyouth.org/feed/` | 311 KB | youth opportunities, very high volume |
| `scholarshipscorner.website/feed/` | 121 KB | scholarships + fellowships |
| `opportunitiescircle.com/feed/` | 89 KB | global opportunities |
| `opportunitiesforafricans.com/feed/` | 22 KB | Africa |
| `opportunitydesk.org/feed/` | 15 KB | scholarships, fellowships, internships |
| `cscuk.fcdo.gov.uk/feed/` | 13 KB | Commonwealth Scholarships |
| `opportunitycell.com/feed/` | 9 KB | India-leaning |
| `opportunitiescorners.com/feed/` | 8 KB | global |
| `gilmanscholarship.org/feed/` | 4 KB | US study abroad |
| `afterschoolafrica.com/feed/` | 2 KB | Africa |
| `chevening.org/feed/` | 1 KB | Chevening news (low volume) |
| `leapscholar.com/blog/category/scholarships/feed/` | 273 KB | India, study-abroad |
| `scholarshipowl.com/blog/feed/` | 347 KB | US, blog-shaped |
| `studyinternational.com/feed/` | 137 KB | study-abroad news |
| `mladiinfo.eu/feed/` | 15 KB | Europe/Balkans |

Also listed by Feedspot but not individually probed: `ioscholarships.com/feed/`, `financialaidfinder.com/category/scholarships/feed/`, `cobellscholar.org/feed/`, `denverscholarship.org/feed/`, `funds.ifound.org/feed/`, `blog.owuscholarship.org/feed/`, `waltermoralesscholarship.com/feed/`.

### 2.2 Portals with no usable feed (targeted fetch, not RSS)

| Program | Where | Status |
| --- | --- | --- |
| DAAD scholarship database | `daad.de` | feed 403, database is HTML |
| Erasmus Mundus catalogue | `eacea.ec.europa.eu` | HTML catalogue, no feed |
| Fulbright | `fulbrightscholars.org` | HTML |
| Mastercard Foundation Scholars | `mastercardfdn.org` | feed 410 (gone) |
| Gates Cambridge / Rhodes / Clarendon | university sites | HTML, annual cycles |
| MEXT | `studyinjapan.go.jp` | HTML |
| Turkiye Burslari | `turkiyeburslari.gov.tr` | HTML |
| Stipendium Hungaricum | `stipendiumhungaricum.hu` | HTML |
| Eiffel / Campus France | `campusfrance.org` | HTML |
| Swiss Government Excellence | `sbfi.admin.ch` | HTML |
| Australia Awards | `dfat.gov.au` | HTML |
| KAUST / Aga Khan / IsDB / OFID | foundation sites | HTML |
| Joint Japan/World Bank, ADB-Japan | `worldbank.org`, `adb.org` | HTML |
| Rotary Peace, Wellcome, Marie Curie | foundation sites | HTML |
| CSC (China) | `csc.edu.cn` | HTML |
| Study in Germany/Finland/Sweden/Denmark/Norway/Netherlands/Poland | national portals | HTML |

### 2.3 Aggregators that did not cooperate

`scholarshipportal.com` 403 · `worldscholarshipforum.com` 403 · `scholarshiptab.com` 403 ·
`scholarshipair.com` 403 (Cloudflare) · `buddy4study.com/feed` 404 · `youthop.com/feed` 404 ·
`unischolars.com/feed` 404 · `scholarshipsforafricans.com/feed` 404 · `scholarshipregion.com` no answer ·
`studyabroadnation.com` no answer · `scholarship-positions.com` 301 to a page with no feed.

### 2.4 The model, if we build it

`opportunities(id, kind, title, org, url, deadline, level, funding, eligibility, country, source, fetched_at)`
with `kind in ('scholarship','fellowship','volunteer','internship')`. The job scorer does not apply;
the useful sort is **deadline ascending**, and the useful filter is level (bachelor/master/phd) +
eligible country. The feeds give title + link + date; deadline and eligibility need a small parser and
will always be approximate. Do not merge these into `jobs`.

---

## 3. Volunteering

### 3.1 Structured options (the only ones worth code)

| Source | Endpoint | Answer | Shape |
| --- | --- | --- | --- |
| **VolunteerConnector** | `volunteerconnector.org/api/search/?cc=64` | 200 JSON, `count: 514` | `results[]` with id, url, title, description, organization, location, dates; `next` page URL |
| **Idealist Listings API** | docs: `api-sandbox.idealist.org/listings-api` | key by e-mail (`support@idealist.org`) | 100k opportunities, 230k orgs; VolunteerMatch now redirects to Idealist |
| **ImpactVolunteer** | `impactvolunteer.com/api/public/volunteer-projects?limit=10` | 200 JSON (empty without filters) | public, 50 req/min |
| **ReliefWeb** | `reliefweb.int/jobs/rss.xml` | **406 "Blocked due to bot activity"** today | worked yesterday; API v2 needs an approved `appname` |

VolunteerConnector is the easy win: no key, real listings, pagination, Canadian coverage, and the
response already has the fields a UI needs. Idealist is the big one but needs an approval e-mail.

### 3.2 HTML boards and programs

| Source | Answer | Note |
| --- | --- | --- |
| `volunteer.gov` | 200 | US federal volunteer listings (Rec.gov) |
| `allforgood.org` | 200 | Points of Light aggregator |
| `catchafire.org` | 200 | skills-based volunteering |
| `americorps.gov/serve` | 200 | US national service |
| `pointsoflight.org/feed/` | 200 RSS | |
| `care.org/feed/` | 200 RSS | humanitarian jobs/news |
| `aiesec.org/global-volunteer` | 200 | programs, not listings |
| `vsointernational.org` | 200 (careers page) | |
| `unv.org` | bot challenge | Cloudflare-style JS |
| `peacecorps.gov` | 403 | Cloudflare |
| `eurodesk.eu` | 403 | Cloudflare |
| `charityjob.co.uk/feed` | 403 | |
| `devex.com/jobs` | 403 | |
| EU Solidarity Corps `youth.europa.eu/solidarity/opportunities_en` | 404 | path moved; check the new portal |

Dead ends: `idealist.org/rss` 404, `volunteermatch.org/rss` redirects to Idealist, `unv.org/rss/job-openings` 404,
`taprootfoundation.org/feed` 404, `dosomething.org/feed` 404, `msf.org/feed` 404, `oxfam.org/feed` 404,
`mercycorps.org` redirects to prosperglobal (404 feed).

---

## 4. Fresh jobs: every board, sorted by how it answers

### 4.1 No key, structured (JSON or RSS) - cheapest to add

| Source | Endpoint | Answer | Already in Sift? |
| --- | --- | --- | --- |
| RemoteOK | `remoteok.com/api` | 200, 862 KB | yes |
| Remotive | `remotive.com/api/remote-jobs` | 200, 300 KB | yes |
| Arbeitnow | `arbeitnow.com/api/job-board-api` | 200, 2.1 MB | yes |
| Jobicy | `jobicy.com/api/v2/remote-jobs` | 200, 794 KB | yes |
| Himalayas | `himalayas.app/jobs/api` | 200, 150 KB | yes |
| JobTech (Sweden) | `jobsearch.api.jobtechdev.se/search` | 200 | yes |
| HN Algolia | `hn.algolia.com/api/v1/search?query=who%20is%20hiring` | 200, 197 KB | yes (hn) |
| We Work Remotely | `weworkremotely.com/remote-jobs.rss` | 200, 1.07 MB | yes |
| WordPress Jobs | `jobs.wordpress.net/feed/` | 200, 32 KB | no |
| Working Nomads | `workingnomads.com/api/exposed_jobs/` | 200, 179 KB | no |
| Djinni (UA) | `djinni.co/api/jobs/` | 200, 70 KB | no |
| MyCareersFuture (SG) | `api.mycareersfuture.gov.sg/v2/jobs` | 200 JSON | no |
| JustRemote | `justremote.co/remote-jobs.rss` | 200 but **HTML**, not RSS | - |
| Python.org jobs | `python.org/jobs/rss/` | 404 (moved) | - |
| LaraJobs | `larajobs.com/feed` | 404 | - |
| NoDesk | `nodesk.co/remote-jobs/feed.xml` | 404 | - |

### 4.2 Public ATS JSON (no key) - the same endpoints as 1.2

Greenhouse, Lever, Ashby, SmartRecruiters, Recruitee, Teamtailor, Workable all answered 200.
Sift already has adapters for them; the only gap is boards that are not in `companies` yet.

### 4.3 Needs a free key or approval

| Source | What it unlocks | How |
| --- | --- | --- |
| Adzuna | 16 countries, structured JSON | free key, adapter exists |
| Jooble | 69 countries incl. **Algeria**, LinkedIn/Indeed-class inventory | free key, adapter exists |
| USAJobs | US federal jobs | free key; `data.usajobs.gov` answered **401** without one |
| Careerjet | 90+ countries | affiliate id; `public.api.careerjet.net` refused connection from here |
| Idealist | 100k volunteer opportunities | e-mail application |
| ReliefWeb | humanitarian jobs | approved `appname` for API v2 |
| NoFluffJobs | Poland/remote tech | API is **POST** (`GET` answered 405) |

### 4.4 HTML, 200, scrapeable (in rough order of value to Sift)

| Source | Region | Note |
| --- | --- | --- |
| `linkedin.com/jobs-guest/...` | global | 50 cards/request, see 1.3 |
| `bayt.com/en/algeria/jobs/` | Algeria/Gulf | 213 KB, server-rendered |
| `ouedkniss.com/emploi` | Algeria | classifieds, 36 KB |
| `emploitic.com` | Algeria | 277 KB |
| `rekrute.com` | Morocco | 268 KB |
| `keejob.com` | Tunisia | 279 KB |
| `wuzzuf.net` | Egypt | 612 KB |
| `akhtaboot.com` | MENA | 339 KB |
| `naukrigulf.com` | Gulf | 43 KB |
| `kariyer.net` | Turkey | 638 KB |
| `superjob.ru` | Russia | 94 KB |
| `pnet.co.za` | South Africa | 426 KB |
| `jobberman.com` | Nigeria | 865 KB |
| `brightermonday.co.ke` | Kenya | 839 KB |
| `kalibrr.com` | Philippines | 320 KB |
| `daijob.com` | Japan | 361 KB |
| `gaijinpot.com` | Japan | 2.5 KB shell |
| `internshala.com/internships` | India internships | 486 KB |
| `unstop.com/jobs` | India | 35 KB |
| `timesjobs.com` | India | 14 KB shell |
| `bdjobs.com` | Bangladesh | 117 KB |
| `dice.com` | US tech | 401 KB |
| `simplyhired.com` | US | 440 KB |
| `governmentjobs.com` | US public sector | 216 KB |
| `higheredjobs.com` | US academia | 212 B (JS shell) |
| `welcometothejungle.com` | France/EU | 548 KB |
| `wellfound.com` | startups | 247 KB |
| `hellowork.com` | France | 613 KB |
| `xing.com` | DACH | 152 KB |
| `infojobs.net` | Spain | 30 KB |
| `jobbank.gc.ca` | Canada | 340 KB |
| `eures.europa.eu` | EU | 130 KB |

### 4.5 Blocked by anti-bot (do not build against these)

403: Indeed, Glassdoor, ZipRecruiter, Monster, CareerBuilder, StepStone, Pracuj, Profesia, Jobs.cz,
JobStreet, SEEK, 104, Glints, Fuzu, Careers24, TopCV, emploi.ma, APEC, work.ua, rabota.ua, Foundit,
HH.ru API, OLX.pl API, Remote.co, Reddit.
Cloudflare challenge: GulfTalent, Dou.ua, DAAD feed, Eurodesk.

### 4.6 Dead endpoints

`tanqeeb.com/en/jobs` 404 (site path changed) · `optioncarriere.dz/emploi/q/...` 404 (path changed) ·
`seek.com.au/api/chalice-search/v4` 404 · `emploitic.com/api/jobs` 404 · `unv.org/rss/...` 404 ·
`unjobs.org/rss` 404 · `impactpool.org/rss` 404 · `jobfunnel` GitHub repo 404.

---

## 5. Open-source projects worth reading (and one worth running)

| Project | What it is | Why it matters here |
| --- | --- | --- |
| **speedyapply/JobSpy** (PyPI `python-jobspy` 1.5.0, MIT) | Python scraper: LinkedIn, Indeed, Glassdoor, ZipRecruiter, Bayt, Naukri, BDJobs, HelloWork, SEEK (+JobStreet/Jobsdb) | The exact parsing+rate-limit logic for the boards that block plain fetch. ~1000 results/search cap; LinkedIn 429 clears in ~1 min; Glassdoor ~2 req/s. Run as a sidecar, feed JSON into Sift. |
| **AienTech/dossier** (AGPL) | Self-hosted job-search OS: one profile, tailored resume + cover letter per job, application tracker | **Not a source.** Nothing to index. It is the peer product: the part Sift deliberately does not do (documents). Good reference for statuses and the application model. |
| Reactive Resume (MIT) | self-hosted resume builder | resume schema ideas only |
| JSON Resume (`jsonresume/resume-schema`) | JSON resume standard | stable shape for a CV import later |
| tramcar/awesome-job-boards | curated job-board directory | list of niche boards, mostly HTML |
| lukasz-madon/awesome-remote-job | remote job resources | same |
| JobFunnel | older LinkedIn/Indeed scraper | repo is 404 now; do not depend |

JobSpy's README is the honest map of what scraping those boards costs: proxies for volume, 429s,
1000-item caps. That is why the recommended path is keys first, scraping second.

---

## 6. What this means for Sift (when we do build)

1. **Feed lane** (JSON/RSS): one module, `fetch -> JobInput[]`, cached 1 h, ETag, never on the request path.
   Simplify internships, VolunteerConnector, Working Nomads, Djinni, WordPress Jobs fit here with no new deps.
2. **Scraper lane**: separate module with per-host token bucket, jitter, and a hard "never during a sweep"
   rule. The server is single-threaded and the sweep already saturates it; scrapers must run before/after,
   not inside.
3. **Internships are jobs** with a `terms` tag and a `kind` value. Reuse `jobs`, add `kind` + `terms` columns
   rather than a second table, because the detail page, scoring, and save/apply states already exist there.
4. **Scholarships are not jobs.** New `opportunities` table (section 2.4). Deadline sort, level filter.
5. **Volunteering** can live in `jobs` with `kind='volunteer'` (VolunteerConnector has location/remote/commitment),
   or in `opportunities` if we want one "beyond jobs" lane. Pick one before writing two adapters.
6. **Rate budget**: the sweep already covers 15,652 boards in 12-hour cycles. New sources must be their own
   queue with their own budget - do not add them to `boardCap`.

### Suggested order (value / effort)

| Step | Work | Effort | Payoff |
| --- | --- | --- | --- |
| 1 | Simplify 2027 JSON -> jobs + `detectAts()` on URLs | S | +5k live internships, more tracked boards |
| 2 | VolunteerConnector -> jobs (`kind=volunteer`) | S | +500 live volunteer roles, first non-job lane |
| 3 | Adzuna + Jooble keys (env only) | XS | LinkedIn/Indeed-class coverage, Algeria |
| 4 | Working Nomads + Djinni + WordPress Jobs feeds | S | +~1k remote/tech rows |
| 5 | Idealist API (after approval) | M | 100k volunteer opportunities |
| 6 | LinkedIn guest scraper (rate-limited) | M | freshest global listings, ToS risk |
| 7 | JobSpy sidecar for Indeed/Glassdoor | L | coverage of the boards that block fetch |
| 8 | Scholarships table + 6 best feeds | M | a new lane, not more job rows |

---

## 7. Probe log (the rows that decided the tables above)

```
200  LinkedIn guest            50 cards, 28 KB
200  Simplify 2027           17,799 rows / 5,128 active / 13.3 MB
200  Simplify New-Grad       12.6 MB
200  VolunteerConnector      514 results, JSON, next page
200  Idealist docs           listings API, key by e-mail
200  Greenhouse/Lever/Ashby/SR/Recruitee/Teamtailor/Workable
200  RemoteOK 862 KB · Remotive 300 KB · Arbeitnow 2.1 MB · Jobicy 794 KB · Himalayas 150 KB
200  JobTech · HN Algolia 197 KB · WWR RSS 1.07 MB · WordPress Jobs 32 KB
200  Working Nomads 179 KB · Djinni 70 KB · MyCareersFuture 20 KB
200  Bayt DZ · Ouedkniss · Emploitic · Rekrute · Keejob · Wuzzuf · Akhtaboot · NaukriGulf
200  Kariyer · Superjob · PNet · Jobberman · BrighterMonday · Kalibrr · Daijob · Internshala
200  Dice · SimplyHired · GovernmentJobs · Welcome to the Jungle · Wellfound · HelloWork · XING
200  Job Bank CA · EURES · InfoJobs ES · AIESEC · Catchafire · Volunteer.gov · AllForGood
406  ReliefWeb RSS           "Blocked due to bot activity" (was 200 yesterday)
401  USAJobs                 needs API key
403  Indeed / Glassdoor / ZipRecruiter / Monster / CareerBuilder / StepStone / SEEK / JobStreet
403  Reddit JSON + RSS (needs OAuth) · UNV (bot challenge) · Peace Corps · Devex · CharityJob
404  Ouckah · JobFunnel repo · python.org/jobs/rss · UNV RSS · NoDesk feed · Tanqeeb path
```

Nothing in this document changed a provider, a table, or the running server.
