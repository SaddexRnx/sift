import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { nfmt, tr } from '../i18n.ts';
import { api, useApi, type Job } from '../api.ts';
import { Empty, Icon, useToast } from '../ui.tsx';
import { JobRow } from '../components/JobRow.tsx';

type ScoutResponse = {
  jobs: Job[];
  best: number | null;
  watched: number;
  fresh: number;
  minScore: number;
  days: number;
  lastScan: string | null;
  generatedAt: string;
};

const SINCE_KEY = 'sift:scout:since';
const WATCH_KEY = 'sift:scout:watching';
const POLL_MS = 30_000;

/**
 * Scout keeps looking when you are not.
 *
 * The sweep re-ranks the index for your CV every few hours; this page is the
 * window onto it. While "keep searching" is on it re-reads the newest strong
 * matches every half minute, highlights what arrived since you last looked,
 * and only moves the "seen" line when you tell it to, so nothing slips past.
 */
export default function Scout({ me }: { me: any }) {
  const toast = useToast();
  const ready = !!me?.profileReady;

  const [minScore, setMinScore] = useState<number>(() => Number(localStorage.getItem('sift:scout:min') || 55) || 55);
  const [watching, setWatching] = useState<boolean>(() => localStorage.getItem(WATCH_KEY) !== '0');
  const [since, setSince] = useState<string | null>(() => localStorage.getItem(SINCE_KEY) || null);
  const [finds, setFinds] = useState(0);

  const path = useMemo(() => {
    const params = new URLSearchParams({ min: String(minScore), days: '7' });
    if (since) params.set('since', since);
    return '/api/scout?' + params.toString();
  }, [minScore, since]);

  const scout = useApi<ScoutResponse>(ready ? path : null);

  useEffect(() => {
    localStorage.setItem('sift:scout:min', String(minScore));
  }, [minScore]);

  useEffect(() => {
    localStorage.setItem(WATCH_KEY, watching ? '1' : '0');
  }, [watching]);

  // While watching, the query without the "since" filter runs on a quiet timer.
  // The difference between the two totals is what arrived since you looked.
  useEffect(() => {
    if (!watching || !ready) return;
    let alive = true;
    const tick = async () => {
      try {
        const params = new URLSearchParams({ min: String(minScore), days: '7' });
        if (since) params.set('since', since);
        const res = await api<ScoutResponse>('/api/scout?' + params.toString());
        if (alive) setFinds(res.fresh);
      } catch {
        /* a failed tick just waits for the next one */
      }
    };
    tick();
    const timer = window.setInterval(tick, POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [watching, ready, minScore, since]);

  const markSeen = useCallback(() => {
    const at = new Date().toISOString();
    localStorage.setItem(SINCE_KEY, at);
    setSince(at);
    setFinds(0);
    toast.push(tr('Marked as seen. Scout starts counting from now.'));
  }, [toast]);

  const jobs: Job[] = scout.data?.jobs || [];
  const s = scout.data;

  return (
    <div className="content">
      <header className="today-head">
        <div className="today-intro">
          <div className="eyebrow today-date">
            <Icon name="scout" size={14} /> {tr('Keeps searching')}
          </div>
          <h1 className="page-title">{tr('Scout')}</h1>
          <p className="page-sub today-lede">
            {ready
              ? tr('The sweep re-ranks the index against your CV after every pass. Scout surfaces the best matches it finds, and keeps counting new ones while this page is open.')
              : tr('Add your targets and Scout can watch the index for you. It takes about ninety seconds.')}
          </p>
        </div>
        <div className="head-actions">
          <button
            className={`btn ${watching ? 'btn-primary' : ''}`}
            onClick={() => setWatching((v) => !v)}
            aria-pressed={watching}>
            <Icon name={watching ? 'bell' : 'search'} size={15} />
            {watching ? tr('Keep searching: on') : tr('Keep searching: off')}
          </button>
          {ready && (
            <button className="btn" onClick={markSeen}>
              <Icon name="check" size={15} /> {tr('Mark all seen')}
            </button>
          )}
        </div>
      </header>

      {!ready && (
        <div className="card callout mb-4">
          <div className="flex items-center gap-3 wrap">
            <div className="tag tag-ember">{tr('Next step')}</div>
            <div style={{ flex: 1, minWidth: 220 }}>
              <div className="strong">{tr('Scout needs a profile to score against')}</div>
              <div className="small dim">{tr('Target titles, skills and the countries you will work in. Nothing leaves the machine.')}</div>
            </div>
            <Link className="btn btn-primary" to="/profile">{tr('Set it up')}</Link>
          </div>
        </div>
      )}

      {ready && (
        <>
          <div className="grid grid-4 mb-4">
            <div className="card kpi" aria-live="polite">
              <span className="kpi-label">{tr('New since you looked')}</span>
              <span className="kpi-value">{nfmt(finds)}</span>
              <span className="kpi-foot">{watching ? tr('watching every 30 seconds') : tr('watching is paused')}</span>
            </div>
            <Link to="/feed?sort=new" className="card kpi">
              <span className="kpi-label">{tr('Best match in 7 days')} <Icon name="arrowRight" size={13} className="kpi-go" /></span>
              <span className="kpi-value">{s?.best != null ? nfmt(s.best) : '…'}</span>
              <span className="kpi-foot">{tr('scored {min} or better', { min: nfmt(s?.minScore ?? minScore) })}</span>
            </Link>
            <Link to={`/feed?minScore=${minScore}&maxAge=7&sort=score`} className="card kpi">
              <span className="kpi-label">{tr('Matches in 7 days')} <Icon name="arrowRight" size={13} className="kpi-go" /></span>
              <span className="kpi-value">{s ? nfmt(s.watched) : '…'}</span>
              <span className="kpi-foot">{tr('cleared your gates')}</span>
            </Link>
            <div className="card kpi">
              <label className="kpi-label" htmlFor="scout-floor" style={{ cursor: 'pointer' }}>{tr('Score floor')}</label>
              <input
                id="scout-floor"
                type="range"
                min="0"
                max="95"
                step="5"
                value={minScore}
                onChange={(e) => setMinScore(Number(e.target.value))}
                style={{ width: '100%' }}
                aria-label={tr('Minimum match score')}
              />
              <span className="kpi-foot">{tr('Scout reports {min} and above', { min: nfmt(minScore) })}</span>
            </div>
          </div>

          <div className="card">
            <div className="card-head">
              <div className="card-heading">
                <div className="eyebrow">{tr('Found for you')}</div>
                <span className="card-title">{tr('Strongest matches, newest first')}</span>
              </div>
              {finds > 0 && <span className="tag tag-sage tag-dot">{tr('{n} new', { n: nfmt(finds) })}</span>}
            </div>

            {scout.loading && !scout.data ? (
              <div className="pad-4 tiny faint">{tr('Reading the index…')}</div>
            ) : scout.error && !scout.data ? (
              <div className="pad-4">
                <Empty
                  icon="alert"
                  title={tr('The scout could not read the index.')}
                  body={scout.error}
                  action={<button className="btn" onClick={() => scout.reload()}>{tr('Try again')}</button>} />
              </div>
            ) : jobs.length ? (
              <div className="rows">
                {jobs.map((job) => (
                  <JobRow key={job.id} job={job} onChange={() => scout.reload()} />
                ))}
              </div>
            ) : (
              <div className="pad-4">
                <Empty
                  icon="scout"
                  title={tr('Nothing above {min} yet.', { min: nfmt(minScore) })}
                  body={tr('The sweep runs every few hours and Scout re-checks every 30 seconds while watching. Lower the floor, or widen your targets in Profile.')}
                  action={<Link className="btn" to="/profile">{tr('Open profile')}</Link>} />
              </div>
            )}
          </div>

          <p className="tiny faint mt-2">
            {s?.lastScan
              ? tr('Last sweep {when}. Scout reads the same ranked index; no separate crawl runs for you.', { when: new Date(s.lastScan).toLocaleString() })
              : tr('The first sweep runs automatically after boot.')}
          </p>
        </>
      )}
    </div>
  );
}
