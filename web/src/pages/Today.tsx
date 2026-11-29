import { count, dfmt, nfmt, tr } from "../i18n.ts";import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, useApi, type Job } from '../api.ts';
import { Empty, Icon, RowsSkeleton, useToast } from '../ui.tsx';
import { JobRow } from '../components/JobRow.tsx';

const num = (v: number | null | undefined) =>
v == null ? '…' : nfmt(v);

export default function Today({ me }: {me: any;}) {
  const toast = useToast();
  const nav = useNavigate();
  const stats = useApi<any>('/api/stats', []);
  const follow = useApi<any>('/api/followups?within=7', []);
  const [scanning, setScanning] = useState(false);
  const s = stats.data?.stats;
  const top: Job[] = stats.data?.top || [];
  const scan = stats.data?.scan;
  const ready = !!me.profileReady;

  const now = new Date();
  const hour = now.getHours();
  const greeting = hour < 12 ? tr('Good morning') : hour < 18 ? tr('Good afternoon') : tr('Good evening');
  const first = String(me.user?.name || '').trim().split(/\s+/)[0];
  const dateline = dfmt(now, { weekday: 'long', day: 'numeric', month: 'long' });
  const strong = s?.strongMatches ?? 0;
  const review = strong || s?.fresh3d || 0;

  const runScan = async () => {
    setScanning(true);
    try {
      const res = await api<any>('/api/scan', { method: 'POST', body: { scope: 'all' } });
      toast.push(res.started ? tr('Sweep started — the index fills as it goes') : res.reason || tr('Could not start'));
      setTimeout(() => stats.reload(), 1200);
    } catch (e: any) {
      toast.push(e.message || tr('Scan failed'));
    } finally {
      setScanning(false);
    }
  };

  return (
    <div className="content">
      <header className="today-head">
        <div className="today-intro">
          <div className="eyebrow today-date">{dateline}</div>
          <h1 className="page-title today-greeting">{greeting}{first ? `, ${first}` : ''}.</h1>
          <p className="page-sub today-lede">
            {stats.loading && !s ?
            tr('Reading the index…') :
            ready ?
            <><strong>{num(strong)}</strong> {tr("postings clear your gates.")} <strong>{num(s?.fresh3d)}</strong> {tr("arrived in the last three days; the desk is sorted.")}</> :

            tr('Add your targets and Sift can rank the index for you. It takes about ninety seconds.')
            }
          </p>
        </div>
        <div className="head-actions">
          <button className="btn" onClick={runScan} disabled={scanning || scan?.running}>
            <Icon name="refresh" /> {scanning || scan?.running ? tr('Sweeping…') : tr('Run a sweep')}
          </button>
          <Link className="btn btn-primary" to={ready ? '/feed?minScore=55' : '/feed'}>
            {ready && review ? tr('Review {n}', { n: num(review) }) : tr('Open the feed')} <Icon name="arrowRight" />
          </Link>
        </div>
      </header>

      {!ready &&
      <div className="card callout mb-4">
          <div className="flex items-center gap-3 wrap">
            <div className="tag tag-ember">{tr("Next step")}</div>
            <div style={{ flex: 1, minWidth: 220 }}>
              <div className="strong">{tr("Finish your profile to unlock ranking")}</div>
              <div className="small dim">{tr("Titles, skills and the countries you will work in. Nothing is sent anywhere.")}</div>
            </div>
            <button className="btn btn-primary" onClick={() => nav('/profile')}>{tr("Set it up")}</button>
          </div>
        </div>
      }

      <div className="grid grid-4 mb-4 today-kpis">
        <Link to="/feed?sort=new" className="card kpi">
          <span className="kpi-label">{tr("Fresh postings")} <Icon name="arrowRight" size={13} className="kpi-go" /></span>
          <span className="kpi-value">{num(s?.fresh3d)}</span>
          <span className="kpi-foot">{tr("posted in the last 3 days")}</span>
        </Link>
        <Link to="/feed?minScore=55" className="card kpi">
          <span className="kpi-label">{tr("Strong matches")} <Icon name="arrowRight" size={13} className="kpi-go" /></span>
          <span className="kpi-value">{num(s?.strongMatches)}</span>
          <span className="kpi-foot">{tr("scored 55 or better")}</span>
        </Link>
        <Link to="/feed?state=saved" className="card kpi">
          <span className="kpi-label">{tr("Saved")} <Icon name="arrowRight" size={13} className="kpi-go" /></span>
          <span className="kpi-value">{num(s?.saved)}</span>
          <span className="kpi-foot">{tr("waiting on you")}</span>
        </Link>
        <Link to="/pipeline" className="card kpi">
          <span className="kpi-label">{tr("Applied")} <Icon name="arrowRight" size={13} className="kpi-go" /></span>
          <span className="kpi-value">{num(s?.applied)}</span>
          <span className="kpi-foot">{s?.interview ? count(s.interview, '{n} reply', '{n} replies') : tr('no replies yet')}</span>
        </Link>
      </div>

      <div className="grid split-main">
        <div className="card morning-card">
          <div className="card-head">
            <div className="card-heading">
              <div className="eyebrow">{tr("The shortlist")}</div>
              <span className="card-title">{tr("Worth your morning")}</span>
            </div>
            <Link to="/feed?minScore=55" className="small dim card-link">{tr("See all")} <Icon name="arrowRight" size={13} /></Link>
          </div>
          {stats.loading ?
          <RowsSkeleton n={3} /> :
          top.length ?
          <div className="rows">
              {top.slice(0, 3).map((j) =>
            <JobRow key={j.id} job={j} onChange={() => {stats.reload();}} />
            )}
            </div> :

          <div className="pad-4">
              <Empty
              icon="feed"
              title={ready ? tr('Nothing scored yet') : tr('No ranking without a profile')}
              body={ready ? tr('The first sweep is filling the index. Give it a moment, or run one now.') : tr('Add target titles and skills, then every posting gets a score.')}
              action={<button className="btn" onClick={ready ? runScan : () => nav('/profile')}>{ready ? tr('Run a sweep') : tr('Open profile')}</button>} />
            
            </div>
          }
        </div>

        <div className="grid today-side" style={{ gap: 14 }}>
          <div className="card">
            <div className="card-head">
              <span className="card-title">{tr("Follow-ups")}</span>
              <Link to="/pipeline" className="small dim card-link">{tr("Pipeline")} <Icon name="arrowRight" size={13} /></Link>
            </div>
            <div className="card-pad grid" style={{ gap: 4 }}>
              {follow.data?.due?.length ? (follow.data.due as any[]).slice(0, 4).map((item) =>
              <Link key={`${item.jobId}-${item.step}`} to={`/jobs/${item.jobId}`} className="followup-row">
                  <span className={`followup-dot ${item.overdue ? 'overdue' : ''}`} aria-hidden />
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span className="small strong truncate" style={{ display: 'block' }}>{item.title}</span>
                    <span className="tiny faint">
                      {item.company} · {item.overdue ? tr('{n}d overdue', { n: nfmt(Math.abs(item.dueInDays)) }) : item.dueInDays === 0 ? tr('due today') : tr('in {n}d', { n: nfmt(item.dueInDays) })}
                    </span>
                  </span>
                  <span className="tag tag-line">{item.step === 'first_nudge' ? tr('nudge') : item.step === 'second_nudge' ? tr('second') : item.step === 'thank_you' ? tr('thanks') : tr('final')}</span>
                </Link>
              ) : <div className="tiny faint">{tr("Nothing due in the next week. A nudge is suggested a week after applying, then a fortnight, then a month \u2014 silence is tracked, not guessed.")}</div>}
              {follow.data?.due?.length > 4 && <div className="tiny faint">{tr('+{n} more in the pipeline', { n: nfmt(follow.data.due.length - 4) })}</div>}
            </div>
          </div>

          <div className="card">
            <div className="card-head"><span className="card-title">{tr("Sweep status")}</span></div>
            <div className="card-pad">
              {scan?.running ?
              <>
                  <div className="flex justify-between small mb-2">
                    <span className="dim">{tr("Reading")}</span>
                    <span className="mono">{scan.providersDone}/{scan.providersTotal}</span>
                  </div>
                  <div className="vbar" style={{ width: '100%' }}>
                    <i style={{ width: `${Math.round(scan.providersDone / Math.max(1, scan.providersTotal) * 100)}%` }} />
                  </div>
                  <div className="tiny faint mt-2 truncate">{scan.current}</div>
                  <div className="flex gap-4 mt-3 tiny mono">
                    <span><span style={{ color: 'var(--sage)' }}>{scan.inserted}</span> {tr("new")}</span>
                    <span>{scan.duplicates} {tr("merged")}</span>
                    <span>{scan.errors} {tr("errors")}</span>
                  </div>
                </> :

              <>
                  <div className="small dim">{tr("Last sweep")}</div>
                  <div className="mt-1 sweep-when">{s?.lastScan ? dfmt(new Date(s.lastScan), { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : tr('queued on boot')}</div>
                  <div className="tiny faint mt-2">
                    {tr('{postings} postings · {runs}', { postings: nfmt(Number(s?.total || 0)), runs: count(stats.data?.runs?.length || 0, '{n} recent run', '{n} recent runs') })}
                  </div>
                </>
              }
            </div>
          </div>

          <div className="card">
            <div className="card-head"><span className="card-title">{tr("Needs a decision")}</span></div>
            <div className="card-pad grid" style={{ gap: 10 }}>
              <Link to="/feed?state=saved" className="decision-row">
                <span className="decision-icon"><Icon name="bookmark" size={14} /></span>
                <span style={{ flex: 1 }}>
                  <span className="small strong" style={{ display: 'block' }}>{tr("Saved, not applied")}</span>
                  <span className="tiny faint">{count(s?.saved || 0, '{n} posting', '{n} postings')}</span>
                </span>
                <Icon name="arrowRight" size={14} className="decision-arrow" />
              </Link>
              <Link to="/pipeline" className="decision-row">
                <span className="decision-icon"><Icon name="pipeline" size={14} /></span>
                <span style={{ flex: 1 }}>
                  <span className="small strong" style={{ display: 'block' }}>{tr("Applications in flight")}</span>
                  <span className="tiny faint">{count(s?.applied || 0, '{n} sent', '{n} sent')}</span>
                </span>
                <Icon name="arrowRight" size={14} className="decision-arrow" />
              </Link>
              <Link to="/insights" className="decision-row">
                <span className="decision-icon"><Icon name="chart" size={14} /></span>
                <span style={{ flex: 1 }}>
                  <span className="small strong" style={{ display: 'block' }}>{tr("Which source replies")}</span>
                  <span className="tiny faint">{tr("Reply rate by board")}</span>
                </span>
                <Icon name="arrowRight" size={14} className="decision-arrow" />
              </Link>
            </div>
          </div>

          <div className="card card-pad today-model">
            <div className="eyebrow">{tr("Model")}</div>
            <div className="small dim">
              {stats.data?.llm ?
              tr('A model key is configured. Deep scoring and cover letters are available per posting.') :
              tr('Rules-only mode. Add a key in Settings for a second opinion and drafted letters.')}
            </div>
            <Link to="/settings" className="btn btn-sm mt-3">{tr("Settings")}</Link>
          </div>
        </div>
      </div>

      {stats.data?.recent?.length ?
      <div className="card mt-4 arrivals-card">
          <div className="card-head">
            <span className="card-title">{tr("Recent arrivals")}</span>
            <Link to="/feed?sort=new" className="small dim card-link">{tr("Newest first")} <Icon name="arrowRight" size={13} /></Link>
          </div>
          <div className="rows">
            {(stats.data.recent as Job[]).slice(0, 3).map((j) =>
          <JobRow key={j.id} job={j} onChange={() => stats.reload()} />
          )}
          </div>
        </div> :
      null}
    </div>);

}