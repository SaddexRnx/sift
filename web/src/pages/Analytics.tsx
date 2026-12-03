import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { dfmt, getLocale, nfmt, tr } from '../i18n.ts';
import { api, useApi } from '../api.ts';
import { Empty, Icon, useToast } from '../ui.tsx';

/**
 * What the index gets read, and how much. The page is written for the person
 * who runs the desk, so it answers three questions before anything else:
 * did anyone come today, which page did they open, and is that better than
 * yesterday. The privacy note at the bottom is not a disclaimer - it is the
 * specification of the feature, and it is the part that must stay true.
 */
type Analytics = {
  today: string;
  days: number;
  since: string;
  todayViews: number;
  yesterdayViews: number;
  sinceViews: number;
  todayVisitors: number;
  sinceVisitors: number;
  monthViews: number;
  lastMonthViews: number;
  monthVisitors: number;
  allTimeViews: number;
  allTimeVisitors: number;
  firstDay: string | null;
  series: Array<{ day: string; weekday: string; views: number; visitors: number }>;
  hourly: Array<{ hour: number; views: number }>;
  topToday: { route: string; views: number } | null;
  topYesterday: { route: string; views: number } | null;
  topPages: Array<{ route: string; kind: string; views: number }>;
  kinds: Array<{ kind: string; views: number }>;
};

const PAGES = [7, 30, 90];

/** A page kind in words a person uses, not the slug the server stores. */
const KIND_LABEL: Record<string, { en: string; fr: string }> = {
  landing: { en: 'Home', fr: 'Accueil' },
  openings: { en: 'Openings', fr: 'Ouvertures' },
  'public-jobs': { en: 'Public jobs', fr: 'Offres publiques' },
  'public-posting': { en: 'Public posting', fr: 'Offre publique' },
  updates: { en: 'Updates', fr: 'Mises à jour' },
  install: { en: 'Install', fr: 'Installer' },
  auth: { en: 'Sign in', fr: 'Connexion' },
  desk: { en: 'Today', fr: "Aujourd'hui" },
  settings: { en: 'Settings', fr: 'Réglages' },
  sources: { en: 'Sources', fr: 'Sources' },
  insights: { en: 'Insights', fr: 'Analyses' },
  opportunities: { en: 'Opportunities', fr: 'Opportunités' },
  feed: { en: 'Feed', fr: 'Fil' },
  pipeline: { en: 'Pipeline', fr: 'Suivi' },
  posting: { en: 'Posting', fr: 'Offre' },
  onboarding: { en: 'Setup', fr: 'Installation' },
analytics: { en: 'Analytics', fr: 'Statistiques' },
};

/** A page kind in the reader's language. */
const kindLabel = (kind: string) => {
  const entry = KIND_LABEL[kind];
  if (!entry) return kind;
  return getLocale() === 'fr' ? entry.fr : entry.en;
};
/** The name a route is spoken as. '/jobs/:id' is 'A posting', not a path. */
function routeLabel(route: string) {
  if (route === '/') return tr('Home');
  if (route === '/jobs/:id' || route === '/analytics') return tr(pageName(route));
  if (/^\/jobs\/\d+$/.test(route)) return tr('A posting');
  return route;
}

function pageName(route: string) {
 return route === '/analytics' ? 'Analytics' : 'A posting';
}

const pct = (value: number, total: number) => (total > 0 ? Math.round((value / total) * 100) : 0);

const change = (now: number, before: number) => {
  if (!before) return now > 0 ? { text: tr('new'), tone: 'good' } : { text: tr('no change'), tone: 'flat' };
  const delta = Math.round(((now - before) / before) * 100);
  if (delta === 0) return { text: tr('no change'), tone: 'flat' };
  return { text: `${delta > 0 ? '+' : ''}${delta}%`, tone: delta > 0 ? 'good' : 'bad' };
};

export default function AnalyticsPage() {
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const days = PAGES.includes(Number(params.get('days'))) ? Number(params.get('days')) : 30;
  const data = useApi<Analytics>(`/api/admin/analytics?days=${days}`, [days]);
  const [confirmWipe, setConfirmWipe] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    document.title = `${tr('Analytics')} · Sift`;
  }, []);

  const wipe = async () => {
    setBusy(true);
    try {
      await api('/api/admin/analytics', { method: 'DELETE' });
      await data.reload();
      setConfirmWipe(false);
      toast.push(tr('Page-view data deleted'));
    } catch (error: any) {
      toast.push(error.message || tr('Could not delete the page-view data'));
    } finally {
      setBusy(false);
    }
  };

  if (data.error) {
    return (
      <div className="content">
        <Empty icon="shield" title={tr('Analytics are for the admin')} body={data.error} />
      </div>
    );
  }

  if (!data.data) {
    return (
      <div className="content">
        <div className="page-head">
          <div>
            <div className="eyebrow">{tr('Admin')}</div>
            <h1 className="page-title">{tr('Analytics')}</h1>
          </div>
        </div>
        <div className="grid grid-3 gap-3">
          {[0, 1, 2].map((i) => <div key={i} className="card card-pad"><div className="skeleton" style={{ height: 46 }} /></div>)}
        </div>
      </div>
    );
  }

  const a = data.data;
  const todayChange = change(a.todayViews, a.yesterdayViews);
  const monthChange = change(a.monthViews, a.lastMonthViews);
  const peak = Math.max(1, ...a.series.map((d) => d.views));
  const hourPeak = Math.max(1, ...a.hourly.map((h) => h.views));
  const totalKindViews = a.kinds.reduce((n, k) => n + k.views, 0);
  const quiet = a.allTimeViews === 0;

  return (
    <div className="content analytics-page">
      <div className="page-head">
        <div>
          <div className="eyebrow">{tr('Admin')}</div>
          <h1 className="page-title">{tr('Analytics')}</h1>
          <p className="page-sub">{tr('How many people opened the index, and which pages they read. Counted without identifying anyone: no address, no cookie and no account is stored with a visit.')}</p>
        </div>
        <div className="flex gap-2 items-center">
          <a className="btn btn-sm" href={`/api/admin/analytics/export?days=${days}`} download>
            <Icon name="download" size={13} /> {tr('Export CSV')}
          </a>
          {confirmWipe ?
            <>
              <button type="button" className="btn btn-sm btn-danger" onClick={wipe} disabled={busy}>
                {busy ? tr('Deleting…') : tr('Delete everything')}
              </button>
              <button type="button" className="btn btn-sm" onClick={() => setConfirmWipe(false)}>{tr('Cancel')}</button>
            </> :
            <button type="button" className="btn btn-sm" onClick={() => setConfirmWipe(true)} title={tr('Remove every page view this instance has stored')}>
              <Icon name="trash" size={13} /> {tr('Delete data')}
            </button>
          }
        </div>
      </div>

      {quiet &&
        <div className="card card-pad mb-4 analytics-quiet">
          <div className="flex gap-2 items-center">
            <Icon name="info" size={15} />
            <span className="small">{tr('Nothing has been counted yet. Open a page in this browser and it will appear here within seconds. Only real page opens count: API calls, assets and bots are ignored.')}</span>
          </div>
        </div>
      }

      <div className="grid grid-3 gap-3 mb-4">
        <Stat
          label={tr('Page views today')}
          value={nfmt(a.todayViews)}
          note={a.yesterdayViews ? tr('{n} yesterday', { n: nfmt(a.yesterdayViews) }) : tr('No views yesterday')}
          delta={todayChange}
        />
        <Stat
          label={tr('Visitors today')}
          value={nfmt(a.todayVisitors)}
          note={tr('Estimated from distinct addresses, kept only as a bitmap')}
          estimated
        />
        <Stat
          label={tr('Visitors this month')}
          value={nfmt(a.monthVisitors)}
          note={tr('{n} views so far', { n: nfmt(a.monthViews) })}
          delta={monthChange}
          estimated
        />
      </div>

      <div className="grid grid-3 gap-3 mb-4">
        <MiniCard label={tr('Views, last {n} days', { n: String(days) })} value={nfmt(a.sinceViews)} note={tr('{n} visitors (est.)', { n: nfmt(a.sinceVisitors) })} />
        <MiniCard label={tr('Most read today')} value={a.topToday ? routeLabel(a.topToday.route) : '—'} note={a.topToday ? tr('{n} views', { n: nfmt(a.topToday.views) }) : tr('No views yet today')} mono={!!a.topToday} />
        <MiniCard label={tr('Since {date}', { date: dfmt(new Date(a.firstDay || a.today), { month: 'short', day: 'numeric', year: 'numeric' }) })} value={nfmt(a.allTimeViews)} note={tr('{n} visitors (est.), all time', { n: nfmt(a.allTimeVisitors) })} />
      </div>

      <section className="card mb-4">
        <div className="card-head">
          <span className="card-title">{tr('Page views per day')}</span>
          <div className="flex gap-1" role="group" aria-label={tr('Range')}>
            {PAGES.map((option) => (
              <button
                key={option}
                type="button"
                className={`btn btn-sm ${option === days ? 'is-on' : ''}`}
                aria-pressed={option === days}
                onClick={() => setParams(option === 30 ? {} : { days: String(option) })}
              >
                {tr('{n} days', { n: String(option) })}
              </button>
            ))}
          </div>
        </div>
        <div className="card-pad">
          <div className="analytics-bars" role="img" aria-label={tr('Daily page views for the last {n} days', { n: String(a.series.length) })}>
            {a.series.map((d) => (
              <div className="analytics-bar" key={d.day} title={`${d.day} · ${nfmt(d.views)} ${tr('views')} · ${nfmt(d.visitors)} ${tr('visitors (est.)')}`}>
                <div className="analytics-bar-fill" style={{ height: `${Math.max(d.views ? 3 : 0, (d.views / peak) * 100)}%` }} />
              </div>
            ))}
          </div>
          <div className="analytics-axis tiny faint">
            <span>{a.series.length ? dfmt(new Date(a.series[0].day), { month: 'short', day: 'numeric' }) : ''}</span>
            <span>{tr('peak {n} views in a day', { n: nfmt(peak) })}</span>
            <span>{tr('today')}</span>
          </div>
        </div>
      </section>

      <div className="grid grid-2 gap-3 mb-4 analytics-lists">
        <section className="card">
          <div className="card-head">
            <span className="card-title">{tr('Most visited pages')}</span>
            <span className="tiny faint">{tr('{n} days', { n: String(days) })}</span>
          </div>
          {a.topPages.length === 0 ?
            <div className="card-pad tiny faint">{tr('No page has been read yet.')}</div> :
            <div className="scroll-x">
              <table className="table">
                <thead><tr><th>{tr('Page')}</th><th className="num">{tr('Views')}</th><th className="num">{tr('Share')}</th></tr></thead>
                <tbody>
                  {a.topPages.map((p) => (
                    <tr key={`${p.route}:${p.kind}`}>
                      <td>
                        <span className="mono small">{routeLabel(p.route)}</span>
                        <div className="tiny faint">{kindLabel(p.kind)}</div>
                      </td>
                      <td className="num">{nfmt(p.views)}</td>
                      <td className="num faint">{pct(p.views, a.sinceViews)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          }
        </section>

        <section className="card">
          <div className="card-head">
            <span className="card-title">{tr('Public and signed-in')}</span>
            <span className="tiny faint">{tr('{n} days', { n: String(days) })}</span>
          </div>
          <div className="card-pad">
            {a.kinds.length === 0 ?
              <div className="tiny faint">{tr('Nothing counted yet.')}</div> :
              a.kinds.map((k) => (
                <div className="analytics-kind" key={k.kind}>
                  <div className="flex justify-between small">
                    <span>{kindLabel(k.kind)}</span>
                    <span className="mono faint">{nfmt(k.views)} · {pct(k.views, totalKindViews)}%</span>
                  </div>
                  <div className="analytics-kind-track"><div className="analytics-kind-fill" style={{ width: `${pct(k.views, totalKindViews)}%` }} /></div>
                </div>
              ))}
          </div>
        </section>
      </div>

      <section className="card mb-4">
        <div className="card-head">
          <span className="card-title">{tr('Today, by hour (UTC)')}</span>
          <span className="tiny faint">{tr('{n} views', { n: nfmt(a.todayViews) })}</span>
        </div>
        <div className="card-pad">
          <div className="analytics-hours" role="img" aria-label={tr('Page views today, hour by hour')}>
            {a.hourly.map((h) => (
              <div className="analytics-hour" key={h.hour} title={`${String(h.hour).padStart(2, '0')}:00 · ${nfmt(h.views)} ${tr('views')}`}>
                <div className="analytics-hour-fill" style={{ height: `${Math.max(h.views ? 4 : 0, (h.views / hourPeak) * 100)}%` }} />
              </div>
            ))}
          </div>
          <div className="analytics-axis tiny faint">
            <span>00</span><span>06</span><span>12</span><span>18</span><span>23</span>
          </div>
        </div>
      </section>

      <section className="card card-pad analytics-privacy">
        <div className="eyebrow">{tr('What is counted, and what is never kept')}</div>
        <div className="grid grid-2 gap-3 mt-2">
          <div>
            <div className="small strong mb-2">{tr('Kept')}</div>
            <ul className="analytics-list">
              <li>{tr('The page you opened, the day and the hour it was opened.')}</li>
              <li>{tr('Which page it was, as one kind: the landing page, the public job list, a posting, your desk.')}</li>
              <li>{tr('A 64 KB bitmap of scrambled, truncated hints of today\u2019s addresses. It can answer \u201chave I seen this one?\u201d and cannot be turned back into an address. It is deleted with its day.')}</li>
            </ul>
          </div>
          <div>
            <div className="small strong mb-2">{tr('Never kept')}</div>
            <ul className="analytics-list">
              <li>{tr('The address a visit came from, or any part of it.')}</li>
              <li>{tr('Accounts, names, search terms, or anything that links two visits to one person.')}</li>
              <li>{tr('Tracking cookies and third-party scripts. The one cookie set here lasts two seconds, so a reload is not counted twice, and holds nothing about you.')}</li>
              <li>{tr('Your own admin visits, API calls, assets, 404s and redirects: none of them are counted.')}</li>
            </ul>
          </div>
        </div>
        <p className="tiny faint mt-3">
          {tr('Page views are kept for {n} days and then deleted automatically. Delete data removes every count immediately; CSV exports are watermarks and cannot be undone.', { n: '400' })}
        </p>
      </section>
    </div>
  );
}

function Stat({ label, value, note, delta, estimated }: { label: string; value: string; note: string; delta?: { text: string; tone: string }; estimated?: boolean }) {
  return (
    <section className="card card-pad analytics-stat">
      <div className="eyebrow">{label}</div>
      <div className="analytics-stat-value">{value}</div>
      <div className="flex justify-between items-center mt-2 gap-2">
        <span className="tiny faint">{note}</span>
        {delta && <span className={`tag ${delta.tone === 'good' ? 'tag-sage' : delta.tone === 'bad' ? 'tag-ember' : 'tag-line'}`}>{delta.text}</span>}
      </div>
      {estimated && <span className="analytics-est tiny faint">{tr('estimated')}</span>}
    </section>
  );
}

function MiniCard({ label, value, note, mono }: { label: string; value: string; note: string; mono?: boolean }) {
  return (
    <section className="card card-pad analytics-stat">
      <div className="eyebrow">{label}</div>
      <div className={`analytics-stat-value ${mono ? 'mono analytics-stat-sm' : ''}`}>{value}</div>
      <div className="tiny faint mt-2">{note}</div>
    </section>
  );
}