# Source research: internships, scholarships, volunteering, and the big boards

Probed on 2026-12-02 from this server with a normal browser user agent.
Status is what the endpoint actually answered, not what a blog post says.
Nothing here is wired into the app yet.

## 1. Internships and new-grad (the strongest find)

| Source | Endpoint | Answer |
| --- | --- | --- |
| SimplifyJobs/Summer2026-Internships | `raw.githubusercontent.com/SimplifyJobs/Summer2026-Internships/dev/.github/scripts/listings.json` | 200, 416 KB, 17,756 rows, **5,103 active + visible** |
| SimplifyJobs/New-Grad-Positions | `raw.githubusercontent.com/SimplifyJobs/New-Grad-Positions/dev/.github/scripts/listings.json` | 200, 369 KB |
| vanshb03/Summer2026-Internships | `.../dev/README.md` | 200, markdown table |
| speedyapply/2026-AI-College-Jobs | `.../main/README.md` | 200, markdown table |

Row shape of the Simplify JSON (one row, trimmed):

```json
{ "source": "Simplify", "category": "Software", "company_name": "Sigma Computing",
  "title": "Software Engineer - New Grad Program", "active": false, "terms": ["N/A"],
  "date_posted": 1775456189, "url": "https://job-boards.greenhouse.io/sigmacomputing/jobs/7690411003",
  "locations": ["SF","NYC"], "sponsorship": "Other", "degrees": ["Bachelor's","Master's"] }
```

Why this one is worth doing first:

- JSON, no key, no scraping, no HTML parsing.
- `url` points at the employer's own ATS (greenhouse/lever/ashby/workday), so the same
  URL can seed a **company board** in the directory (`companies` table) instead of only
  adding one more copy of a posting. Our ATS adapters already fetch those boards.
- `sponsorship` and `degrees` map onto fields the scorer can use later.
- It is a maintained list, refreshed daily by its maintainers.

Caveat: no description text — the posting body still comes from the ATS once the board is
tracked, or the row is indexed as a title-only stub.

## 2. Scholarships

| Source | Endpoint | Answer |
| --- | --- | --- |
| Scholarships for Development | `scholars4dev.com/feed/` | 200, 10 live items, developing-country focus |
| Opportunity Desk | `opportunitydesk.org/feed/` | 200, 10 live items, scholarships + fellowships + internships |
| Chevening | `chevening.org/feed/` | 200, WordPress news feed, low volume |
| Nature Careers | `nature.com/naturejobs/science/rss` | 200, PhD/postdoc roles |

Dead or gated (checked, do not chase): `scholarshipportal.com` 403, `findaphd.com` 403
(Cloudflare), `academicpositions.com` 403 (Cloudflare), `scholarship-positions.com` 301
with no feed at the target, EURAXESS `/api/jobs` 404 (site rebuilt).

These are announcement feeds, not structured postings: each item is an article about a
scholarship, with the deadline in the body. They add a **Scholarships** lane rather than
more rows in the job index. If we want them in Sift, they need their own table and a
deadline parser; pushing them through the job merger would pollute the feeds with
articles that have no employer or location.

## 3. Volunteering

| Source | Endpoint | Answer |
| --- | --- | --- |
| ReliefWeb jobs | `reliefweb.int/jobs/rss.xml` | 200, 20 current humanitarian roles |
| ReliefWeb volunteer facet | `reliefweb.int/jobs/rss.xml?advanced-search=%28TP71%29` | 200, but returns the same list as the unfiltered feed — the facet code needs checking |
| ReliefWeb API v2 | `api.reliefweb.int/v2/jobs` | 403: needs an approved `appname` (free, request by email) |

Not usable: `unv.org/rss/job-openings` returns a bot-challenge page, `idealist.org` has no
public feed (404 on `/rss` and `/api`), `volunteermatch.org` API redirects to a partner
page, `impactpool.org/rss` and `unjobs.org/rss` are 404.

ReliefWeb is the one to take: one RSS reader we already have, real postings, and the
humanitarian sector overlaps with the volunteer/field work people actually search for.

## 4. LinkedIn, Indeed, Dossier

- **LinkedIn** — the Job Posting API is closed to new partnerships (Microsoft Learn
  states it is not accepting new partners; Apply Connect is the ATS route). The public
  `jobs-guest/jobs/api/seeMoreJobPostings` endpoint now answers with a JavaScript
  challenge, not job cards. There is no lawful public search feed.
- **Indeed** — the Publisher API was closed to sign-ups in 2020, marked deprecated in
  2023 and stopped answering in 2024. `indeed.com/rss` answers 404 today. No read API
  replaced it.
- **Dossier** — `dossier.aien.me` (AGPL, `github.com/AienTech/dossier`) is not a job
  board. It is a self-hosted resume/cover-letter/application tracker: nothing to index,
  and it is a peer product rather than a source.

Honest ways to see those listings without scraping:

| Service | Covers | Access |
| --- | --- | --- |
| Jooble | 69 countries, aggregates LinkedIn/Indeed-class listings, includes Algeria | free API key |
| Adzuna | 16 countries (UK/DE/FR/NL/...), structured JSON | free API key |
| JSearch (RapidAPI) | Google-for-Jobs results incl. LinkedIn, Indeed, Glassdoor | paid per call |

The first two already have adapters in `providers/`; they are off only because the key is
missing. That is the cheapest way to cover the big boards, and it is legal.

## 5. Algeria and MENA

`bayt.com/en/algeria/jobs`, `tanqeeb.com` and `optioncarriere.dz` answer 200 as HTML
(scraping, rate-limited, no feed). `emplotic.com` did not answer from this host at all
(connection failure), so it cannot be verified from here. Jooble's Algeria index, once a
key exists, is the least fragile option.

## 6. Order I would add them in

1. Simplify internships + new-grad JSON. Highest value per line of code: structured,
   maintained, and it can grow the tracked-board directory instead of just the index.
2. ReliefWeb RSS. One reader, real postings, humanitarian/volunteer coverage.
3. Jooble + Adzuna keys. Covers the LinkedIn/Indeed-class listings and Algeria legally,
   with code that is already written and tested.
4. Scholarships (scholars4dev, Opportunity Desk) last, and in their own lane — they need
   a deadline model, not the job merger.

## 7. Shape of the work when we do it

All of 1-3 fit the existing `Provider` interface (`fetch(ctx) => JobInput[]`):

- Simplify: fetch JSON, map `company_name`/`title`/`locations`/`url`/`date_posted`,
  skip `active === false`, and hand the board URL to `detectAts()` for the directory.
- ReliefWeb: reuse `core/rss.ts`, strip the HTML body, take `pubDate` as `posted_at`.
- Jooble/Adzuna: already implemented; they need env keys only.

No new dependencies for any of them.
