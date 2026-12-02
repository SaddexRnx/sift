import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { api, timeAgo, useApi } from '../api.ts';
import { LANGUAGES, nfmt, tr } from '../i18n.ts';
import { Icon } from '../ui.tsx';
import { toggleMode, useTheme } from '../theme.ts';

type Boot = { needsSetup: boolean; registration: string; jobs: number; sources: number; providers: number; version: string };
type PublicStats = { jobs: number; open: number; sources: number; companies: number; lastScan: string | null; generatedAt: string };
type NavLink = { href: string; label: string; to?: string };

type LandingProps = {
  lang: string;
  onLang: (lang: string) => void;
  registration?: string;
};

const NAV: NavLink[] = [
  { href: '/jobs', label: 'Open roles', to: '/jobs' },
  { href: '/openings', label: 'Openings', to: '/openings' },
  { href: '/updates', label: 'Updates', to: '/updates' },
  { href: '#method', label: 'Method' },
  { href: '#features', label: 'Features' },
  { href: '/install', label: 'Install', to: '/install' },
  { href: '#faq', label: 'FAQ' },
];
const FOOTER_NAV: NavLink[] = [...NAV.slice(0, 4), { href: '#compare', label: 'Compare' }, NAV[5], NAV[6]];

const SOURCES = [
  'Greenhouse', 'Ashby', 'Lever', 'Workable', 'SmartRecruiters', 'Recruitee',
  'Teamtailor', 'BambooHR', 'Breezy', 'Personio', 'Workday', 'Arbeitnow',
  'Remotive', 'Himalayas', 'Remote OK', 'Jobicy', 'Working Nomads', 'Hacker News',
  'RemoteJobs.org', 'YubHub',
] as const;

const STEPS = [
  {
    no: '01',
    title: 'Discover',
    body: '{n} adapters read company ATS boards and public feeds. A company can be added by name or careers URL, and every source stays attached to the record.',
    meta: '{n} adapters · keyed extras optional',
  },
  {
    no: '02',
    title: 'Verify',
    body: 'Liveness is checked per posting: expiry phrases in English, German and French, redirects, and a body that was only a stub. A dead link is marked gone.',
    meta: 'per posting, not per board',
  },
  {
    no: '03',
    title: 'Score',
    body: '5 gates can veto before 5 weighted dimensions: role 35, skills 30, location 20, comp 10, freshness 5. Any failed gate caps the score at 35. Every point has a rule behind it.',
    meta: 'rules first · model opt-in',
  },
  {
    no: '04',
    title: 'Track',
    body: 'States are append-only events. The pipeline is a view over that log, and Insights turns it into reply rate per source. That is the only metric that says whether a board is worth your time.',
    meta: 'new → saved → applied → interview → offer',
  },
] as const;

const FEATURES = [
  {
    span: 5, kicker: 'Provenance',
    title: 'Original sources, kept',
    body: 'Greenhouse, Ashby, Lever, Workable, SmartRecruiters and more, alongside public feeds. A company can be added by name or careers URL. Every source stays attached to the record.',
    proof: 'ATS boards + public feeds',
  },
  {
    span: 7, kicker: 'The receipt', plate: 'score',
    title: 'A score with a receipt',
    body: '5 weighted dimensions and 5 gates. The job page names the rule that fired, the CV line that proves a skill, and the gap you should not claim.',
    proof: 'weights 35 / 30 / 20 / 10 / 5',
  },
  {
    span: 4, kicker: 'Dedupe',
    title: 'Duplicate folding you can audit',
    body: 'Identity is never merged. A cross-board duplicate folds only when the bodies are near-identical and the titles share their words. The richest description wins; the earliest date stays.',
    proof: 'simhash ≤ 10 · title overlap',
  },
  {
    span: 4, kicker: 'Liveness',
    title: 'Liveness per posting',
    body: 'The URL is fetched and read for expiry language, redirects and dropped posting ids. A stale listing is marked gone, not left to rot in your feed.',
    proof: 'EN · DE · FR expiry checks',
  },
  {
    span: 4, kicker: 'The draft',
    title: 'Letters from your CV, not the void',
    body: 'Cover letters are drafted locally from quoted CV lines and the posting. The model is a second opinion you switch on, never the source of a fact.',
    proof: 'works with no model key',
  },
  {
    span: 5, kicker: 'The kit',
    title: 'The whole application',
    body: 'CV and letter as monochrome PDFs, an ATS read-back of the PDF, an application email, an interview kit, a recruiter note and an offer script.',
    proof: 'PDF · ATS · email · interview',
  },
  {
    span: 7, kicker: 'The log',
    title: 'A pipeline that remembers',
    body: 'States are append-only events, so the history cannot quietly rewrite itself. Reply rate per source tells you where the effort actually pays.',
    proof: 'append-only state log',
  },
  {
    span: 4, kicker: 'Privacy',
    title: 'Install it, and it is yours',
    body: 'Read the public index without an account. When you want the whole engine, Install runs it on the machine you chose. Profiles, notes and applications never sit in a vendor cloud.',
    proof: 'public first · private when you choose',
  },
  {
    span: 8, kicker: 'Language',
    title: 'A second language, on your terms',
    body: 'The interface is written in English and French, not machine-translated. AI posting translation is opt-in, off by default, cached, and only runs for the posting you open, never as a sweep.',
    proof: 'FR / EN · AI translation off by default',
  },
] as const;

function ScorePlate() {
  return (
    <div className='land-score-plate' aria-hidden='true'>
      <div className='land-score-plate-head'>
        <span>{tr('Worked example')}</span>
        <b>86<small>/100</small></b>
      </div>
      <div className='land-score-plate-rows'>
        {SIEVE.map((row) => (
          <div className='land-score-plate-row' key={row.label}>
            <span>{tr(row.label)}</span>
            <i><em style={{ width: row.width + '%' }} /></i>
            <b>{row.points}</b>
          </div>
        ))}
      </div>
      <div className='land-score-plate-foot'>
        <span><i className='land-score-dot' />{tr('5 gates passed')}</span>
        <span>{tr('rules first')}</span>
      </div>
    </div>
  );
}

const SMALL = [
  'Source health: last success, yield, latency and failure class',
  'A sweep every 6 hours, or none at all',
  '⌘K command palette',
  '10 colorways, each with light and dark',
  'PDF exports in the browser',
  'No external fonts or trackers',
  'French and English interface',
  'Public roles open in your mail client',
] as const;

const COMPARE = [
  { label: 'Where the posting lives', usual: 'A repost, often stripped of salary and company', sift: 'The company’s ATS or feed, with the source kept' },
  { label: 'One role, many rows', usual: 'Duplicates spread across 6 boards', sift: 'Merged only when the body proves it' },
  { label: 'How fit is scored', usual: 'A relevance number you cannot open', sift: '5 dimensions and gates, with the rule named' },
  { label: 'What AI costs you', usual: 'Ranking models between you and the pile', sift: 'Rules first; scoring costs zero; models opt-in' },
  { label: 'Where your CV goes', usual: 'Someone else’s cloud', sift: 'The machine you chose' },
  { label: 'What happens when a job dies', usual: 'The listing quietly stays up', sift: 'Checked per posting and marked gone' },
  { label: 'What the pipeline remembers', usual: 'A saved list and a status', sift: 'An append-only log and reply rate per source' },
  { label: 'Who owns the roadmap', usual: 'The vendor’s account', sift: 'Your server, your call' },
  { label: 'The setup', usual: 'A sign-up in a minute', sift: 'Read the index now; Install is a separate decision' },
] as const;

const TRADEOFFS = [
  'You choose the sources. Sift will not scrape LinkedIn, Indeed or Glassdoor; their terms forbid it, and a ban is not a feature.',
  'The public index is read-only and free. The full engine only exists when someone runs the server.',
  'You decide when to spend a token. The model is a tool, not the engine.',
] as const;

const FAQ = [
  {
    q: 'Do I need an account to browse?',
    a: 'No. The public reading room shows the index without an account, a CV or any setup. Filter it, open a role, and use the original posting to apply. An account only adds your private workspace: your profile, scores, notes and pipeline.',
  },
  {
    q: 'Where do the offers come from?',
    a: 'Every role is read from the place it was published: a company ATS board such as Greenhouse, Ashby or Lever, or a public feed. Sift keeps the source attached and links back to the original. It does not scrape LinkedIn, Indeed or Glassdoor.',
  },
  {
    q: 'Can I email a company from here?',
    a: 'When the posting itself publishes an email address, the role page opens a prefilled message in your own mail app. Sift never sends the message, never stores it, and never invents an address. When no address is published, use the original posting.',
  },
  {
    q: 'Do the numbers update?',
    a: 'Yes. The counts on this page read from the live index and refresh every 30 seconds. A sweep that finds new postings changes the number without a reload.',
  },
  {
    q: 'Does it hide the source?',
    a: 'No. Every record keeps the URL it came from, and the page links back to the original posting. The public view shows the posting, not a private verdict.',
  },
  {
    q: 'Is the interface translated?',
    a: 'English and French are written by hand. AI translation of job postings is a separate opt-in, off by default, cached per posting.',
  },
  {
    q: 'Do I need an AI key?',
    a: 'No. Browsing never needs one. Discovery, deduplication, scoring, cover letters, PDFs and the pipeline work without one; a model key only unlocks optional scoring and drafting.',
  },
] as const;

const SIEVE = [
  { label: 'Role', points: 31, max: 35, width: 89 },
  { label: 'Skills', points: 26, max: 30, width: 87 },
  { label: 'Place', points: 18, max: 20, width: 90 },
  { label: 'Pay', points: 7, max: 10, width: 70 },
  { label: 'Fresh', points: 4, max: 5, width: 80 },
] as const;

function Mark() {
  return (
    <span className='land-mark' aria-hidden='true'>
      <i /><i /><i /><i /><i />
    </span>
  );
}

function Tally({ value }: { value: number }) {
  const [shown, setShown] = useState(0);
  const shownRef = useRef(0);
  useEffect(() => {
    const from = shownRef.current;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      shownRef.current = value;
      setShown(value);
      return;
    }
    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / 900);
      const eased = 1 - Math.pow(1 - t, 4);
      const next = Math.round(from + (value - from) * eased);
      shownRef.current = next;
      setShown(next);
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return <>{nfmt(shown)}</>;
}

function SectionHead({ no, label, title, lead }: { no: string; label: string; title: ReactNode; lead?: string }) {
  return (
    <header className='land-section-head'>
      <div className='land-section-marker'>
        <span>{no}</span>
        <span>{tr(label)}</span>
      </div>
      <h2>{title}</h2>
      {lead && <p className='land-section-lead'>{tr(lead)}</p>}
    </header>
  );
}

export default function Landing({ lang, onLang }: LandingProps) {
  const [boot, setBoot] = useState<Boot | null>(null);
  const [stats, setStats] = useState<PublicStats | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const progress = useRef<HTMLDivElement>(null);
  const burger = useRef<HTMLButtonElement>(null);
  const theme = useTheme();
  const latest = useApi<{ jobs: { id: number; title: string; company: string; location: string | null; remote: number; source: string; posted_at: string | null; first_seen_at: string }[]; total: number }>('/api/public/jobs?limit=3&sort=new&facets=0');

  useEffect(() => {
    let alive = true;
    api<Boot>('/api/bootstrap').then((value) => { if (alive) setBoot(value); }).catch(() => {});
    const load = () => api<PublicStats>('/api/public/stats')
      .then((value) => { if (alive) setStats(value); })
      .catch(() => {});
    load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') load();
    }, 30_000);
    const onVisible = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  useEffect(() => {
    const html = document.documentElement;
    html.classList.add('landing-scroll');
    const bar = progress.current;
    let frame = 0;
    const paint = () => {
      frame = 0;
      if (!bar) return;
      const max = html.scrollHeight - html.clientHeight;
      bar.style.transform = `scaleX(${max > 0 ? html.scrollTop / max : 0})`;
    };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(paint); };
    paint();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      html.classList.remove('landing-scroll');
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const header = document.querySelector<HTMLElement>('.land-header');
    const focusable = header
      ? Array.from(header.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), select, [tabindex]:not([tabindex="-1"])')).filter((el) => el.offsetParent !== null)
      : [];
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenuOpen(false);
        requestAnimationFrame(() => burger.current?.focus());
        return;
      }
      if (event.key !== 'Tab' || !focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (event.shiftKey && (active === first || !header?.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    const onResize = () => { if (window.innerWidth > 980) setMenuOpen(false); };
    document.documentElement.classList.add('land-menu-open');
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    return () => {
      document.documentElement.classList.remove('land-menu-open');
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
    };
  }, [menuOpen]);

  const jobsCount = stats?.jobs ?? boot?.jobs ?? 0;
  const sourcesCount = stats?.sources ?? boot?.sources ?? 0;
  const countsReady = Boolean(stats || boot);
  const providerCount = boot?.providers ?? 28;
  const openCount = stats?.open ?? latest.data?.total ?? 0;

  return (
    <div className='landing' id='top'>
      <a className='skip-link' href='#main'>{tr('Skip to content')}</a>
      <div className='land-progress' ref={progress} aria-hidden='true' />
      {menuOpen && <button type='button' tabIndex={-1} className='land-scrim' aria-label={tr('Close menu')} onClick={() => { setMenuOpen(false); requestAnimationFrame(() => burger.current?.focus()); }} />}
      <header className='land-header'>
        <a className='land-brand' href='#top' aria-label={tr('Sift home')}>
          <Mark />
          <span className='land-wordmark'>Sift</span>
          <span className='land-brand-note'>{tr('self-hosted job index')}</span>
        </a>
        <button
          ref={burger}
          type='button'
          className='land-burger'
          aria-expanded={menuOpen}
          aria-controls='land-nav'
          onClick={() => setMenuOpen((open) => !open)}
        >
          <Icon name={menuOpen ? 'x' : 'menu'} size={16} />
          <span className='sr-only'>{menuOpen ? tr('Close menu') : tr('Open menu')}</span>
        </button>
        <nav className={`land-nav${menuOpen ? ' is-open' : ''}`} id='land-nav' aria-label={tr('Main navigation')}>
          <div className='land-nav-links'>
            {NAV.map((item) => item.to
              ? <Link key={item.href} to={item.to} onClick={() => setMenuOpen(false)}>{tr(item.label)}</Link>
              : <a key={item.href} href={item.href} onClick={() => setMenuOpen(false)}>{tr(item.label)}</a>)}
          </div>
          <div className='land-nav-tools'>
            <label className='land-lang'>
              <span className='sr-only'>{tr('Language')}</span>
              <select value={lang} onChange={(event) => onLang(event.target.value)} aria-label={tr('Language')}>
                {LANGUAGES.map((language) => <option key={language.code} value={language.code}>{language.native}</option>)}
              </select>
            </label>
            <button
              type='button'
              className='land-icon-btn'
              onClick={toggleMode}
              aria-label={theme.mode === 'dark' ? tr('Switch to light mode') : tr('Switch to dark mode')}
              title={theme.mode === 'dark' ? tr('Switch to light mode') : tr('Switch to dark mode')}
            >
              <Icon name={theme.mode === 'dark' ? 'sun' : 'moon'} size={16} />
            </button>
            <Link className='land-signin' to='/auth'>{tr('Sign in')}</Link>
            <Link className='land-btn land-btn-primary land-btn-sm' to='/jobs'>{tr('Browse roles')}</Link>
          </div>
        </nav>
      </header>

      <main id='main' tabIndex={-1}>
        <section className='land-hero' aria-labelledby='land-title'>
          <div className='land-hero-copy'>
            <p className='land-kicker land-anim a1'>
              <span className='land-kicker-rule' />
              {tr('A self-hosted job index')}
            </p>
            <h1 className='land-h1' id='land-title'>
              <span className='land-line'><span className='land-anim a2'>{tr('The posting,')}</span></span>
              <span className='land-line'><span className='land-anim a3'>{tr('not')} <em>{tr('the repost')}</em></span></span>
            </h1>
            <p className='land-deck land-anim a4'>
              {tr('Job boards are a lossy middleman. Sift crawls the company’s own board, keeps every source, merges the duplicates, and shows the rule behind every score. Your CV stays on the machine you point the domain at.')}
            </p>
            <div className='land-actions land-anim a5'>
              <Link className='land-btn land-btn-primary' to='/jobs'>{tr('Browse open roles')}<Icon name='arrowRight' size={16} /></Link>
              <Link className='land-btn land-btn-quiet' to='/openings'>{tr('Internships, training, volunteering')}<Icon name='arrowRight' size={16} /></Link>
          <a className='land-btn land-btn-quiet' href='#method'>{tr('Read the method')}<Icon name='arrowDown' size={16} /></a>
            </div>
            <p className='land-micro land-anim a6'>
              <span>{tr('No account to read')}</span><i />
              <span>{tr('Every role links to its source')}</span><i />
              <span>{tr('Filter by market, level and pay')}</span>
            </p>
          </div>

          <figure
            className='land-figure land-anim a4'
            aria-label={tr('Diagram: several reposts collapse into one original posting with a five-part score.')}
          >
            <div className='land-ghosts' aria-hidden='true'>
              <div className='land-ghost ghost-a'><span>{tr('REPOST')}</span><b>{tr('Staff Platform Engineer')}</b><em>{tr('aggregator · no salary')}</em></div>
              <div className='land-ghost ghost-b'><span>{tr('REPOST')}</span><b>{tr('Staff Platform Engineer')}</b><em>{tr('same role · 6 boards')}</em></div>
              <div className='land-ghost ghost-c'><span>{tr('REPOST')}</span><b>{tr('Staff Platform Engineer')}</b><em>{tr('no source named')}</em></div>
            </div>
            <div className='land-record'>
              <div className='land-record-top'>
                <span>{tr('Original source')}</span>
                <span className='land-record-id'>GREENHOUSE · 4821</span>
              </div>
              <div className='land-record-body'>
                <p className='land-record-title'>{tr('Staff Platform Engineer')}</p>
                <p className='land-record-company'>Northwind <span>·</span> Berlin, DE <span>·</span> {tr('Remote')}</p>
                <div className='land-record-rule' />
                <div className='land-record-score'>
                  <div><b>86</b><span>/100</span></div>
                  <em>{tr('strong fit')}</em>
                </div>
                <div className='land-sieve'>
                  {SIEVE.map((row) => (
                    <div className='land-sieve-row' key={row.label}>
                      <span className='land-sieve-label'>{tr(row.label)}</span>
                      <span className='land-sieve-bar'><i style={{ width: `${row.width}%` }} /></span>
                      <span className='land-sieve-points'>{row.points}/{row.max}</span>
                    </div>
                  ))}
                </div>
                <div className='land-record-foot'>
                  <span><i />{tr('4 gates cleared')}</span>
                  <span>{tr('1 to weigh')}</span>
                </div>
              </div>
              <div className='land-stamp' aria-hidden='true'>{tr('ORIGINAL')}</div>
            </div>
            <figcaption>{tr('An illustrated record. The counts above are live; this card is a diagram.')}</figcaption>
          </figure>

          <div className='land-stats land-anim a6' role='group' aria-label={tr('Live index statistics')}>
            <div>
              <b>{countsReady ? <Tally value={jobsCount} /> : '…'}</b>
              <span>{tr('postings indexed')}<em className='land-live' title={tr('Updates automatically')}><i aria-hidden='true' />{tr('live')}</em></span>
            </div>
            <div><b>{countsReady ? <Tally value={sourcesCount} /> : '…'}</b><span>{tr('sources in the index')}</span></div>
            <div><b>{providerCount}</b><span>{tr('adapter families')}</span></div>
            <div><b>0</b><span>{tr('trackers, keys or accounts needed to read')}</span></div>
          </div>
        </section>

        <section className='land-ticker-wrap' aria-label={tr('Sources on call')}>
          <div className='land-ticker-head'>
            <span>{providerCount} {tr('adapters')}</span>
            <span className='land-ticker-rule' aria-hidden='true' />
            <span>{tr('some feeds need a free key')}</span>
          </div>
          <div className='land-ticker'>
            <ul className='land-ticker-track'>
              {SOURCES.map((source) => <li key={source}>{source}<i aria-hidden='true'>·</i></li>)}
            </ul>
          </div>
        </section>

        <section className='land-section land-why' id='why'>
          <div className='land-why-grid'>
            <div className='land-why-title'>
              <p className='land-section-marker'><span>01</span><span>{tr('Why this exists')}</span></p>
              <h2>{tr('A repost is not')}<br /><em>{tr('a posting')}</em></h2>
            </div>
            <div className='land-why-copy'>
              <p className='land-lead'>
                {tr('The same role appears on 6 boards, stripped of its salary, its team and sometimes its company. Sift starts where the job actually lives: a Greenhouse board, a Lever account, a company’s own feed. The source stays attached.')}
              </p>
              <p>
                {tr('Duplicates fold only when the body proves it. The richer description wins, the earliest date is kept, and every source stays attached. When a listing dies, the page says so instead of quietly keeping a ghost.')}
              </p>
            </div>
            <aside className='land-why-note'>
              <span className='land-note-mark'>“</span>
              <p>{tr('The index is shared. The pipeline is private. The machine is yours.')}</p>
              <span className='land-note-source'>{tr('The rule behind the ledger')}</span>
            </aside>
          </div>
        </section>

        <section className='land-section land-method' id='method'>
          <SectionHead
            no='02'
            label='The method'
            title={<>{tr('Four moves.')} <em>{tr('No magic')}</em></>}
            lead='Rules run before models. The cheap checks happen first, so a token is only spent where a person has already opted in.'
          />
          <ol className='land-steps'>
            {STEPS.map((step) => (
              <li className='land-step' key={step.no}>
                <span className='land-step-no'>{step.no}</span>
                <div className='land-step-body'>
                  <h3>{tr(step.title)}</h3>
                  <p>{tr(step.body, { n: providerCount })}</p>
                  <span className='land-step-meta'>{tr(step.meta, { n: providerCount })}</span>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <section className='land-section land-features' id='features'>
          <SectionHead
            no='03'
            label='The working index'
            title={<>{tr('One desk, from board to offer.')}<br /><em>{tr('Every part accounted for')}</em></>}
            lead='The index, the score, the letter, the interview kit and the log share one record.'
          />
          <div className='land-feature-grid'>
            {FEATURES.map((feature, index) => (
              <article
                className={`land-feature land-span-${feature.span}${'plate' in feature ? ' land-feature-with-plate' : ''}`}
                key={feature.title}
              >
                <div className='land-feature-head'>
                  <span className='land-feature-no'>{String(index + 1).padStart(2, '0')}</span>
                  <span className='land-feature-kicker'>{tr(feature.kicker)}</span>
                </div>
                <div className='land-feature-copy'>
                  <h3>{tr(feature.title)}</h3>
                  <p>{tr(feature.body)}</p>
                </div>
                {'plate' in feature && <ScorePlate />}
                <div className='land-feature-foot'>
                  <span className='land-proof'>{tr(feature.proof)}</span>
                </div>
              </article>
            ))}
          </div>
          <div className='land-drawer'>
            <div className='land-drawer-head'>
              <p className='land-section-marker'><span>+</span><span>{tr('Also in the drawer')}</span></p>
              <h3>{tr('Small things that matter on a Tuesday')}</h3>
            </div>
            <ul className='land-small-list'>
              {SMALL.map((item) => <li key={item}><Icon name='check' size={16} />{tr(item)}</li>)}
            </ul>
          </div>
        </section>

        <section className='land-section land-compare' id='compare'>
          <SectionHead
            no='04'
            label='The comparison'
            title={<>{tr('A hosted board optimises for volume.')}<br /><em>{tr('Sift optimises for evidence')}</em></>}
            lead='An archetype, not a scoreboard. Individual boards differ; the trade-offs are the point.'
          />
          <div className='land-table-wrap'>
            <table className='land-table'>
              <caption className='sr-only'>{tr('Sift compared with a typical hosted job board')}</caption>
              <thead>
                <tr>
                  <th scope='col'>{tr('The question')}</th>
                  <th scope='col'>{tr('The usual board')}</th>
                  <th scope='col'>{tr('Sift')}</th>
                </tr>
              </thead>
              <tbody>
                {COMPARE.map((row) => (
                  <tr key={row.label}>
                    <th scope='row'>{tr(row.label)}</th>
                    <td className='land-cell-usual'><span className='land-cell-label'>{tr('The usual board')}</span><div className='land-cell-inner'><Icon name='x' size={16} /><span>{tr(row.usual)}</span></div></td>
                    <td className='land-cell-sift'><span className='land-cell-label'>{tr('Sift')}</span><div className='land-cell-inner'><Icon name='check' size={16} /><span>{tr(row.sift)}</span></div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className='land-footnote'>{tr('A generalisation about hosted boards and scrapers, not a claim about any single product.')}</p>
          <div className='land-tradeoffs'>
            <div className='land-tradeoffs-head'>
              <p className='land-section-marker'><span>!</span><span>{tr('The honest part')}</span></p>
              <h3>{tr('Where Sift asks more of you')}</h3>
            </div>
            <ul>
              {TRADEOFFS.map((item) => <li key={item}>{tr(item)}</li>)}
            </ul>
          </div>
        </section>

        <section className='land-section land-reading' id='browse'>
          <div className='land-reading-grid'>
            <div className='land-reading-copy'>
              <p className='land-section-marker'><span>05</span><span>{tr('The reading room')}</span></p>
              <h2>{tr('Read the index.')}<br /><em>{tr('Install nothing.')}</em></h2>
              <p className='land-lead'>
                {tr('The public reading room is the same index without the account, the CV or the setup. Search it, narrow it by market, level, pay and source, and open a role to read the posting itself.')}
              </p>
              <p>
                {tr('When a posting names a public email address, the role page opens a prefilled message in your own mail app. Sift never sends it, stores it, or invents an address. The original board is always one click away.')}
              </p>
              <div className='land-reading-notes'>
                <span><Icon name='globe' size={15} />{tr('No account required')}</span>
                <span><Icon name='sources' size={15} />{tr('Source kept on every row')}</span>
                <span><Icon name='mail' size={15} />{tr('Write from your own inbox')}</span>
              </div>
              <div className='land-actions'>
                <Link className='land-btn land-btn-primary' to='/jobs'>{tr('Browse open roles')}<Icon name='arrowRight' size={16} /></Link>
                <Link className='land-btn land-btn-quiet' to='/install'>{tr('Install')}</Link>
              </div>
            </div>
            <div className='land-reading-board' aria-busy={latest.loading}>
              <div className='land-reading-board-head'>
                <span>{tr('Latest in the index')}</span>
                <span className='land-live'><i aria-hidden='true' />{tr('live')}</span>
              </div>
              {latest.data?.jobs?.length ? (
                <div className='land-reading-list'>
                  {latest.data.jobs.map((role) => (
                    <Link className='land-reading-role' key={role.id} to={'/jobs/' + role.id}>
                      <span className='land-reading-role-source'>{role.source.replace(/[_-]+/g, ' ').toUpperCase()}</span>
                      <strong>{role.title}</strong>
                      <span className='land-reading-role-meta'>{role.company} · {role.location || tr('Location not given')} · {timeAgo(role.posted_at || role.first_seen_at)}</span>
                      <span className='land-reading-role-arrow' aria-hidden='true'><Icon name='arrow-right' size={15} /></span>
                    </Link>
                  ))}
                </div>
              ) : latest.error ? (
                <p className='land-reading-empty'>{tr('The index is quiet from here. Open the reading room to try again.')}</p>
              ) : (
                <div className='land-reading-skeleton' aria-hidden='true'><span /><span /><span /></div>
              )}
              <div className='land-reading-board-foot'>
                <Link to='/jobs'>
                  {latest.data ? tr('Browse all {n} roles', { n: nfmt(openCount) }) : tr('Browse the index')}
                  <Icon name='arrowRight' size={15} />
                </Link>
                <span>{tr('Newest first')}</span>
              </div>
            </div>
          </div>
        </section>

        <section className='land-section land-faq' id='faq'>
          <SectionHead
            no='06'
            label='Questions'
            title={<>{tr('The honest')} <em>{tr('answers')}</em></>}
            lead='The things worth knowing before you read a single role.'
          />
          <div className='land-faq-list'>
            {FAQ.map((item) => (
              <details className='land-faq-item' key={item.q}>
                <summary><span>{tr(item.q)}</span><Icon name='plus' size={16} /></summary>
                <p>{tr(item.a)}</p>
              </details>
            ))}
          </div>
        </section>

        <section className='land-cta' aria-labelledby='land-cta-title'>
          <div className='land-cta-lines' aria-hidden='true'><i /><i /><i /><i /><i /></div>
          <p className='land-section-marker'><span>07</span><span>{tr('Read it first')}</span></p>
          <h2 id='land-cta-title'>{tr('Stop reading')}<br /><em>{tr('the repost')}</em></h2>
          <p>{tr('Start with the public index. Browse the roles, open the original, write to the company. When you want the whole engine on your own machine, press Install.')}</p>
          <div className='land-actions'>
            <Link className='land-btn land-btn-primary' to='/jobs'>{tr('Browse open roles')}<Icon name='arrowRight' size={16} /></Link>
            <Link className='land-btn land-btn-quiet' to='/install'>{tr('Install')}</Link>
          </div>
          <span className='land-cta-note'>{tr('No account to browse · Install and the index runs on your machine')}</span>
        </section>
      </main>

      <footer className='land-footer'>
        <div className='land-footer-brand'>
          <a className='land-brand' href='#top' aria-label={tr('Sift home')}><Mark /><span className='land-wordmark'>Sift</span></a>
          <p>{tr('A self-hosted job index, built to be read.')}</p>
        </div>
        <nav className='land-footer-links' aria-label={tr('Footer navigation')}>
          {FOOTER_NAV.map((item) => item.to
            ? <Link key={item.href} to={item.to}>{tr(item.label)}</Link>
            : <a key={item.href} href={item.href}>{tr(item.label)}</a>)}
        </nav>
        <div className='land-footer-meta'>
          <span>v{boot?.version || '0.1.0'}</span>
          <span>{tr('The index is shared. The pipeline is private.')}</span>
          <span>
            <a href='https://github.com/SaddexRnx' target='_blank' rel='noreferrer noopener'>{tr('Built by SaddexRnx on GitHub')}</a>
          </span>
        </div>
      </footer>
    </div>
  );
}