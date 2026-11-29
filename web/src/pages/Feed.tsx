import { count, countryName as countryLabel, getLocale, nfmt, tr } from "../i18n.ts";import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api, money, timeAgo, useApi, useDebounced, type Job } from '../api.ts';
import { Empty, Icon, cleanLocation, useToast } from '../ui.tsx';

type Facets = {
  total: number;
  countries: Array<{code: string;n: number;}>;
  cities: Array<{location: string;country?: string | null;n: number;}>;
  seniorities: Array<{seniority: string;n: number;}>;
  remote: number;
  salary: number;
};
type JobsRes = {
  jobs: Job[];
  total: number;
  hasMore: boolean;
  counts: Record<string, number>;
  sources: Array<{id: string;n: number;}>;
  facets?: Facets;
};

const regionDisplay = () => {
  try {
    const Display = (Intl as any).DisplayNames;
    return Display ? new Display([getLocale() === 'fr' ? 'fr' : 'en'], { type: 'region' }) : null;
  } catch {
    return null;
  }
};

/** Some boards use country codes the static catalogue does not carry. Keep
 * them filterable and give them a proper English name instead of a bare code. */
const regionName = (code: string) => {
  try {
    return regionDisplay()?.of(code) || code;
  } catch {
    return code;
  }
};

const LEVEL_LABELS: Record<string, string> = {
  intern: 'Intern',
  junior: 'Junior',
  mid: 'Mid',
  senior: 'Senior',
  staff: 'Staff',
  lead: 'Lead',
  principal: 'Principal',
  exec: 'Executive'
};
const LEVEL_ORDER = ['intern', 'junior', 'mid', 'senior', 'staff', 'lead', 'principal', 'exec'];
const COUNTRY_ALIASES = new Set(['usa', 'u.s.', 'u.s.a.', 'us', 'uk', 'u.k.', 'uae', 'u.a.e.', 'america', 'united states of america', 'england', 'scotland', 'wales', 'northern ireland']);
const AGE_OPTIONS = [
{ value: '0', label: 'Any time' },
{ value: '1', label: '24h' },
{ value: '7', label: '7 days' },
{ value: '14', label: '14 days' },
{ value: '30', label: '30 days' }];

const FIT_OPTIONS = [
{ value: '0', label: 'Any fit' },
{ value: '60', label: '60+' },
{ value: '75', label: '75+' },
{ value: '85', label: '85+' }];


function Sieve({ value }: {value: number | null;}) {
  const filled = value == null ? 0 : Math.max(0, Math.min(5, Math.round(value / 20)));
  return (
    <div className="ledger-sieve-wrap" title={value == null ? tr("Not scored yet") : tr('{n}/100 fit', { n: value })}>
      <span className="ledger-sieve-num">{value == null ? '…' : value}</span>
      <span className="ledger-sieve" aria-hidden="true">
        {[0, 1, 2, 3, 4].map((i) => <i key={i} className={i < filled ? tr("on") : ''} />)}
      </span>
      <span className="ledger-sieve-label">{value == null ? tr("unscored") : tr("fit")}</span>
    </div>);

}

function RailSection({ title, note, children, className = '' }: {title: string;note?: string;children: ReactNode;className?: string;}) {
  return (
    <section className={`rail-section ${className}`}>
      <div className="rail-section-head">
        <h2>{title}</h2>
        {note && <span>{note}</span>}
      </div>
      {children}
    </section>);

}

function Toggle({ checked, onChange, title, detail }: {checked: boolean;onChange: (v: boolean) => void;title: string;detail?: string;}) {
  return (
    <label className="ledger-toggle">
      <span className="ledger-toggle-copy">
        <span>{title}</span>
        {detail && <small>{detail}</small>}
      </span>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <i aria-hidden="true" />
    </label>);

}

export default function Feed() {
  const [params, setParams] = useSearchParams();
  const nav = useNavigate();
  const toast = useToast();

  const state = params.get('state') || 'inbox';
  const scope = params.get('scope') === 'all' ? 'all' : 'cv';
  const [q, setQ] = useState(params.get('q') || '');
  const debouncedQ = useDebounced(q, 260);
  const minScore = params.get('minScore') || '0';
  const sort = params.get('sort') || 'score';
  const remote = params.get('remote') || '';
  const minSalary = params.get('minSalary') || '0';
  const maxAge = params.get('maxAge') || '0';
  const seniority = params.get('seniority') || '';
  const city = params.get('city') || '';
  const source = params.get('source') || '';
  const hideStale = params.get('stale') !== 'all';
  const hideDismissed = params.get('dismissed') !== 'all';
  const selectedCountries = (params.get('countries') || params.get('country') || '').
  split(',').
  map((c) => c.trim().toUpperCase()).
  filter(Boolean);

  const [limit, setLimit] = useState(40);
  const [cursor, setCursor] = useState(0);
  const [countryQuery, setCountryQuery] = useState('');
  const [showAllCountries, setShowAllCountries] = useState(false);
  const [showAllSources, setShowAllSources] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [cityDraft, setCityDraft] = useState(city);
  const [payDraft, setPayDraft] = useState(Number(minSalary) || 0);
  const [locating, setLocating] = useState(false);
  const [scanBusy, setScanBusy] = useState(false);
  const [refreshMins, setRefreshMins] = useState(() => {
    const saved = Number(localStorage.getItem('sift:refresh-mins') || 0);
    return [0, 1, 5, 15, 30].includes(saved) ? saved : 0;
  });
  const [lastUpdated, setLastUpdated] = useState(Date.now());
  const searchRef = useRef<HTMLInputElement>(null);
  const aliveRef = useRef(true);

  const countryKey = selectedCountries.join(',');
  const path = useMemo(() => {
    const p = new URLSearchParams();
    if (debouncedQ) p.set('q', debouncedQ);
    if (state && state !== 'inbox') p.set('state', state);
    if (minScore !== '0') p.set('minScore', minScore);
    if (sort !== 'score') p.set('sort', sort);
    if (remote === '1' || remote === '0') p.set('remote', remote);
    if (minSalary !== '0') p.set('minSalary', minSalary);
    if (maxAge !== '0') p.set('maxAge', maxAge);
    if (countryKey) p.set('countries', countryKey);
    if (seniority) p.set('seniority', seniority);
    if (city) p.set('city', city);
    if (source) p.set('source', source);
    if (hideStale) p.set('stale', 'hide');
    if (hideDismissed) p.set('dismissed', 'hide');
    p.set('scope', scope);
    p.set('limit', String(limit));
    return `/api/jobs?${p.toString()}`;
  }, [debouncedQ, state, minScore, sort, remote, minSalary, maxAge, countryKey, seniority, city, source, hideStale, hideDismissed, scope, limit]);

  const res = useApi<JobsRes>(path, [path]);
  const reload = res.reload;
  const catalog = useApi<any>('/api/catalog');
  // A chosen market is a promise. The server filters by country already; this
  // second pass keeps any other market's row out of the ledger, always.
  const jobs = useMemo(() => {
    const rows = res.data?.jobs || [];
    if (!selectedCountries.length) return rows;
    return rows.filter((j: any) => !!j.country && selectedCountries.includes(String(j.country).toUpperCase()));
  }, [res.data?.jobs, selectedCountries]);
  const total = res.data?.total || 0;
  const counts = res.data?.counts || {};
  const facets = res.data?.facets;
  const sources = res.data?.sources || [];
  const allTotal = facets?.total ?? 0;
  const marketCount = facets?.countries?.length || catalog.data?.countries?.length || 57;
  const inbox = (['new', 'saved', 'applied', 'interview', 'offer', 'rejected'] as const).
  reduce((sum, key) => sum + (counts[key] || 0), 0);

  const countryName = (code: string) =>
  countryLabel(code, ((catalog.data?.countries || []).find((c: any) => c.code === code) || {}).name || regionName(code));

  const countryOptions = useMemo(() => {
    // The facet list is the truth: it is every country the index actually
    // holds. The static catalogue only supplies the English name.
    const names = new Map((catalog.data?.countries || []).map((c: any) => [c.code, c.name]));
    return (facets?.countries || []).
    map((c: any) => ({ code: c.code, name: countryLabel(c.code, names.get(c.code) || regionName(c.code)), n: c.n })).
    sort((a: any, b: any) => b.n - a.n || a.name.localeCompare(b.name));
  }, [catalog.data, facets]);

  const countryRows = useMemo(() => {
    const needle = countryQuery.trim().toLowerCase();
    let rows = countryOptions;
    if (needle) {
      rows = rows.filter((c: any) => c.name.toLowerCase().includes(needle) || c.code.toLowerCase().includes(needle));
    }
    if (!showAllCountries && !needle) {
      const top = rows.slice(0, 12);
      for (const code of selectedCountries) {
        if (!top.some((c: any) => c.code === code)) {
          const found = rows.find((c: any) => c.code === code);
          if (found) top.push(found);
        }
      }
      return top;
    }
    return rows.slice(0, 60);
  }, [countryOptions, countryQuery, showAllCountries, selectedCountries]);

  const cityOptions = useMemo(() => {
    const seen = new Set<string>();
    const out: Array<{label: string;n: number;}> = [];
    const names = new Set<string>();
    for (const c of catalog.data?.countries || []) names.add(String(c.name).toLowerCase());
    for (const c of facets?.countries || []) names.add(regionName(c.code).toLowerCase());
    for (const row of facets?.cities || []) {
      const label = row.location.split(',')[0].trim();
      if (!label || seen.has(label)) continue;
      if (names.has(label.toLowerCase()) || COUNTRY_ALIASES.has(label.toLowerCase())) continue;
      // "USA", "US Only", "United States (Remote)" are markets, not cities.
      if (/^(us|usa|u\.s\.?|uk|u\.k\.?|uae|u\.a\.e\.?|united states)\b/i.test(label)) continue;
      if (/\b(remote|hybrid|on.?site|anywhere|worldwide|global)\b/i.test(label)) continue;
      // The facet now carries the country, so a city is matched to the rail by
      // code rather than by hoping the board wrote the country into the text.
      if (selectedCountries.length && !selectedCountries.includes(String(row.country || '').toUpperCase())) continue;
      seen.add(label);
      out.push({ label, n: row.n });
      if (out.length >= 6) break;
    }
    return out;
  }, [facets, catalog.data, selectedCountries]);

  const levelOptions = useMemo(() => {
    const byLevel = new Map((facets?.seniorities || []).map((s) => [s.seniority, s.n]));
    return LEVEL_ORDER.filter((level) => byLevel.has(level)).map((level) => ({ level, n: byLevel.get(level) || 0 }));
  }, [facets]);

  useEffect(() => {
    const next = new URLSearchParams(params);
    if (debouncedQ) next.set('q', debouncedQ);else
    next.delete('q');
    setParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedQ]);

  useEffect(() => {
    setLimit(40);
    setCursor(0);
  }, [debouncedQ, state, minScore, sort, remote, minSalary, maxAge, countryKey, seniority, city, source, hideStale, hideDismissed, scope]);

  useEffect(() => {
    setCityDraft(city);
  }, [city]);
  useEffect(() => {
    setPayDraft(Number(minSalary) || 0);
  }, [minSalary]);

  useEffect(() => {
    if (res.data) setLastUpdated(Date.now());
  }, [res.data]);

  useEffect(() => {
    aliveRef.current = true;
    return () => {aliveRef.current = false;};
  }, []);

  useEffect(() => {
    localStorage.setItem('sift:refresh-mins', String(refreshMins));
    if (!refreshMins) return;
    const id = window.setInterval(() => reload(), refreshMins * 60_000);
    return () => window.clearInterval(id);
  }, [refreshMins, reload]);

  /** Refresh only re-reads the index. This asks the boards themselves for new
   * postings, then re-reads once the sweep settles. */
  const checkBoards = async () => {
    if (scanBusy) return;
    setScanBusy(true);
    try {
      const start = await api<{started: boolean;reason?: string;}>('/api/scan', { method: 'POST', body: { scope: 'all' } });
      if (!start.started) {
        toast.push(start.reason || tr('A source check is already running.'));
        return;
      }
      toast.push(tr('Checking the job boards. This view reloads when the sweep finishes.'));
      for (let tick = 0; tick < 45; tick += 1) {
        await new Promise((resolve) => setTimeout(resolve, 4_000));
        if (!aliveRef.current) return;
        const state = await api<{scan: {running: boolean;inserted: number;errors: number;};}>('/api/scan');
        if (!state.scan.running) {
          reload();
          toast.push(state.scan.errors ? tr('Source check finished — {n} new, {failed} boards failed.', { n: nfmt(state.scan.inserted), failed: nfmt(state.scan.errors) }) : tr('Source check finished — {n} new.', { n: nfmt(state.scan.inserted) }));
          return;
        }
      }
      toast.push(tr('The source check is still running. Refresh the view in a few minutes.'));
    } catch (error: any) {
      toast.push(error?.message || tr('Could not check the job boards.'));
    } finally {
      if (aliveRef.current) setScanBusy(false);
    }
  };

  const useMyLocation = () => {
    if (!navigator.geolocation) {toast.push(tr('This browser cannot read a location. Type a city instead.'));return;}
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      async ({ coords }) => {
        try {
          const result = await api<{place: {city: string;region: string;country: string;countryCode: string;label: string;};}>(
            `/api/geo/reverse?lat=${coords.latitude.toFixed(5)}&lon=${coords.longitude.toFixed(5)}`
          );
          const place = result.place;
          const countryCode = (place.countryCode || '').toUpperCase();
          const cityName = place.city || place.region;
          setCityDraft(cityName || '');
          patch({ city: cityName || null, countries: countryCode || null, remote: null });
          toast.push(place.label ? tr('Showing {place} · {label}', { place: cityName || place.country, label: place.label }) : tr('Location applied'));
        } catch (e: any) {
          toast.push(e.message || tr('Could not resolve that location. Type a city instead.'));
        } finally {
          setLocating(false);
        }
      },
      (error) => {
        setLocating(false);
        toast.push(error.code === error.PERMISSION_DENIED ? tr('Location permission was declined. Type a city instead.') : tr('Could not read your location. Type a city instead.'));
      },
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 300_000 }
    );
  };

  const patch = (values: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(values)) {
      if (value === null || value === '') next.delete(key);else
      next.set(key, value);
    }
    setParams(next, { replace: true });
    setCursor(0);
  };

  const toggleCountry = (code: string) => {
    const set = new Set(selectedCountries);
    if (set.has(code)) set.delete(code);else
    set.add(code);
    patch({ countries: [...set].join(',') || null, country: null });
  };

  const toggleSource = (id: string) => patch({ source: source === id ? null : id });
  const setState = (next: string) => patch({ state: next === 'inbox' ? null : next });
  const commitCity = (value: string) => {
    const trimmed = value.trim();
    if (trimmed !== city) patch({ city: trimmed || null });
  };
  const commitPay = (value: number) => {
    patch({ minSalary: value > 0 ? String(value) : null });
  };

  const clearFilters = () => {
    setQ('');
    setCityDraft('');
    setPayDraft(0);
    const next = new URLSearchParams();
    if (state !== 'inbox') next.set('state', state);
    if (scope === 'all') next.set('scope', 'all');
    setParams(next, { replace: true });
    setCursor(0);
    setShowAllCountries(false);
    setShowAllSources(false);
  };

  const setJobState = async (job: Job, nextState: string, undo?: string) => {
    try {
      await api(`/api/jobs/${job.id}/state`, { method: 'POST', body: { state: nextState } });
      res.reload();
      if (undo) {
        toast.push(nextState === 'dismissed' ? tr('Dismissed') : nextState === 'saved' ? tr('Saved') : undo === 'saved' ? tr('Removed from saved') : tr('Updated'), {
          label: tr('Undo'),
          run: async () => {
            await api(`/api/jobs/${job.id}/state`, { method: 'POST', body: { state: undo } });
            res.reload();
          }
        });
      }
    } catch (e: any) {
      toast.push(e.message || tr('Could not update'));
    }
  };

  // Keyboard: j/k move, enter opens, s saves, x dismisses, / focuses search.
  const onKeyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  useEffect(() => {
    onKeyRef.current = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      // A shortcut must never steal a key from a focused control. Pressing
      // Enter on Save should save; it should not also open the cursor row.
      if (t?.closest('input, textarea, select, button, a, [contenteditable="true"], [role="button"], [role="combobox"]')) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === '/') {
        e.preventDefault();
        searchRef.current?.focus();
        return;
      }
      if (!jobs.length) return;
      if (e.key === 'j') setCursor((c) => Math.min(jobs.length - 1, c + 1));else
      if (e.key === 'k') setCursor((c) => Math.max(0, c - 1));else
      if (e.key === 'Enter') nav(`/jobs/${jobs[cursor].id}`);else
      if (e.key === 's') {
        const j = jobs[cursor];
        setJobState(j, j.state === 'saved' ? 'new' : 'saved', j.state === 'saved' ? 'saved' : 'dismissed');
      } else if (e.key === 'x') {
        const j = jobs[cursor];
        setJobState(j, 'dismissed', 'new');
      }
    };
  });
  useEffect(() => {
    const listener = (e: KeyboardEvent) => onKeyRef.current(e);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  const tabs = [
  { key: 'inbox', label: tr('Inbox'), n: inbox },
  { key: 'new', label: tr('New'), n: counts.new || 0 },
  { key: 'saved', label: tr('Saved'), n: counts.saved || 0 },
  { key: 'applied', label: tr('Applied'), n: counts.applied || 0 },
  { key: 'all', label: tr('All'), n: allTotal }];


  const activeChips: Array<{key: string;label: string;clear: () => void;}> = [];
  if (debouncedQ) activeChips.push({ key: 'q', label: `“${debouncedQ}”`, clear: () => {setQ('');patch({ q: null });} });
  for (const code of selectedCountries) {
    activeChips.push({ key: `country-${code}`, label: countryName(code), clear: () => toggleCountry(code) });
  }
  if (city) activeChips.push({ key: 'city', label: city, clear: () => {setCityDraft('');patch({ city: null });} });
  if (seniority) activeChips.push({ key: 'seniority', label: tr(LEVEL_LABELS[seniority] || seniority), clear: () => patch({ seniority: null }) });
  if (remote) activeChips.push({ key: 'remote', label: remote === '1' ? tr('Remote') : tr('On-site'), clear: () => patch({ remote: null }) });
  if (minSalary !== '0') activeChips.push({ key: 'salary', label: `€${Math.round(Number(minSalary) / 1000)}k+`, clear: () => {setPayDraft(0);patch({ minSalary: null });} });
  if (maxAge !== '0') activeChips.push({ key: 'age', label: tr(AGE_OPTIONS.find((o) => o.value === maxAge)?.label || '{n}d', { n: maxAge }), clear: () => patch({ maxAge: null }) });
  if (minScore !== '0') activeChips.push({ key: 'fit', label: tr('fit {n}+', { n: minScore }), clear: () => patch({ minScore: null }) });
  if (source) activeChips.push({ key: 'source', label: source, clear: () => patch({ source: null }) });
  if (!hideStale) activeChips.push({ key: 'stale', label: tr('stale included'), clear: () => patch({ stale: null }) });
  if (!hideDismissed) activeChips.push({ key: 'dismissed', label: tr('dismissed included'), clear: () => patch({ dismissed: null }) });

  const startOfDay = new Date();
  const dateLabel = new Intl.DateTimeFormat(getLocale() === 'fr' ? 'fr-FR' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long' }).format(startOfDay);

  return (
    <div className="content ledger-feed">
      <header className="feed-hero">
        <div className="feed-hero-copy">
          <p className="feed-dateline">{dateLabel}<span>·</span>{tr("personal index")}</p>
          <h1 className="feed-title">{tr("Good work,")}<br /><em>{tr("sorted.")}</em></h1>
          <p className="feed-deck"> {tr("Every posting in the index, then narrowed by the things you will not compromise on. Read the record, not the pitch.")} 


          </p>
        </div>
        <div className="feed-figures" role="group" aria-label={tr("Index summary")}>
          <div className="feed-figure">
            <span className="feed-figure-num">{res.loading ? '…' : nfmt(total)}</span>
            <span className="feed-figure-label">{tr("in this view")}</span>
          </div>
          <div className="feed-figure">
            <span className="feed-figure-num">{allTotal ? nfmt(allTotal) : '…'}</span>
            <span className="feed-figure-label">{tr("indexed across")} {marketCount} {tr("markets")}</span>
          </div>
        </div>
      </header>

      <div className="feed-tabs">
        <div className="feed-tablist" role="group" aria-label={tr("Job state")}>
          {tabs.map((tab) =>
          <button
            key={tab.key}
            aria-pressed={state === tab.key}
            className={`feed-tab ${state === tab.key ? 'active' : ''}`}
            onClick={() => setState(tab.key)}>
            
              {tab.label}
              {tab.n > 0 && <span className="feed-tab-count">{nfmt(tab.n)}</span>}
            </button>
          )}
        </div>
        <div className="feed-scope">
          <button className={scope === 'cv' ? tr("active") : ''} onClick={() => patch({ scope: null })}>{tr("Matched to my CV")}</button>
          <button className={scope === 'all' ? tr("active") : ''} onClick={() => patch({ scope: 'all' })}>{tr("Everything")}</button>
        </div>
      </div>

      <button className="ledger-filter-toggle" onClick={() => setFiltersOpen((v) => !v)} aria-expanded={filtersOpen} aria-controls="job-filters">
        <Icon name="filter" size={15} /> {tr("Filters")} 

        {activeChips.length > 0 && <span>{activeChips.length}</span>}
        <Icon name={filtersOpen ? tr("chevron-up") : tr("chevron-down")} size={14} />
      </button>

      <div className={`feed-layout ${filtersOpen ? 'filters-open' : ''}`}>
        <aside className="ledger-filters" id="job-filters" aria-label={tr("Job filters")}>
          <div className="rail-head">
            <div>
              <p className="rail-kicker">{tr("Narrow the drawer")}</p>
              <h2>{tr("Filters")}</h2>
            </div>
            <button className="rail-clear" onClick={clearFilters} disabled={!activeChips.length && !q && !city}>{tr("Clear all")}</button>
          </div>

          <RailSection title={tr("Search")} note={tr("Title, company, body")}>
            <label className="rail-search">
              <Icon name="search" size={14} />
              <input
                ref={searchRef}
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder={tr("Try “Go”, “Wolt”, “platform”")}
                aria-label={tr("Search postings")} />
              
              <kbd>/</kbd>
            </label>
          </RailSection>

          <RailSection title={tr("Market")} note={selectedCountries.length ? count(selectedCountries.length, '{n} chosen', '{n} chosen') : tr("Anywhere")}>
            <label className="rail-search rail-search-sm">
              <Icon name="search" size={13} />
              <input
                value={countryQuery}
                onChange={(e) => setCountryQuery(e.target.value)}
                placeholder={tr("Find a country")}
                aria-label={tr("Find a country")} />
              
            </label>
            <div className="country-list">
              {countryRows.map((c: any) => {
                const on = selectedCountries.includes(c.code);
                return (
                  <label className={`country-row ${on ? 'is-on' : ''}`} key={c.code}>
                    <input type="checkbox" checked={on} onChange={() => toggleCountry(c.code)} />
                    <span className="country-box"><Icon name="check" size={10} /></span>
                    <span className="country-name">{c.name}</span>
                    <span className="country-code mono">{c.code}</span>
                    <span className="country-count mono">{nfmt(c.n)}</span>
                  </label>);

              })}
              {!countryRows.length && <p className="rail-empty">{tr('No market called “{query}”.', { query: countryQuery })}</p>}
            </div>
            {!countryQuery &&
            <button className="rail-more" onClick={() => setShowAllCountries((v) => !v)}>
                {showAllCountries ? tr("Show the top 12") : tr('All {n} markets', { n: countryOptions.length })}
                <Icon name={showAllCountries ? tr("chevron-up") : tr("chevron-down")} size={13} />
              </button>
            }
          </RailSection>

          <RailSection title={tr("Location")} note={city || (selectedCountries.length ? countryName(selectedCountries[0]) : tr("City, country, or near me"))}>
            <button type="button" className="near-me" onClick={useMyLocation} disabled={locating}>
              <Icon name="pin" size={13} /> {locating ? tr("Finding you…") : tr("Use my location")}
              <span>{tr("city + country")}</span>
            </button>
            <label className="rail-search rail-search-sm">
              <Icon name="pin" size={13} />
              <input
                value={cityDraft}
                onChange={(e) => setCityDraft(e.target.value)}
                onBlur={(e) => commitCity(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitCity(cityDraft);
                    (e.target as HTMLInputElement).blur();
                  }
                }}
                placeholder={tr("Berlin, London, NYC…")}
                aria-label={tr("Filter by city or region")} />
              
              {cityDraft &&
              <button type="button" className="rail-input-clear" onClick={() => {setCityDraft('');commitCity('');}} aria-label={tr("Clear location")}>
                  <Icon name="x" size={11} />
                </button>
              }
            </label>
            <div className="rail-suggestions">
              {cityOptions.map((c) =>
              <button key={c.label} onClick={() => {setCityDraft(c.label);patch({ city: c.label });}} className={city === c.label ? tr("on") : ''}>
                  {c.label}
                </button>
              )}
            </div>
          </RailSection>

          <RailSection title={tr("Work mode")} note={remote === '1' ? tr("Remote only") : remote === '0' ? tr("On-site only") : tr("Any")}>
            <div className="rail-options three">
              <button className={!remote ? tr("on") : ''} onClick={() => patch({ remote: null })}>{tr("Any")}</button>
              <button className={remote === '1' ? tr("on") : ''} onClick={() => patch({ remote: '1' })}>{tr("Remote")}</button>
              <button className={remote === '0' ? tr("on") : ''} onClick={() => patch({ remote: '0' })}>{tr("On-site")}</button>
            </div>
          </RailSection>

          <RailSection title={tr("Level")} note={seniority ? tr(LEVEL_LABELS[seniority]) : tr("Any level")}>
            <div className="rail-options two">
              <button className={!seniority ? tr("on") : ''} onClick={() => patch({ seniority: null })}>{tr("Any")}</button>
              {levelOptions.map((level) =>
              <button key={level.level} className={seniority === level.level ? tr("on") : ''} onClick={() => patch({ seniority: level.level })}>
                  {tr(LEVEL_LABELS[level.level])}
                  <span>{nfmt(level.n)}</span>
                </button>
              )}
            </div>
          </RailSection>

          <RailSection title={tr("Pay floor")} note={payDraft ? `€${Math.round(payDraft / 1000)}k+` : tr("Published pay only")}>
            <div className="rail-range-value">
              <span className="mono">{payDraft ? `€${Math.round(payDraft / 1000)}k` : tr("Any")}</span>
              {payDraft > 0 && <button onClick={() => {setPayDraft(0);commitPay(0);}}>{tr("Clear")}</button>}
            </div>
            <input
              className="rail-range"
              type="range"
              min="0"
              max="120000"
              step="5000"
              value={payDraft}
              onChange={(e) => setPayDraft(Number(e.target.value))}
              onPointerUp={() => commitPay(payDraft)}
              onKeyUp={() => commitPay(payDraft)}
              onBlur={() => commitPay(payDraft)}
              aria-label={tr("Minimum published salary")} />
            
            <div className="rail-range-scale"><span>{tr("Any")}</span><span>{tr("€120k+")}</span></div>
          </RailSection>

          <RailSection title={tr("Added")} note={maxAge === '0' ? tr("Any time") : tr(AGE_OPTIONS.find((o) => o.value === maxAge)?.label || '')}>
            <div className="rail-options five">
              {AGE_OPTIONS.map((o) =>
              <button key={o.value} className={maxAge === o.value ? tr("on") : ''} onClick={() => patch({ maxAge: o.value === '0' ? null : o.value })}>
                  {tr(o.label === 'Any time' ? 'Any' : o.label)}
                </button>
              )}
            </div>
          </RailSection>

          <RailSection title={tr("Fit floor")} note={minScore === '0' ? tr("Every scored role") : tr('{n}+ only', { n: minScore })}>
            <div className="rail-options four">
              {FIT_OPTIONS.map((o) =>
              <button key={o.value} className={minScore === o.value ? tr("on") : ''} onClick={() => patch({ minScore: o.value === '0' ? null : o.value })}>
                  {tr(o.label)}
                </button>
              )}
            </div>
          </RailSection>

          <RailSection title={tr("Source")} note={source || count(sources.length, '{n} board', '{n} boards')}>
            <div className="source-list">
              {(showAllSources ? sources : sources.slice(0, 8)).map((s) =>
              <button key={s.id} className={`source-row ${source === s.id ? 'on' : ''}`} onClick={() => toggleSource(s.id)}>
                  <span>{s.id}</span>
                  <span className="mono">{nfmt(s.n)}</span>
                </button>
              )}
            </div>
            {sources.length > 8 &&
            <button className="rail-more" onClick={() => setShowAllSources((v) => !v)}>
                {showAllSources ? tr("Fewer sources") : tr('All {n} sources', { n: sources.length })}
                <Icon name={showAllSources ? tr("chevron-up") : tr("chevron-down")} size={13} />
              </button>
            }
          </RailSection>

          <RailSection title={tr("Housekeeping")}>
            <Toggle checked={hideStale} onChange={(v) => patch({ stale: v ? null : 'all' })} title={tr("Hide stale postings")} detail={tr("Older than 45 days, or reposted")} />
            <Toggle checked={hideDismissed} onChange={(v) => patch({ dismissed: v ? null : 'all' })} title={tr("Hide dismissed")} detail={tr("Keep the drawer to live decisions")} />
          </RailSection>

          <div className="rail-foot">
            <span>{res.loading ? tr("Reading…") : count(total, '{n} match', '{n} matches')}</span>
            <button onClick={() => {
              setFiltersOpen(false);
              const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
              document.getElementById('ledger-results')?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
            }}>{tr("Show results")} <Icon name="arrowRight" size={13} /></button>
          </div>
        </aside>

        <section className="ledger-results" id="ledger-results" aria-label={tr("Job results")} aria-busy={res.loading}>
          <div className="results-head">
            <div className="results-count" role="status" aria-live="polite" aria-atomic="true">
              <span>{res.loading ? '…' : nfmt(total)}</span>
              <p>{count(total, '{n} match', '{n} matches')} <em>{tr("from")} {allTotal ? nfmt(allTotal) : '…'} {tr("indexed")}</em></p>
            </div>
            <div className="results-tools">
              <div className="refresh-cluster">
                <button className={`ledger-refresh ${res.loading ? 'is-busy' : ''}`} onClick={() => reload()} disabled={res.loading} title={tr("Refresh this view now")}>
                  <Icon name="refresh" size={13} />
                  <span>{res.loading ? tr("Updating") : tr('Updated {when}', { when: timeAgo(new Date(lastUpdated).toISOString()) })}</span>
                </button>
                <button className={`ledger-scan ${scanBusy ? 'is-busy' : ''}`} onClick={checkBoards} disabled={scanBusy} title={tr("Sweep the job boards for new postings")}>
                  <Icon name="search" size={12} />
                  <span>{scanBusy ? tr("Checking boards") : tr("Check boards")}</span>
                </button>
                <label className="ledger-select-wrap refresh-select">
                  <span>{tr("Auto")}</span>
                  <select value={refreshMins} onChange={(e) => setRefreshMins(Number(e.target.value))} aria-label={tr("Auto refresh interval")}>
                    <option value={0}>{tr("Off")}</option>
                    <option value={1}>{tr("1m")}</option>
                    <option value={5}>{tr("5m")}</option>
                    <option value={15}>{tr("15m")}</option>
                    <option value={30}>{tr("30m")}</option>
                  </select>
                  <Icon name="chevron-down" size={12} />
                </label>
              </div>
              <label className="ledger-select-wrap">
                <span>{tr("Sort")}</span>
                <select value={sort} onChange={(e) => patch({ sort: e.target.value === 'score' ? null : e.target.value })} aria-label={tr("Sort results")}>
                  <option value="score">{tr("Best fit")}</option>
                  <option value="new">{tr("Newest")}</option>
                  <option value="salary">{tr("Pay")}</option>
                  <option value="company">{tr("Company")}</option>
                </select>
                <Icon name="chevron-down" size={12} />
              </label>
              <span className="keyboard-hint"><kbd>{tr("j")}</kbd><kbd>{tr("k")}</kbd> {tr("move")} <kbd>{tr("s")}</kbd> {tr("save")} <kbd>{tr("x")}</kbd> {tr("drop")}</span>
            </div>
          </div>

          {activeChips.length > 0 &&
          <div className="active-filters">
              {activeChips.map((chip) =>
            <button key={chip.key} className="active-filter" onClick={chip.clear}>
                  {chip.label}<Icon name="x" size={10} />
                </button>
            )}
              <button className="active-filter-clear" onClick={clearFilters}>{tr("Clear all")}</button>
            </div>
          }

          {res.error ?
          <Empty icon="alert" title={tr("The index did not answer")} body={res.error} action={<button className="btn" onClick={() => res.reload()}>{tr("Try again")}</button>} /> :
          res.loading && !res.data ?
          <div className="ledger-skeleton" aria-label={tr("Loading postings")}>
              {[0, 1, 2, 3, 4].map((i) => <div key={i}><span /><span /><span /></div>)}
            </div> :
          jobs.length ?
          <div className="ledger-rows">
              {jobs.map((job, i) => {
              const saved = job.state === 'saved';
              const fresh = !job.state && Date.now() - new Date(job.first_seen_at).getTime() < 3 * 864e5;
              return (
                <article
                  key={job.id}
                  className={`ledger-row ${i === cursor ? 'is-cursor' : ''} ${saved ? 'is-saved' : ''}`}
                  onMouseEnter={() => setCursor(i)}>
                  
                    <a
                    className="ledger-row-hit"
                    href={`/jobs/${job.id}`}
                    onClick={(e) => {
                      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                      e.preventDefault();
                      nav(`/jobs/${job.id}`);
                    }}
                    aria-label={`${job.title} ${tr('at')} ${job.company}`} />
                  
                    <Sieve value={job.score} />
                    <div className="ledger-row-body">
                      <div className="ledger-row-title">
                        {fresh && <span className="ledger-new">{tr("new")}</span>}
                        <h2>{job.title}</h2>
                        {job.remote ? <span className="ledger-remote">{tr("remote")}</span> : null}
                      </div>
                      <div className="ledger-row-meta">
                        <span className="ledger-company">{job.company}</span>
                        {cleanLocation(job.location, job.country) && <><span className="ledger-sep">·</span><span>{cleanLocation(job.location, job.country)}</span></>}
                        {job.seniority && <><span className="ledger-sep">·</span><span>{tr(LEVEL_LABELS[job.seniority] || job.seniority)}</span></>}
                        {money(job.salary_min, job.salary_max, job.currency) &&
                      <><span className="ledger-sep">·</span><span className="ledger-pay mono">{money(job.salary_min, job.salary_max, job.currency)}</span></>
                      }
                      </div>
                      <div className="ledger-row-foot">
                        <span className="ledger-source">{job.source}{job.source_count > 1 ? ` +${job.source_count - 1}` : ''}</span>
                        <span className="ledger-sep">·</span>
                        <span>{timeAgo(job.posted_at || job.first_seen_at)}</span>
                        {job.ghost && job.ghost.level !== 'fresh' &&
                      <><span className="ledger-sep">·</span><span className={job.ghost.repost || job.ghost.level === 'stale' ? 'ledger-ghost is-warn' : 'ledger-ghost'}>{job.ghost.repost ? tr("reposted") : tr('open {n}d', { n: job.ghost.ageDays })}</span></>
                      }
                        {job.liveness === 'gone' && <><span className="ledger-sep">·</span><span className="ledger-ghost is-warn">{tr("no longer live")}</span></>}
                      </div>
                    </div>
                    <div className="ledger-row-actions">
                      <button
                      className={`ledger-icon-btn ${saved ? 'is-on' : ''}`}
                      onClick={(e) => {e.preventDefault();e.stopPropagation();setJobState(job, saved ? 'new' : 'saved', saved ? 'saved' : 'dismissed');}}
                      aria-label={saved ? tr("Remove from saved") : tr("Save posting")}
                      title={saved ? tr("Unsave (s)") : tr("Save (s)")}>
                      
                        <Icon name="bookmark" size={16} />
                      </button>
                      <button
                      className="ledger-icon-btn danger"
                      onClick={(e) => {e.preventDefault();e.stopPropagation();setJobState(job, 'dismissed', 'new');}}
                      aria-label={tr("Dismiss posting")}
                      title={tr("Dismiss (x)")}>
                      
                        <Icon name="x" size={16} />
                      </button>
                    </div>
                  </article>);

            })}
            </div> :

          <Empty
            icon="search"
            title={q ? tr('Nothing matches “{q}”', { q }) : tr("The drawer is empty")}
            body={q ? tr("Try fewer words, or search the body rather than the title.") : tr("Widen a filter, or run a sweep from Today to bring in new postings.")}
            action={
            <div className="flex gap-2">
                  <button className="btn" onClick={clearFilters}>{tr("Clear filters")}</button>
                  <button className="btn btn-primary" onClick={() => nav('/today')}>{tr("Go to Today")}</button>
                </div>
            } />

          }

          {jobs.length > 0 &&
          <div className="ledger-results-foot">
              <span>{tr('Showing {shown} of {total}', { shown: nfmt(jobs.length), total: nfmt(total) })}</span>
              {res.data?.hasMore ?
            <button className="btn" onClick={() => setLimit((n) => n + 40)}>{tr("Load 40 more")} <Icon name="arrowDown" size={14} /></button> :

            <span className="ledger-end">{tr("End of the drawer.")}</span>
            }
            </div>
          }
        </section>
      </div>
    </div>);

}
