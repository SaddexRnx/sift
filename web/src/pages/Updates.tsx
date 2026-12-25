import { useEffect, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { dfmt, tr } from '../i18n.ts';
import { Icon } from '../ui.tsx';
import PublicFooter from '../components/PublicFooter.tsx';
import PublicHeader from '../components/PublicHeader.tsx';

/**
 * The public ledger of what shipped. One entry per version, newest first, and
 * the honest third column: what was removed. The next version starts life as
 * an empty entry at the top of this list; nothing ships unannounced.
 *
 * The copy is stored in English and passed through tr() at render time, not
 * at module load — a language switch re-renders the whole page.
 */
type Entry = { kind: 'added' | 'changed' | 'fixed' | 'removed'; text: string };

type Release = {
  version: string;
  date: string; // ISO date of the release commit
  title: string;
  deck: string;
  entries: Entry[];
};

const RELEASES: Release[] = [
  {
    version: "v7",
    date: "2026-12-25",
    title: "A new address, and a visa filter.",
    deck: "Sift now lives at sift.sdxrnx.xyz. The job list learned what a real job hunt showed it was missing.",
    entries: [
      { kind: "added", text: "A visa filter on the job list: visa support, no sponsorship, or not mentioned. It is read from the wording of the posting, so check it before you apply." },
      { kind: "changed", text: "The address is now sift.sdxrnx.xyz. Old links are forwarded. Signed-in readers sign in once more, and likes kept in the browser on the old address do not follow." },
      { kind: "changed", text: "When one company lists the same title several times on a page, the newest shows and the others fold behind a button." },
      { kind: "changed", text: "The counts beside each filter are hidden while a filter is on, because they describe the whole index." },
      { kind: "fixed", text: "Pay published on Ashby boards is now read. It fills in as each board is scanned again." },
      { kind: "fixed", text: "A role asking six years of experience or more is no longer tagged Mid-level." },
      { kind: "fixed", text: "Places no longer read like codes, and Remote OK and We Work Remotely are spelled properly." },
      { kind: "removed", text: "Nothing." },
    ],
  },
  {
    version: "v6",
    date: "2026-12-13",
    title: "Fresher cards, fewer repeats, a faster site.",
    deck: "The deck was rebuilt around pay and freshness, the same job stops appearing twice, and thousands of company boards joined the crawl.",
    entries: [
      { kind: "added", text: "A new card: pay first, then up to three skills, years of experience and one line about the work." },
      { kind: "added", text: "Deck filters for the type of job and for postings that show pay." },
      { kind: "added", text: "6,493 more company boards, and DevITjobs UK." },
      { kind: "changed", text: "The deck only deals postings from the last seven days." },
      { kind: "changed", text: "The deck is easier to use on a phone." },
      { kind: "fixed", text: "The same job from two boards is shown once: 1,892 duplicates were merged, and old links still open." },
      { kind: "fixed", text: "Slow page reads no longer freeze the whole site." },
      { kind: "fixed", text: "Security holes that a member account or a typed address could reach are closed." },
      { kind: "removed", text: "Postings older than seven days are no longer dealt in the deck." },
    ],
  },
 {
 version: 'v5',
 date: '2026-12-11',
 title: 'The deck, and a way to narrow it.',
 deck: 'Thirty thousand postings, one card at a time, judged by dragging. What you keep is remembered on your device, and the hand can be narrowed to a country, a level or a week before it is dealt.',
 entries: [
 { kind: 'added', text: "The deck at /swipe is open to visitors: swipe right to keep a posting, left to pass, up to read it, or use the arrow keys. Drag the card, or press the buttons if dragging is not for you." },
 { kind: 'added', text: "The deck learns from what you keep: a country, a level, a pay band, remote or on-site, and the words in a title. A plain-English list of what it learned sits beside the cards, and any belief can be dropped in one click." },
 { kind: 'added', text: "Filters before the hand is dealt: where (remote, or any country this deal holds), up to which level, and how fresh - this week or this month. It says how many postings match, and clears in one click." },
 { kind: 'added', text: "Likes at /likes: everything you kept, newest first, with the date and whether the posting is still open. Remove one, or forget them all." },
 { kind: 'changed', text: "Filtering runs in your browser, after the page arrives. The request for a deal is the same for everyone: no country, no cookie and no identifier travels with it, so the server cannot tell who narrowed what." },
 { kind: 'changed', text: "Nothing about a visitor is stored on the server. Swipes, likes and filters live in this browser's storage and nowhere else." },
 { kind: 'removed', text: "Nothing. The desk is unchanged." },
 ],
 },
 {
 version: 'v4',
 date: '2026-12-03',
 title: 'A count of readers, kept without a dossier.',
 deck: 'An admin page that answers one question - how many people opened the index, and what they read - and stores nothing that could answer a different one.',
 entries: [
 { kind: 'added', text: "Analytics at /analytics, visible only to the admin: page views today, yesterday and this month, estimated distinct visitors, the daily bar chart, the most visited pages, the public/signed-in split and an hour-by-hour view of today." },
 { kind: 'added', text: "Visitors are estimated, never identified. The address behind a visit is hashed into a 64 KiB bitmap for that day, the bitmap answers whether this one has been seen before, and the address is dropped with the request. It reads 500 as 499." },
 { kind: 'added', text: "Export the page views as CSV, or delete every stored count with one button. Old counts are pruned automatically after 400 days." },
 { kind: 'changed', text: "Only a browser opening a page is counted: API calls, assets, 404s, redirects, prefetches and the admin's own visits are ignored, and so is a reader who sends Do Not Track." },
 { kind: 'changed', text: "The last cookie question settled: the only cookie set by a page view lasts two seconds and holds a 1, so a reload is not a second visit. No identifier, no third-party script, no country." },
 { kind: 'removed', text: "Nothing. The count adds to the desk; it does not replace anything." },
 ],
 },
 {
 version: 'v3',
date: '2026-12-02',
title: 'Four registers, one desk.',
deck: 'Scholarships, internships, training and volunteering now share a page. Adapters: 31 → 35; scholarships no longer pretend to be postings.',
entries: [
{ kind: 'added', text: 'Opportunities at /opportunities — four registers with live counts, search and a deadline stamp. Internships, training and volunteering open in the posting desk; scholarships link to the funder.' },
{ kind: 'added', text: 'The three posting registers — internships, training and volunteering — also open at /openings without an account, from the landing header or the public nav. Scholarships stay in the signed-in desk.' },
{ kind: 'added', text: 'Scholarships from five public feeds: Scholars4Dev, Scholarships Corner, Opportunities Circle, Opportunities for Africans and Opportunity Desk. Deadlines are read only when the sentence names one; a bare year in a headline never becomes a date.' },
{ kind: 'added', text: 'Simplify Summer 2027 internships (4,671 rows) and the New-Grad list (2,785), both refreshed hourly from the publisher’s own JSON. No key.' },
{ kind: 'added', text: 'VolunteerConnector (464 Canadian roles) and WordPress Jobs (9) as their own sources, so a volunteer role is never ranked as a paid job.' },
{ kind: 'changed', text: 'The Opportunities sweep runs twice a day inside the regular scan; the six-hour job sweep and its ranking are untouched.' },
{ kind: 'removed', text: 'Nothing. The four registers add to the Feed; they do not replace it.' },
],
},
  {
    version: 'v2',
    date: '2026-12-01',
    title: 'Three boards join the index, no key required.',
    deck: 'The crawl now reaches two national sources and one EU tech board directly from its own published data. Adapters: 28 → 31.',
    entries: [
      { kind: 'added', text: 'Bundesagentur für Arbeit — Germany’s largest job database, read with the developer key the office publishes itself. Detail text is fetched for the head of each sweep; the rest arrive as scored listing rows.' },
      { kind: 'added', text: 'Jobs Every Hour — employer-direct listings as plain JSON feeds. The two headline feeds are read fresh on every sweep; a directory of 26,000 facet feeds passes through a rotating slice, so the whole directory is seen over a week.' },
      { kind: 'added', text: 'NoFluffJobs — the EU tech board’s public search endpoint, with salary and seniority on the row. Monthly pay is annualized so it compares against every other posting in the index.' },
      { kind: 'changed', text: 'The Sources health table tracks the three new feeds like every other adapter: last success, yield, latency, failure class.' },
      { kind: 'changed', text: 'README and the doctor command report 31 adapters.' },
      { kind: 'removed', text: 'Nothing. No adapter, setting or endpoint was withdrawn.' },
    ],
  },
  {
    version: 'v1',
    date: '2026-11-29',
    title: 'The first release: the posting, not the repost.',
    deck: 'Everything the engine does today shipped in one piece: crawl, dedupe, score, and the desk that turns a posting into an application.',
    entries: [
      { kind: 'added', text: '31-source crawl: 11 ATS adapters queried per company (Greenhouse, Ashby, Lever, Workable, SmartRecruiters, Recruitee, Teamtailor, BambooHR, Breezy, Personio, Workday), 13 public feeds, JobTech open data, and Adzuna, Jooble and France Travail with a free key.' },
      { kind: 'added', text: 'Rules-first scoring: five weighted dimensions, five gates that veto first, and the receipt on every job page — the rule that fired and the CV line behind a skill.' },
      { kind: 'added', text: 'Cross-board dedupe you can audit: rows fold only when bodies are near-identical and titles share their words, and every source survives the merge.' },
      { kind: 'added', text: 'Liveness per posting: expiry phrases in English, German and French, redirects and dropped posting ids; a dead link is marked gone, not left to rot.' },
      { kind: 'added', text: 'The application workspace: tailored CV and cover letter as real PDFs written by the app, an ATS read-back of the exported file, the application email, the interview kit, the outreach note and the offer panel.' },
      { kind: 'added', text: 'The desk: append-only pipeline, follow-up cadence on day 7, 14 and 30, reply rate per source in Insights, CSV and JSON import, and Scout re-checking every 30 seconds.' },
      { kind: 'added', text: 'The public reading room at /jobs, the install manual, English and French written by hand, ten colorways in light and dark, and the ⌘K command palette.' },
      { kind: 'removed', text: 'Nothing — there was nothing to remove yet.' },
    ],
  },
];

const GROUP_LABEL: Record<Entry['kind'], string> = {
  added: 'Added',
  changed: 'Changed',
  fixed: 'Fixed',
  removed: 'Removed',
};

function Group({ kind, items }: { kind: Entry['kind']; items: Entry[] }) {
  if (!items.length) return null;
  return (
    <div className={`updates-group updates-${kind}`}>
      <p className='updates-group-label'>{tr(GROUP_LABEL[kind])}</p>
      <ul>
        {items.map((entry, i) => <li key={i}>{tr(entry.text)}</li>)}
      </ul>
    </div>
  );
}

function Release({ release }: { release: Release }) {
  const kinds = ['added', 'changed', 'fixed', 'removed'] as const;
  return (
    <section className='install-section' aria-label={`${release.version} — ${release.title}`}>
      <header className='install-section-head'>
        <span className='install-number'>{release.version}</span>
        <div>
          <p className='pub-kicker'><span className='pub-kicker-rule' aria-hidden='true' />{dfmt(release.date, { year: 'numeric', month: 'long', day: 'numeric' })}</p>
          <h2>{tr(release.title)}</h2>
        </div>
      </header>
      <div className='install-section-body'>
        <p className='updates-deck'>{tr(release.deck)}</p>
        {kinds.map((kind) => <Group key={kind} kind={kind} items={release.entries.filter((e) => e.kind === kind)} />)}
      </div>
    </section>
  );
}

function Block({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className='install-section'>
      <header className='install-section-head'>
        <span className='install-number' aria-hidden='true' />
        <div>
          <p className='pub-kicker'><span className='pub-kicker-rule' aria-hidden='true' />{label}</p>
          {children}
        </div>
      </header>
      <div className='install-section-body' />
    </section>
  );
}

export default function Updates({ lang, onLang }: { lang: string; onLang: (lang: string) => void }) {
  useEffect(() => {
    document.title = tr('Updates') + ' · Sift';
  }, [lang]);

  return (
    <div className='landing public-page updates-page'>
      <a className='skip-link' href='#main'>{tr('Skip to content')}</a>
      <PublicHeader lang={lang} onLang={onLang} current='updates' />

      <main className='pub-main updates-main' id='main' tabIndex={-1}>
        <section className='updates-hero'>
          <p className='pub-kicker'><span className='pub-kicker-rule' aria-hidden='true' />{tr('The changelog')}</p>
          <h1>{tr('Every update,')}<br /><em>{tr('on the record.')}</em></h1>
          <p className='updates-hero-deck'>
            {tr('Sift is one shared crawl and ten private desks, and it moves in versions. When a version ships, this page says exactly what was added, what changed, and what was taken out — nothing silent, nothing buried in a commit message.')}
          </p>
          <div className='pub-actions'>
            <a className='land-btn land-btn-primary' href='https://github.com/SaddexRnx/sift/releases' target='_blank' rel='noreferrer noopener'>{tr('Releases on GitHub')}<Icon name='external' size={14} /></a>
            <Link className='land-btn land-btn-quiet' to='/install'>{tr('Install the current version')}<Icon name='arrow-right' size={15} /></Link>
          </div>
        </section>

        <div className='updates-list'>
          {RELEASES.map((release) => <Release key={release.version} release={release} />)}
        </div>

        <Block label={tr('The next one')}>
          <p className='updates-next'>{tr('The next version is being written. When it ships, its entry goes at the top of this page — added, changed, removed — the same three columns, every time.')}</p>
        </Block>
      </main>

      <PublicFooter />
    </div>
  );
}
