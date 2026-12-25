import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useMatch, useSearchParams } from 'react-router-dom';
import { money, timeAgo, useApi, useDebounced } from '../api.ts';
import { count, countryName, nfmt, tr } from '../i18n.ts';
import { cleanLocation, Icon } from '../ui.tsx';
import PublicFooter from '../components/PublicFooter.tsx';
import PublicHeader from '../components/PublicHeader.tsx';
import PublicJobDetail from './PublicJobDetail.tsx';
import { sourceLabel } from '../core/sourceName';

export type PublicRole = {
  id: number;
  title: string;
  company: string;
  location: string | null;
  country: string | null;
  remote: number;
  employment_type: string | null;
  seniority: string | null;
  salary_min: number | null;
  salary_max: number | null;
  currency: string | null;
  posted_at: string | null;
  first_seen_at: string;
  canonical_url: string;
  apply_url: string | null;
  source: string;
  visa?: string | null;
  department: string | null;
  liveness: string;
};

type Facets = {
  total: number;
  countries: { code: string; n: number }[];
  cities: { location: string; country: string | null; n: number }[];
  seniorities: { seniority: string; n: number }[];
  remote: number;
  salary: number;
};

type JobsResponse = {
  jobs: PublicRole[];
  total: number;
  sources: { id: string; n: number }[];
  facets: Facets;
  hasMore: boolean;
  generatedAt: string;
};

const LEVELS = ['intern', 'junior', 'mid', 'senior', 'lead', 'principal', 'director', 'executive'];
const AGES = [1, 3, 7, 14, 30];

function levelLabel(level: string) {
  const labels: Record<string, string> = {
    intern: 'Intern',
    junior: 'Junior',
    mid: 'Mid-level',
    senior: 'Senior',
    lead: 'Lead',
    principal: 'Principal',
    director: 'Director',
    executive: 'Executive',
  };
  return tr(labels[level] || level);
}

function safeUrl(url?: string | null) {
  return url && /^https?:\/\//i.test(url) ? url : null;
}

function RemoteTag({ remote }: { remote: number }) {
  return <span className='pub-tag'>{remote ? tr('Remote') : tr('On-site')}</span>;
}

function RoleRow({ role }: { role: PublicRole }) {
  const pay = money(role.salary_min, role.salary_max, role.currency);
  const place = cleanLocation(role.location, role.country) || tr('Location not given');
  return (
    <Link className='pub-role' to={'/jobs/' + role.id}>
      <div className='pub-role-main'>
        <div className='pub-role-top'>
          <span className='pub-role-company'>{role.company}</span>
          <span className='pub-role-dot' aria-hidden='true'>·</span>
          <span>{sourceLabel(role.source)}</span>
        </div>
        <h2>{role.title}</h2>
        <div className='pub-role-tags'>
          <span className='pub-tag pub-tag-place'><Icon name='pin' size={13} />{place}</span>
          <RemoteTag remote={role.remote} />
          {role.seniority && <span className='pub-tag'>{levelLabel(role.seniority)}</span>}
          {role.visa === 'yes' && <span className='pub-tag'>{tr('Visa support')}</span>}
          {role.visa === 'no' && <span className='pub-tag'>{tr('No visa sponsorship')}</span>}
          {pay && <span className='pub-tag pub-tag-pay'><Icon name='wallet' size={13} />{pay}</span>}
        </div>
      </div>
      <div className='pub-role-side'>
        <time dateTime={role.posted_at || role.first_seen_at}>{timeAgo(role.posted_at || role.first_seen_at)}</time>
        <span className='pub-role-arrow' aria-hidden='true'><Icon name='arrow-right' size={17} /></span>
      </div>
    </Link>
  );
}

// One company often lists a title many times (separate openings, or reposts).
// The page shows the newest and folds the others behind a button.
function RoleGroup({ roles }: { roles: PublicRole[] }) {
  const [open, setOpen] = useState(false);
  const [first, ...rest] = roles;
  return (
    <>
      <RoleRow role={first} />
      {rest.length > 0 && (
        <button type='button' className='pub-more' aria-expanded={open} onClick={() => setOpen((value) => !value)}>
          {open ? tr('Show fewer') : tr('+{n} more with this title at {company}', { n: String(rest.length), company: first.company })}
        </button>
      )}
      {open && rest.map((role) => <RoleRow key={role.id} role={role} />)}
    </>
  );
}

function groupByTitle(rows: PublicRole[]): PublicRole[][] {
  const groups = new Map<string, PublicRole[]>();
  for (const role of rows) {
    const key = [role.company, role.title, role.location].join('|').toLowerCase();
    const group = groups.get(key);
    if (group) group.push(role); else groups.set(key, [role]);
  }
  return [...groups.values()];
}

function RailSection({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className='pub-filter-section'>
      <div className='pub-filter-head'>
        <h3>{title}</h3>
        {note && <span>{note}</span>}
      </div>
      {children}
    </section>
  );
}

function Skeleton() {
  return (
    <div className='pub-skeleton' aria-hidden='true'>
      {[0, 1, 2, 3, 4].map((i) => (
        <div key={i} className='pub-skeleton-row'>
          <span /><span /><span />
        </div>
      ))}
    </div>
  );
}

function PublicJobsList({ lang, onLang }: { lang: string; onLang: (lang: string) => void }) {
  const [params, setParams] = useSearchParams();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [showAllCountries, setShowAllCountries] = useState(false);
  const [showAllSources, setShowAllSources] = useState(false);
  const [countryQuery, setCountryQuery] = useState('');

  const q = params.get('q') || '';
  const city = params.get('city') || '';
  const countries = params.get('countries') || params.get('country') || '';
  const remote = params.get('remote') || '';
  const seniority = params.get('seniority') || '';
  const source = params.get('source') || '';
  const visa = params.get('visa') || '';
  const minSalary = Number(params.get('minSalary') || 0) || 0;
  const maxAge = Number(params.get('maxAge') || 0) || 0;
  const sort = params.get('sort') || 'new';
  const offset = Math.max(0, Number(params.get('offset') || 0) || 0);
  const limit = 24;

  const [qDraft, setQDraft] = useState(q);
  const [cityDraft, setCityDraft] = useState(city);
  const [salaryDraft, setSalaryDraft] = useState(minSalary);

  useEffect(() => setQDraft(q), [q]);
  useEffect(() => setCityDraft(city), [city]);
  useEffect(() => setSalaryDraft(minSalary), [minSalary]);

  const patch = useCallback((changes: Record<string, string | null>) => {
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      for (const [key, value] of Object.entries(changes)) {
        if (value === null || value === '') next.delete(key);
        else next.set(key, value);
      }
      if (!Object.prototype.hasOwnProperty.call(changes, 'offset')) next.delete('offset');
      return next;
    }, { replace: true });
  }, [setParams]);

  const debouncedQ = useDebounced(qDraft, 320);
  const debouncedCity = useDebounced(cityDraft, 420);
  const debouncedSalary = useDebounced(salaryDraft, 280);

  useEffect(() => {
    if (debouncedQ !== q) patch({ q: debouncedQ || null });
  }, [debouncedQ, q, patch]);
  useEffect(() => {
    if (debouncedCity !== city) patch({ city: debouncedCity || null });
  }, [debouncedCity, city, patch]);
  useEffect(() => {
    if (debouncedSalary !== minSalary) patch({ minSalary: debouncedSalary ? String(debouncedSalary) : null });
  }, [debouncedSalary, minSalary, patch]);

  const request = useMemo(() => {
    const next = new URLSearchParams(params);
    next.set('limit', String(limit));
    next.set('offset', String(offset));
    return '/api/public/jobs?' + next.toString();
  }, [params, offset]);

  const result = useApi<JobsResponse>(request);
  const { reload } = result;

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') reload();
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [reload]);

  const facets = result.data?.facets;
  const total = result.data?.total ?? facets?.total ?? 0;
  const generatedAt = result.data?.generatedAt;

  const selectedCountries = useMemo(
    () => countries.split(',').map((code) => code.trim().toUpperCase()).filter(Boolean),
    [countries]
  );

  const countryOptions = useMemo(() => {
    const all = facets?.countries || [];
    if (countryQuery.trim()) {
      const needle = countryQuery.trim().toLowerCase();
      return all.filter((row) => countryName(row.code, row.code).toLowerCase().includes(needle) || row.code.toLowerCase().includes(needle)).slice(0, 24);
    }
    const base = showAllCountries ? all.slice(0, 70) : all.slice(0, 10);
    for (const code of selectedCountries) {
      if (!base.some((row) => row.code === code)) {
        const found = all.find((row) => row.code === code);
        if (found) base.push(found);
      }
    }
    return base;
  }, [facets, countryQuery, showAllCountries, selectedCountries]);

  // A chosen market is a promise. The server already filters by country; this
  // second pass guarantees that a row from another market can never appear,
  // even if a cache, a stale response, or a future server bug tries.
  const shownJobs = useMemo(() => {
    const rows = result.data?.jobs || [];
    if (!selectedCountries.length) return rows;
    return rows.filter((role) => !!role.country && selectedCountries.includes(role.country.toUpperCase()));
  }, [result.data?.jobs, selectedCountries]);

  const cityOptions = useMemo(() => (facets?.cities || []).slice(0, 12), [facets]);
  const levelOptions = useMemo(() => {
    const available = new Set((facets?.seniorities || []).map((row) => row.seniority));
    return LEVELS.filter((level) => available.has(level));
  }, [facets]);
  const sourceOptions = useMemo(() => {
    const all = result.data?.sources || [];
    const base = showAllSources ? all.slice(0, 40) : all.slice(0, 8);
    if (source && !base.some((row) => row.id === source)) {
      const found = all.find((row) => row.id === source);
      if (found) base.push(found);
    }
    return base;
  }, [result.data?.sources, source, showAllSources]);

  const toggleCountry = (code: string) => {
    const next = new Set(selectedCountries);
    if (next.has(code)) next.delete(code); else next.add(code);
    patch({ countries: Array.from(next).join(',') || null, country: null });
  };

  // The counts beside each choice cover the whole index, so they only mean
  // something while nothing is filtered.
  const filtered = !!(q || city || countries || remote || seniority || source || visa || minSalary || maxAge);
  const visaLabel: Record<string, string> = { yes: tr('Visa support'), no: tr('No visa sponsorship'), unknown: tr('Visa not mentioned') };

  const activeChips: { key: string; label: string; clear: () => void }[] = [];
  if (visa) activeChips.push({ key: 'visa', label: visaLabel[visa] || visa, clear: () => patch({ visa: null }) });
  if (q) activeChips.push({ key: 'q', label: '“' + q + '”', clear: () => { setQDraft(''); patch({ q: null }); } });
  if (city) activeChips.push({ key: 'city', label: city, clear: () => { setCityDraft(''); patch({ city: null }); } });
  if (countries) activeChips.push({ key: 'countries', label: selectedCountries.map((code) => countryName(code, code)).join(', '), clear: () => patch({ countries: null, country: null }) });
  if (remote === '1') activeChips.push({ key: 'remote', label: tr('Remote'), clear: () => patch({ remote: null }) });
  if (remote === '0') activeChips.push({ key: 'onsite', label: tr('On-site'), clear: () => patch({ remote: null }) });
  if (seniority) activeChips.push({ key: 'seniority', label: levelLabel(seniority), clear: () => patch({ seniority: null }) });
  if (source) activeChips.push({ key: 'source', label: sourceLabel(source), clear: () => patch({ source: null }) });
  if (minSalary) activeChips.push({ key: 'salary', label: tr('{amount}+', { amount: nfmt(minSalary) }), clear: () => { setSalaryDraft(0); patch({ minSalary: null }); } });
  if (maxAge) activeChips.push({ key: 'age', label: tr('Added in the last {days} days', { days: String(maxAge) }), clear: () => patch({ maxAge: null }) });

  const clearAll = () => {
    setQDraft('');
    setCityDraft('');
    setSalaryDraft(0);
    setParams(new URLSearchParams(), { replace: true });
  };

  const page = Math.floor(offset / limit) + 1;
  const pages = Math.max(1, Math.ceil(total / limit));
  const scrollToResults = () => {
    setFiltersOpen(false);
    requestAnimationFrame(() => {
      const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      document.getElementById('results')?.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' });
    });
  };

  return (
    <main className='pub-main' id='main' tabIndex={-1}>
      <section className='pub-masthead'>
        <div className='pub-masthead-copy'>
          <p className='pub-kicker'><span className='pub-kicker-rule' aria-hidden='true' />{tr('The public reading room')}</p>
          <h1>{tr('Open roles.')}<br /><em>{tr('No installation.')}</em></h1>
          <p className='pub-deck'>
            {tr('Read the same index without an account, a CV, or a terminal. Filter by market, level, pay and source; open any role and write to the company when the posting names an address.')}
          </p>
          <div className='pub-actions'>
            <a className='land-btn land-btn-primary' href='#results'>{tr('See the open roles')}<Icon name='arrow-right' size={15} /></a>
          </div>
        </div>
        <aside className='pub-masthead-note'>
          <p className='pub-quote-mark' aria-hidden='true'>“</p>
          <p className='pub-quote'>{tr('The posting, not the repost.')}</p>
          <p className='pub-quote-note'>{tr('Every role links back to the board that published it. Sift keeps the source attached, even when the same job appears in several places.')}</p>
          <dl className='pub-masthead-facts'>
            <div><dt>{tr('Postings')}</dt><dd>{result.data ? nfmt(total) : '…'}</dd></div>
            <div><dt>{tr('Sources')}</dt><dd>{facets ? String(result.data?.sources.length ?? 0) : '…'}</dd></div>
            <div><dt>{tr('Updated')}</dt><dd>{generatedAt ? timeAgo(generatedAt) : '…'}</dd></div>
          </dl>
        </aside>
      </section>

      <div className='pub-browse' id='results'>
        <button
          type='button'
          className='pub-filter-toggle'
          aria-expanded={filtersOpen}
          aria-controls='public-filters'
          onClick={() => setFiltersOpen((value) => !value)}
        >
          <Icon name='filter' size={15} />
          {filtersOpen ? tr('Hide filters') : tr('Filters')}
          {activeChips.length > 0 && <span className='pub-filter-count'>{activeChips.length}</span>}
        </button>

        <div className={'pub-layout' + (filtersOpen ? ' filters-open' : '')}>
          <aside className='pub-rail' id='public-filters' aria-label={tr('Job filters')}>
            <div className='pub-rail-heading'>
              <div>
                <p className='pub-kicker'>{tr('Narrow the index')}</p>
                <h2>{tr('Filters')}</h2>
              </div>
              {activeChips.length > 0 && <button type='button' className='pub-clear' onClick={clearAll}>{tr('Clear all')}</button>}
            </div>

            <RailSection title={tr('Search')} note={tr('Title, company, body')}>
              <label className='pub-search'>
                <Icon name='search' size={15} />
                <span className='sr-only'>{tr('Search the index')}</span>
                <input
                  type='search'
                  value={qDraft}
                  onChange={(event) => setQDraft(event.target.value)}
                  placeholder={tr('Try a title, a city, a company')}
                />
                {qDraft && <button type='button' onClick={() => { setQDraft(''); patch({ q: null }); }} aria-label={tr('Clear search')}><Icon name='x' size={13} /></button>}
              </label>
            </RailSection>

            <RailSection title={tr('Market')} note={selectedCountries.length ? tr('{n} selected', { n: String(selectedCountries.length) }) : tr('Anywhere')}>
              {!facets ? <p className='pub-rail-loading'>{tr('Reading the map…')}</p> : (
                <>
                  <label className='pub-small-search'>
                    <span className='sr-only'>{tr('Find a market')}</span>
                    <input value={countryQuery} onChange={(event) => setCountryQuery(event.target.value)} placeholder={tr('Find a market')} />
                  </label>
                  <div className='pub-check-list'>
                    {countryOptions.map((row) => (
                      <label key={row.code} className='pub-check'>
                        <input type='checkbox' checked={selectedCountries.includes(row.code)} onChange={() => toggleCountry(row.code)} />
                        <span>{countryName(row.code, row.code)}</span>
                        {!filtered && <em>{nfmt(row.n)}</em>}
                      </label>
                    ))}
                  </div>
                  {!countryQuery && (facets.countries.length > 10) && (
                    <button type='button' className='pub-more' onClick={() => setShowAllCountries((value) => !value)}>
                      {showAllCountries ? tr('Show fewer') : tr('Show more markets')}
                    </button>
                  )}
                </>
              )}
            </RailSection>

            <RailSection title={tr('City or region')}>
              <input
                className='pub-input'
                value={cityDraft}
                onChange={(event) => setCityDraft(event.target.value)}
                list='public-city-options'
                placeholder={tr('Paris, Berlin, remote…')}
              />
              <datalist id='public-city-options'>
                {cityOptions.map((row) => <option key={row.location + (row.country || '')} value={row.location} />)}
              </datalist>
            </RailSection>

            <RailSection title={tr('Work mode')}>
              <div className='pub-segmented' role='group' aria-label={tr('Work mode')}>
                <button type='button' className={!remote ? 'is-on' : ''} onClick={() => patch({ remote: null })}>{tr('Any')}</button>
                <button type='button' className={remote === '1' ? 'is-on' : ''} onClick={() => patch({ remote: '1' })}>{tr('Remote')}</button>
                <button type='button' className={remote === '0' ? 'is-on' : ''} onClick={() => patch({ remote: '0' })}>{tr('On-site')}</button>
              </div>
            </RailSection>

            {levelOptions.length > 0 && (
              <RailSection title={tr('Level')}>
                <div className='pub-choice-grid'>
                  {levelOptions.map((level) => (
                    <button key={level} type='button' className={seniority === level ? 'is-on' : ''} onClick={() => patch({ seniority: seniority === level ? null : level })}>
                      {levelLabel(level)}
                    </button>
                  ))}
                </div>
              </RailSection>
            )}

            <RailSection title={tr('Visa')}>
              <div className='pub-choice-grid'>
                {['yes', 'no', 'unknown'].map((value) => (
                  <button key={value} type='button' className={visa === value ? 'is-on' : ''} onClick={() => patch({ visa: visa === value ? null : value })}>
                    {visaLabel[value]}
                  </button>
                ))}
              </div>
              <p className='pub-hint'>{tr('Read from the wording of the posting. Check it before you apply.')}</p>
            </RailSection>

            <RailSection title={tr('Pay floor')} note={minSalary ? tr('{amount}+', { amount: nfmt(minSalary) }) : tr('Any published pay')}>
              <div className='pub-range'>
                <input
                  type='range'
                  min='0'
                  max='120000'
                  step='5000'
                  value={Math.min(120000, salaryDraft)}
                  onChange={(event) => setSalaryDraft(Number(event.target.value))}
                  aria-label={tr('Minimum published pay')}
                />
                <div className='pub-range-labels'><span>{tr('Any')}</span><span>{tr('120k+')}</span></div>
              </div>
              <p className='pub-hint'>{tr('Only roles that publish a number. Currencies are compared as written.')}</p>
            </RailSection>

            <RailSection title={tr('Added')}>
              <div className='pub-choice-grid pub-choice-grid-small'>
                <button type='button' className={!maxAge ? 'is-on' : ''} onClick={() => patch({ maxAge: null })}>{tr('Any time')}</button>
                {AGES.map((days) => (
                  <button key={days} type='button' className={maxAge === days ? 'is-on' : ''} onClick={() => patch({ maxAge: String(days) })}>
                    {days === 1 ? tr('Last 24h') : tr('Last {days}d', { days: String(days) })}
                  </button>
                ))}
              </div>
            </RailSection>

            <RailSection title={tr('Source')} note={source ? sourceLabel(source) : tr('Every board')}>
              {sourceOptions.length === 0 ? <p className='pub-rail-loading'>{tr('Reading sources…')}</p> : (
                <div className='pub-source-list'>
                  {sourceOptions.map((row) => (
                    <button key={row.id} type='button' className={source === row.id ? 'is-on' : ''} onClick={() => patch({ source: source === row.id ? null : row.id })}>
                      <span>{sourceLabel(row.id)}</span>{!filtered && <em>{nfmt(row.n)}</em>}
                    </button>
                  ))}
                  {(result.data?.sources.length || 0) > 8 && (
                    <button type='button' className='pub-more' onClick={() => setShowAllSources((value) => !value)}>
                      {showAllSources ? tr('Show fewer') : tr('Show all sources')}
                    </button>
                  )}
                </div>
              )}
            </RailSection>

            <div className='pub-rail-foot'>
              <button type='button' className='land-btn land-btn-primary' onClick={scrollToResults}>{tr('Show results')}</button>
              {activeChips.length > 0 && <button type='button' className='pub-text-link' onClick={clearAll}>{tr('Clear all filters')}</button>}
            </div>
          </aside>

          <section className='pub-results' aria-labelledby='results-heading' aria-busy={result.loading && !!result.data}>
            <div className='pub-results-head'>
              <div>
                <p className='pub-kicker'>{tr('The index')}</p>
                <h2 id='results-heading' aria-live='polite'>
                  {result.data ? count(total, '{n} open role', '{n} open roles') : tr('Open roles')}
                </h2>
                <p className='pub-results-meta'>
                  {generatedAt ? tr('Refreshed {when}', { when: timeAgo(generatedAt) }) : tr('Reading the index…')}
                  {result.data && total > 0 && <> · {tr('Page {page} of {pages}', { page: String(page), pages: String(pages) })}</>}
                </p>
              </div>
              <label className='pub-sort'>
                <span>{tr('Sort')}</span>
                <select value={sort} onChange={(event) => patch({ sort: event.target.value === 'new' ? null : event.target.value })}>
                  <option value='new'>{tr('Newest first')}</option>
                  <option value='salary'>{tr('Published pay')}</option>
                  <option value='company'>{tr('Company A–Z')}</option>
                </select>
              </label>
            </div>

            {result.loading && result.data && (
              <p className='pub-refreshing'><span className='sr-only'>{tr('Reading the index…')}</span></p>
            )}

            {activeChips.length > 0 && (
              <div className='pub-active-filters' aria-label={tr('Active filters')}>
                {activeChips.map((chip) => (
                  <button key={chip.key} type='button' className='pub-chip' onClick={chip.clear}>
                    {chip.label}<Icon name='x' size={12} />
                    <span className='sr-only'>{tr('Remove filter')}</span>
                  </button>
                ))}
                <button type='button' className='pub-chip pub-chip-clear' onClick={clearAll}>{tr('Clear all')}</button>
              </div>
            )}

            {result.error && !result.data && (
              <div className='pub-empty' role='alert'>
                <Icon name='alert' size={22} />
                <h3>{tr('The public index did not answer.')}</h3>
                <p>{tr('The server may still be waking up. Try again in a moment.')}</p>
                <button type='button' className='land-btn land-btn-primary' onClick={() => reload()}>{tr('Try again')}</button>
              </div>
            )}

            {result.loading && !result.data && <Skeleton />}

            {result.data && shownJobs.length === 0 && (
              <div className='pub-empty'>
                <Icon name='search' size={22} />
                <h3>{tr('No roles match those filters.')}</h3>
                <p>{tr('Widen the market, clear the search, or look at roles added earlier.')}</p>
                <button type='button' className='land-btn land-btn-primary' onClick={clearAll}>{tr('Clear all filters')}</button>
              </div>
            )}

            {result.data && shownJobs.length > 0 && (
              <div className='pub-role-list'>
                {groupByTitle(shownJobs).map((roles) => <RoleGroup key={roles[0].id} roles={roles} />)}
              </div>
            )}

            {result.data && total > limit && (
              <nav className='pub-pagination' aria-label={tr('Job pages')}>
                <button type='button' disabled={offset <= 0} onClick={() => patch({ offset: String(Math.max(0, offset - limit)) })}>
                  <Icon name='arrow-left' size={15} />{tr('Previous')}
                </button>
                <span>{tr('Page {page} of {pages}', { page: String(page), pages: String(pages) })}</span>
                <button type='button' disabled={!result.data.hasMore} onClick={() => patch({ offset: String(offset + limit) })}>
                  {tr('Next')}<Icon name='arrow-right' size={15} />
                </button>
              </nav>
            )}

            <p className='pub-results-foot'>
              {tr('No account. No CV. No install. When a posting names a public email, Sift opens a message in your own mail app. It never sends one for you.')}
            </p>
          </section>
        </div>
      </div>
    </main>
  );
}

export default function PublicJobs({ lang, onLang }: { lang: string; onLang: (lang: string) => void }) {
  const match = useMatch('/jobs/:id');
  return (
    <div className='landing public-page'>
      <a className='skip-link' href='#main'>{tr('Skip to content')}</a>
      <PublicHeader lang={lang} onLang={onLang} current='jobs' />
      {match?.params.id ? <PublicJobDetail id={Number(match.params.id)} lang={lang} /> : <PublicJobsList lang={lang} onLang={onLang} />}
      <PublicFooter />
    </div>
  );
}
