import { BrandMark } from './components/BrandMark';
import { LANGUAGES, getLocale, isLang, nfmt, setLocale, tr } from './i18n.ts';
import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { Link, NavLink, Route, Routes, useLocation, useNavigate, Navigate } from 'react-router-dom';
import { api, useApi, type User } from './api.ts';
import { Icon, useToast, Modal } from './ui.tsx';
import AuthPage from './pages/Auth.tsx';
import Landing from './pages/Landing.tsx';
import { useTheme, toggleMode } from './theme.ts';
import { useTrackViews } from './useViews.ts';

// The login screen ships with the shell; everything behind it is fetched on
// first visit. The application workspace alone is half the bundle, and a
// person opening Today should not pay for the PDF theme picker.
const Today = lazy(() => import('./pages/Today.tsx'));
const Scout = lazy(() => import('./pages/Scout.tsx'));
const Feed = lazy(() => import('./pages/Feed.tsx'));
const Opportunities = lazy(() => import('./pages/Opportunities.tsx'));
const JobDetail = lazy(() => import('./pages/JobDetail.tsx'));
const Pipeline = lazy(() => import('./pages/Pipeline.tsx'));
const Sources = lazy(() => import('./pages/Sources.tsx'));
const Insights = lazy(() => import('./pages/Insights.tsx'));
const ProfilePage = lazy(() => import('./pages/Profile.tsx'));
const SettingsPage = lazy(() => import('./pages/Settings.tsx'));
const AnalyticsPage = lazy(() => import('./pages/Analytics.tsx'));
const Onboarding = lazy(() => import('./pages/Onboarding.tsx'));
const PublicOpportunities = lazy(() => import('./pages/PublicOpportunities.tsx'));
const PublicJobs = lazy(() => import('./pages/PublicJobs.tsx'));
const Updates = lazy(() => import('./pages/Updates.tsx'));
const Install = lazy(() => import('./pages/Install.tsx'));
const PublicDeck = lazy(() => import('./pages/PublicDeck.tsx'));
const PublicLikes = lazy(() => import('./pages/PublicLikes.tsx'));

type Me = {
  user: User | null;
  profile?: any;
  profileReady?: boolean;
  stats?: any;
  llm?: boolean;
  isAdmin?: boolean;
  registration?: string;
};

const NAV = [
{ to: '/today', label: 'Today', icon: 'today', key: 'today' },
{ to: '/scout', label: 'Scout', icon: 'scout', key: 'scout' },
{ to: '/feed', label: 'Feed', icon: 'feed', key: 'feed' },
{ to: '/opportunities', label: 'Opportunities', icon: 'sparkles', key: 'opportunities' },
{ to: '/pipeline', label: 'Pipeline', icon: 'pipeline', key: 'pipeline' },
{ to: '/sources', label: 'Sources', icon: 'sources', key: 'sources' },
{ to: '/insights', label: 'Insights', icon: 'chart', key: 'insights' }];


export default function App() {
  const me = useApi<Me>('/api/me');
  useTrackViews(!!me.data);
  const location = useLocation();
  const [lang, setLang] = useState(getLocale());

  // The account is the source of truth once it loads. The effect deliberately
  // watches only the server value: a local switch must not be undone by a
  // render that still carries the previous profile.
  useEffect(() => {
    const server = me.data?.profile?.ui_lang;
    if (isLang(server) && server !== lang) {
      setLocale(server);
      setLang(server);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me.data?.profile?.ui_lang]);

  const changeLanguage = async (next: string) => {
    if (!isLang(next) || next === lang) return;
    setLocale(next);
    setLang(next);
    if (!me.data?.user) return;
    try {
      await api('/api/profile', { method: 'PUT', body: { ui_lang: next, re_rank: false } });
      me.reload();
    } catch {
      /* keep the local choice; the next save retries the server copy */
    }
  };

  // Every route needs a name in the tab and in browser history. The job page
  // replaces this with the actual posting once it has loaded.
  useEffect(() => {
    const path = location.pathname;
    if (!me.data || !me.data.user) {
      const registering = path === '/auth' && new URLSearchParams(location.search).get('mode') === 'register';
      const publicTitle = path === '/auth'
        ? registering ? tr('Create account') : tr('Sign in')
        : path === '/'
          ? tr('The posting, not the repost.')
          : path === '/jobs'
            ? tr('Open roles')
            : /^\/jobs\/\d+$/.test(path)
              ? tr('Posting')
              : path === '/install'
                ? tr('Install Sift')
                : path === '/swipe'
                  ? tr('The deck')
                  : path === '/likes'
                    ? tr('Likes')
                : path === '/openings'
                  ? tr('Openings')
                : path === '/updates'
                  ? tr('Updates')
                  : 'Sift';
      document.title = `${publicTitle} · Sift`;
      return;
    }
    const label = path === '/' ?
    tr('Today') :
    tr(TITLES[path] || (path.startsWith('/jobs/') ? 'Posting' : 'Not found'));
    document.title = `${label} · Sift`;
  }, [location.pathname, me.data?.user, lang]);

  if (me.loading && !me.data) return <Splash />;
  if (me.error) return <Splash error={me.error} onRetry={() => me.reload()} />;

  const data = me.data;
  if (!data?.user) {
    const path = location.pathname;
    if (path === '/auth') {
      return <AuthPage onDone={() => me.reload()} registration={data?.registration} lang={lang} onLang={changeLanguage} />;
    }
    // The reading room and the manual are deliberately public. A person can
    // evaluate the index and learn how to run it without making an account.
    if (path === '/jobs' || /^\/jobs\/\d+$/.test(path)) {
      return <Suspense fallback={<Splash />}><PublicJobs lang={lang} onLang={changeLanguage} /></Suspense>;
    }
    if (path === '/install') {
      return <Suspense fallback={<Splash />}><Install lang={lang} onLang={changeLanguage} /></Suspense>;
    }
    if (path === '/swipe') {
      return <Suspense fallback={<Splash />}><PublicDeck lang={lang} onLang={changeLanguage} /></Suspense>;
    }
    if (path === '/likes') {
      return <Suspense fallback={<Splash />}><PublicLikes lang={lang} onLang={changeLanguage} /></Suspense>;
    }
    if (path === '/openings') {
    return <Suspense fallback={<Splash />}><PublicOpportunities lang={lang} onLang={changeLanguage} /></Suspense>;
  }
  if (path === '/updates') {
      return <Suspense fallback={<Splash />}><Updates lang={lang} onLang={changeLanguage} /></Suspense>;
    }
    if (path !== '/') return <Navigate to="/" replace />;
    return <Landing lang={lang} onLang={changeLanguage} registration={data?.registration} />;
  }

  if (location.pathname === '/swipe') return <Navigate to='/opportunities' replace />;
  if (location.pathname === '/likes') return <Navigate to='/opportunities' replace />;
  if (location.pathname === '/openings') return <Suspense fallback={<Splash />}><PublicOpportunities lang={lang} onLang={changeLanguage} /></Suspense>;
  if (location.pathname === '/updates') return <Suspense fallback={<Splash />}><Updates lang={lang} onLang={changeLanguage} /></Suspense>;
 if (location.pathname === '/auth') return <Navigate to="/today" replace />;
  if (location.pathname === '/jobs') return <Navigate to="/feed" replace />;
  if (location.pathname === '/install') return <Navigate to="/today" replace />;
 

  const ready = !!data.profileReady;
  if (!ready && location.pathname !== '/welcome' && location.pathname !== '/profile') {
    const skipped = localStorage.getItem('sift:skipOnboarding') === '1';
    if (!skipped) return <Navigate to="/welcome" replace />;
  }

  return (
    <div className="app ledger-app">
      <a className="skip-link" href="#main">{tr("Skip to content")}</a>
      <Header user={data.user} onLogout={async () => {await api('/api/auth/logout', { method: 'POST' });me.reload();}} isAdmin={!!data.isAdmin} llm={!!data.llm} lang={lang} onLang={changeLanguage} />
      <main className="main" id="main" tabIndex={-1}>
        <Suspense fallback={<RouteLoading />}>
          <Routes>
            <Route path="/" element={<Navigate to="/today" replace />} />
            <Route path="/welcome" element={<Onboarding me={data} onDone={async () => {await me.reload();}} lang={lang} onLang={changeLanguage} />} />
            <Route path="/today" element={<Today me={data} />} />
            <Route path="/scout" element={<Scout me={data} />} />
            <Route path="/feed" element={<Feed />} />
 <Route path="/opportunities" element={<Opportunities />} />
            <Route path="/jobs/:id" element={<JobDetail me={data} lang={lang} />} />
            <Route path="/pipeline" element={<Pipeline />} />
            <Route path="/sources" element={<Sources isAdmin={!!data.isAdmin} />} />
            <Route path="/insights" element={<Insights />} />
 <Route path="/analytics" element={data.isAdmin ? <AnalyticsPage /> : <Navigate to="/today" replace />} />
            <Route path="/profile" element={<ProfilePage me={data} onSaved={() => me.reload()} />} />
            <Route path="/settings" element={<SettingsPage isAdmin={!!data.isAdmin} llm={!!data.llm} onSaved={() => me.reload()} lang={lang} onLang={changeLanguage} profile={data.profile} />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </Suspense>
      </main>
    </div>);

}

function NotFound() {
  return (
    <div className="content narrow">
      <div className="eyebrow">{tr("404 · Not in the ledger")}</div>
      <h1 className="page-title">{tr("This page is not here.")}</h1>
      <p className="page-sub">{tr("The address may be mistyped, or the page may have moved. The index is still where you left it.")}</p>
      <div className="flex gap-2 mt-4">
        <Link className="btn btn-primary" to="/today">{tr("Back to Today")}</Link>
        <Link className="btn" to="/feed">{tr("Open the feed")}</Link>
      </div>
    </div>);

}

/**
 * The bar and the palette own their own state. Keeping them out of App means
 * opening search — or Escape-ing out of it — does not re-render the page
 * underneath, which may be a 40-row feed or a posting with a PDF preview.
 */
function Header({ user, onLogout, isAdmin, llm, lang, onLang }: {user: User;onLogout: () => void;isAdmin: boolean;llm: boolean;lang: string;onLang: (lang: string) => void;}) {
  const [paletteOpen, setPaletteOpen] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
      if (e.key === 'Escape') setPaletteOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <>
      <Bar onSearch={() => setPaletteOpen(true)} user={user} onLogout={onLogout} isAdmin={isAdmin} llm={llm} lang={lang} onLang={onLang} />
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onPick={(to) => {
          setPaletteOpen(false);
          navigate(to);
        }} />
      
    </>);

}

/** Between a route click and its chunk: the shape of the page, not a spinner. */
function RouteLoading() {
  return (
    <div className="content" aria-busy="true">
      <div className="skeleton mb-3" style={{ width: 150, height: 22 }} />
      <div className="skeleton mb-2" style={{ width: 280, height: 11 }} />
      <div className="card card-pad mt-6">
        <div className="skeleton mb-2" style={{ width: '100%', height: 12 }} />
        <div className="skeleton mb-2" style={{ width: '94%', height: 12 }} />
        <div className="skeleton" style={{ width: '70%', height: 12 }} />
      </div>
    </div>);

}

function Splash({ error, onRetry }: {error?: string;onRetry?: () => void;}) {
  // A boot that never finishes must say so. Silence on a black page reads as a
  // broken product, so after four seconds the screen offers a way out.
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSlow(true), 4000);
    return () => clearTimeout(t);
  }, []);
  return (
    <main id="main" aria-busy={!error} style={{ minHeight: '100vh', display: 'grid', placeItems: 'center' }}>
      <h1 className="sr-only">{error ? tr("Sift could not start") : tr("Loading Sift")}</h1>
      <div style={{ textAlign: 'center' }}>
        <BrandMark />
        {error ?
        <>
            <p className="dim small" role="alert">{tr("The server is not answering.")}</p>
            <p className="faint tiny mt-2" style={{ maxWidth: 320 }}>{error}</p>
            <button type="button" className="btn btn-sm mt-3" onClick={onRetry}>{tr("Try again")}</button>
          </> :
        slow ?
        <>
            <p className="dim small">{tr("Still loading the index")}</p>
            <button type="button" className="btn btn-sm mt-3" onClick={() => window.location.reload()}>{tr("Reload")}</button>
          </> :

        <div className="skeleton" style={{ width: 120, height: 10, margin: '0 auto' }} />
        }
      </div>
    </main>);

}

function Rail({ stats, isAdmin }: {stats?: any;isAdmin: boolean;}) {
  const counts: Record<string, number | undefined> = {
    feed: stats?.fresh3d,
    pipeline: stats?.saved ? stats.saved + (stats.applied || 0) : undefined
  };
  return (
    <aside className="rail">
      <Link to="/today" className="brand">
        <svg className="brand-mark" viewBox="5 18 90 64" aria-hidden="true"><circle cx="35" cy="50" r="28" fill="currentColor"/><circle cx="65" cy="50" r="28" fill="currentColor"/><path d="M50 26.4A28 28 0 0 1 50 73.6A28 28 0 0 1 50 26.4Z" fill="var(--brass)" /></svg>
        <div>
          <div className="brand-name">{tr("Sift")}</div>
          <div className="brand-sub">{tr("job index")}</div>
        </div>
      </Link>

      <nav className="nav-group">
        <div className="nav-label">{tr("Workspace")}</div>
        {NAV.map((n) =>
        <NavLink key={n.to} to={n.to} className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
            <Icon name={n.icon} />
            <span>{tr(n.label)}</span>
            {counts[n.key] ? <span className="count">{nfmt(counts[n.key])}</span> : null}
          </NavLink>
        )}
      </nav>

      <nav className="nav-group">
        <div className="nav-label">{tr("You")}</div>
        <NavLink to="/profile" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
          <Icon name="user" />
          <span>{tr("Profile")}</span>
        </NavLink>
        <NavLink to="/settings" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
          <Icon name="settings" />
          <span>{tr("Settings")}</span>
        </NavLink>
 {isAdmin &&
 <NavLink to="/analytics" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
 <Icon name="chart" />
 <span>{tr("Analytics")}</span>
 </NavLink>
 }
      </nav>

      <div className="rail-foot">
        <div className="rail-note">
          {stats?.lastScan ?
          <> {tr("Last sweep")} 
            {new Date(stats.lastScan).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} ·{' '}
              {Number(stats.total || 0).toLocaleString()} {tr("postings")} 
          </> :

          <>{tr("First sweep runs automatically.")}</>
          }
        </div>
      </div>
    </aside>);

}

const TITLES: Record<string, string> = {
  '/today': 'Today',
  '/scout': 'Scout',
  '/feed': 'Feed',
 '/updates': 'Updates',
 '/openings': 'Openings',
 '/swipe': 'The deck',
 '/likes': 'Likes',
 '/opportunities': 'Opportunities',
  '/pipeline': 'Pipeline',
  '/sources': 'Sources',
  '/insights': 'Insights',
  '/profile': 'Profile',
  '/settings': 'Settings',
  '/analytics': 'Analytics',
 '/welcome': 'Set up'
};

function Bar({ onSearch, user, onLogout, isAdmin, llm, lang, onLang }: {onSearch: () => void;user: User;onLogout: () => void;isAdmin: boolean;llm: boolean;lang: string;onLang: (lang: string) => void;}) {
  const loc = useLocation();
  const [menu, setMenu] = useState(false);
  const [scan, setScan] = useState<any>(null);
  const { mode } = useTheme();
  const ref = useRef<HTMLDivElement>(null);
  const avatarRef = useRef<HTMLButtonElement>(null);
  const menuOpen = useRef(false);
  menuOpen.current = menu;

  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const res = await api('/api/scan');
        if (alive) setScan(res.scan);
      } catch {

        /* offline is fine */}
    };
    tick();
    const t = setInterval(tick, scan?.running ? 1500 : 20000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [scan?.running]);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setMenu(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && menuOpen.current) {
        setMenu(false);
        avatarRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, []);

  useEffect(() => {setMenu(false);}, [loc.pathname]);

  const title = tr(TITLES[loc.pathname] || (loc.pathname.startsWith('/jobs') ? 'Posting' : 'Sift'));

  return (
    <header className="bar ledger-bar">
      <Link to="/feed" className="ledger-brand" aria-label={tr("Sift, open the feed")}>
        <svg className="brand-mark" viewBox="5 18 90 64" aria-hidden="true"><circle cx="35" cy="50" r="28" fill="currentColor"/><circle cx="65" cy="50" r="28" fill="currentColor"/><path d="M50 26.4A28 28 0 0 1 50 73.6A28 28 0 0 1 50 26.4Z" fill="var(--brass)" /></svg>
        <span className="ledger-word">{tr("Sift")}</span>
        <span className="ledger-brand-note">{tr("job index")}</span>
      </Link>

      <nav className="ledger-nav" aria-label={tr("Primary")}>
        {NAV.map((item) =>
        <NavLink
          key={item.key}
          to={item.to}
          className={({ isActive }) => `ledger-nav-link${isActive ? ' active' : ''}`}>
          
            {tr(item.label)}
          </NavLink>
        )}
      </nav>

      <div className="ledger-tools">
        {scan?.running ?
        <span className="ledger-status is-running" title={scan.current}>
            <i /> {tr("sweeping")} {scan.providersDone}/{scan.providersTotal}
          </span> :
        scan?.lastError ?
        <span className="ledger-status is-warn" title={scan.lastError}><i /> {tr("sweep warning")}</span> :

        <span className="ledger-status" title={tr("The index is up to date")}><i /> {tr("index current")}</span>
        }

        <button className="searchbtn ledger-search" onClick={onSearch} aria-label={tr("Search everything")}>
          <Icon name="search" size={14} />
          <span>{tr("Search the index")}</span>
          <kbd>{tr("⌘K")}</kbd>
        </button>

        <Link to="/settings#appearance" className="palettebtn" aria-label={tr("Appearance — choose a colorway")} title={tr("Appearance — ten colorways")}>
          <span /><span /><span /><span />
        </Link>

        <button className="iconbtn" onClick={toggleMode} aria-label={mode === 'dark' ? tr("Switch to light mode") : tr("Switch to dark mode")} title={mode === 'dark' ? tr("Light mode") : tr("Dark mode")}>
          <Icon name={mode === 'dark' ? tr("sun") : tr("moon")} size={15} />
        </button>

        <Link
          to="/settings"
          className={`tag ledger-ai ${llm ? 'tag-sage tag-dot' : 'tag-line'}`}
          title={
          llm ? tr("A model key is set: you can ask for a second opinion or a drafted letter, per posting.") : tr("Rules-only: scoring, filtering and letters run locally with no key. Settings → AI adds a model.")


          }>
          
          {llm ? tr("AI on") : tr("AI off")}
        </Link>

      <div style={{ position: 'relative' }} ref={ref}>
        <button
            ref={avatarRef}
            className="avatar"
            type="button"
            onClick={() => setMenu((v) => !v)}
            aria-label={tr("Account")}
            aria-expanded={menu}
            aria-controls={menu ? tr("account-menu") : undefined}>
            
          {(user.name || user.email).slice(0, 1).toUpperCase()}
        </button>
        {menu &&
          <div
            className="card"
            id="account-menu"
            style={{ position: 'absolute', right: 0, top: 38, width: 200, padding: 6, zIndex: 50 }}>
            
            <div style={{ padding: '8px 10px', borderBottom: '1px solid var(--line)', marginBottom: 4 }}>
              <div className="small strong truncate">{user.name || tr("You")}</div>
              <div className="tiny faint truncate">{user.email}</div>
            </div>
            <Link to="/profile" className="nav-item" style={{ padding: '7px 10px' }} onClick={() => setMenu(false)}>
              <Icon name="user" /> <span>{tr("Profile")}</span>
            </Link>
            <Link to="/settings" className="nav-item" style={{ padding: '7px 10px' }} onClick={() => setMenu(false)}>
              <Icon name="settings" /> <span>{tr("Settings")}</span>
            </Link>
            <label style={{ display: 'block', padding: '8px 10px', borderTop: '1px solid var(--line)', marginTop: 4 }}>
              <span className="tiny faint" style={{ display: 'block', marginBottom: 5 }}>{tr("Language")}</span>
              <select
                className="input"
                style={{ width: '100%', padding: '5px 7px', fontSize: 12 }}
                value={lang}
                onChange={(e) => { onLang(e.target.value); setMenu(false); }}
                aria-label={tr("Language")}>
                {LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.native}</option>)}
              </select>
            </label>
            {isAdmin &&
            <span className="tag tag-ember" style={{ margin: '6px 10px' }}>{tr("admin")}</span>
            }
            <button type="button" className="nav-item" style={{ padding: '7px 10px', width: '100%' }} onClick={onLogout}>
              <Icon name="lock" /> <span>{tr("Sign out")}</span>
            </button>
          </div>
          }
        </div>
      </div>
    </header>);

}

type Item = {id: string;label: string;hint?: string;icon: string;to: string;};

function CommandPalette({ open, onClose, onPick }: {open: boolean;onClose: () => void;onPick: (to: string) => void;}) {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const [remote, setRemote] = useState<Item[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const searchSeq = useRef(0);

  useEffect(() => {
    if (open) {
      setQ('');
      setSel(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  useEffect(() => {
    if (!q.trim()) {
      setRemote([]);
      return;
    }
    const seq = ++searchSeq.current;
    const t = setTimeout(async () => {
      try {
        const res = await api(`/api/jobs?q=${encodeURIComponent(q)}&limit=5`);
        // Type "berlin" fast and the "ber" answer can land last; only the
        // newest query is allowed to write the list.
        if (seq !== searchSeq.current) return;
        setRemote(
          (res.jobs || []).map((j: any) => ({
            id: `j${j.id}`,
            label: j.title,
            hint: `${j.company}${j.location ? ' · ' + j.location : ''}`,
            icon: 'feed',
            to: `/jobs/${j.id}`
          }))
        );
      } catch {
        setRemote([]);
      }
    }, 180);
    return () => clearTimeout(t);
  }, [q]);

  const base: Item[] = [
  { id: 'today', label: 'Today', icon: 'today', to: '/today', hint: 'Overview' },
  { id: 'scout', label: 'Scout', icon: 'scout', to: '/scout', hint: 'Keeps searching' },
  { id: 'feed', label: 'Feed', icon: 'feed', to: '/feed', hint: 'Every posting' },
  { id: 'pipeline', label: 'Pipeline', icon: 'pipeline', to: '/pipeline', hint: 'What you applied to' },
  { id: 'sources', label: 'Sources & health', icon: 'sources', to: '/sources', hint: 'Boards and sweeps' },
  { id: 'insights', label: 'Insights', icon: 'chart', to: '/insights', hint: 'What is working' },
  { id: 'profile', label: 'Profile', icon: 'user', to: '/profile', hint: 'Targets, CV, gates' },
  { id: 'settings', label: 'Settings', icon: 'settings', to: '/settings', hint: 'Keys and cadence' }];


  const filtered = q.trim() ?
  base.filter((b) => tr(b.label).toLowerCase().includes(q.toLowerCase())) :
  base;
  const items = [...filtered, ...remote];
  const searchAll: Item = { id: 'all', label: tr('Search the index for “{q}”', { q }), icon: 'search', to: `/feed?q=${encodeURIComponent(q)}`, hint: 'Feed' };
  const list = q.trim() ? [...items, searchAll] : items;

  return (
    <Modal open={open} onClose={onClose} width={600} label={tr("Command palette")}>
      <input
        ref={inputRef}
        type="search"
        role="combobox"
        aria-label={tr("Search pages and postings")}
        aria-expanded="true"
        aria-controls="palette-results"
        aria-autocomplete="list"
        aria-activedescendant={list[sel] ? `palette-${list[sel].id}` : undefined}
        autoComplete="off"
        spellCheck={false}
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setSel(0);
        }}
        placeholder={tr("Jump to a page, or search every posting…")}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setSel((s) => Math.min(s + 1, list.length - 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setSel((s) => Math.max(s - 1, 0));
          } else if (e.key === 'Enter') {
            const item = list[sel];
            if (item) onPick(item.to);
          } else if (e.key === 'Escape') onClose();
        }} />
      
      <div className="palette-list" id="palette-results" role="listbox" aria-label={tr("Results")}>
        {list.map((item, i) =>
        <button
          key={item.id}
          id={`palette-${item.id}`}
          role="option"
          aria-selected={i === sel}
          tabIndex={-1}
          className={`palette-item ${i === sel ? 'sel' : ''}`}
          onMouseEnter={() => setSel(i)}
          onClick={() => onPick(item.to)}>
          
            <Icon name={item.icon} />
            <span className="truncate">{item.label.startsWith('Search the index') ? item.label : tr(item.label)}</span>
            <span className="kind">{tr(item.hint || '')}</span>
          </button>
        )}
        {!list.length && <div className="palette-item">{tr("Nothing matched.")}</div>}
      </div>
      <div className="palette-foot">
        <span>{tr("↑↓ move")}</span>
        <span>{tr("↵ open")}</span>
        <span>{tr("esc close")}</span>
      </div>
    </Modal>);

}