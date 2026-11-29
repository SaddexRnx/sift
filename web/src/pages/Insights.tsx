import { count, dfmt, nfmt, tr } from "../i18n.ts";import { useApi } from '../api.ts';
import { Empty, Icon } from '../ui.tsx';

type Row = {source: string;seen: number;saved: number;applied: number;replied: number;avg_score: number | null;};

export default function Insights() {
  const { data, loading } = useApi<any>('/api/insights');
  const rows: Row[] = data?.bySource || [];
  const funnel = data?.funnel || [];
  const n = (state: string) => Number(funnel.find((f: any) => f.state === state)?.n || 0);

  const applications = data?.applications;
  const applied = applications?.applications ?? n('applied') + n('interview') + n('offer') + n('rejected');
  const replied = applications?.replies ?? n('interview') + n('offer');
  const rate = applications?.replyRate ?? (applied ? Math.round(replied / applied * 100) : 0);
  const reminders: any[] = data?.dueReminders || [];

  const health: any[] = data?.health || [];
  const healthy = health.filter((h) => h.last_ok_at && (h.consecutive_failures || 0) === 0).length;
  const broken = health.filter((h) => (h.consecutive_failures || 0) > 0);
  const idle = health.filter((h) => !h.last_ok_at && !(h.consecutive_failures || 0));

  return (
    <div className="content">
      <div className="page-head">
        <div>
          <h1 className="page-title">{tr("Insights")}</h1>
          <p className="page-sub">{tr("Which boards actually produce replies. Most tools count applications; that number is not the one that matters.")}</p>
        </div>
      </div>

      <div className="grid grid-4 mb-4">
        <div className="card kpi">
          <span className="kpi-label">{tr("Applied")}</span>
          <span className="kpi-value">{nfmt(applied)}</span>
          <span className="kpi-foot">{tr("marked by you")}</span>
        </div>
        <div className="card kpi">
          <span className="kpi-label">{tr("Replied")}</span>
          <span className="kpi-value">{nfmt(replied)}</span>
          <span className="kpi-foot">{tr("recruiter replies, interviews, or offers")}</span>
        </div>
        <div className="card kpi">
          <span className="kpi-label">{tr("Reply rate")}</span>
          <span className="kpi-value">{nfmt(rate)}<span className="unit">%</span></span>
          <span className="kpi-foot">{applications?.smallSample ?? applied < 5 ? tr("small sample — interpret cautiously") : tr('{n} of {total} applied jobs', { n: nfmt(applications?.replyRateNumerator ?? replied), total: nfmt(applications?.replyRateDenominator ?? applied) })}</span>
        </div>
        <div className="card kpi">
          <span className="kpi-label">{tr("Boards healthy")}</span>
          <span className="kpi-value">{nfmt(healthy)}<span className="unit">/{health.length ? nfmt(health.length) : '…'}</span></span>
          <span className="kpi-foot">
            {broken.length ?
            count(broken.length, '{n} needs attention', '{n} need attention') :
            idle.length ?
            count(idle.length, '{n} with no board yet', '{n} with no boards yet') : tr("all answering")
            }
          </span>
        </div>
      </div>

      {applications && <div className="grid grid-3 mb-4">
        <div className="card kpi"><span className="kpi-label">{tr("Interviews")}</span><span className="kpi-value">{nfmt(applications.interviews)}</span><span className="kpi-foot">{tr("recorded events")}</span></div>
        <div className="card kpi"><span className="kpi-label">{tr("Offers")}</span><span className="kpi-value">{nfmt(applications.offers)}</span><span className="kpi-foot">{tr("recorded outcomes")}</span></div>
        <div className="card kpi"><span className="kpi-label">{tr("Median reply time")}</span><span className="kpi-value">{applications.medianReplyDays == null ? '…' : tr('{n}d', { n: applications.medianReplyDays.toFixed(1) })}</span><span className="kpi-foot">{tr("from submission to first response")}</span></div>
      </div>}

      {reminders.length > 0 && <div className="card mb-4"><div className="card-head"><span className="card-title">{tr("Follow-up reminders")}</span><span className="tiny faint">{count(reminders.length, '{n} open', '{n} open')}</span></div><div className="rows">{reminders.map((r) => <div className="row" key={r.id} style={{ gridTemplateColumns: 'minmax(0,1fr) auto' }}><div><a className="row-title" href={`/jobs/${r.job_id}`}>{r.title}</a><div className="row-company">{r.company} · {dfmt(new Date(r.occurred_at), { dateStyle: 'medium', timeStyle: 'short' })}</div></div><a className="btn btn-sm" href={`/jobs/${r.job_id}`}>{tr("Open workspace")}</a></div>)}</div></div>}

      <div className="card mb-4">
        <div className="card-head">
          <span className="card-title">{tr("Source performance")}</span>
          <span className="tiny faint">{tr("your pipeline only")}</span>
        </div>
        {loading ?
        <div className="pad-4"><div className="skeleton" style={{ height: 120 }} /></div> :
        rows.length ?
        <div className="scroll-x" role="region" aria-label={tr("Source performance table")} tabIndex={0}>
            <table className="table">
              <thead>
                <tr>
                  <th>{tr("Board")}</th>
                  <th className="num">{tr("In index")}</th>
                  <th className="num">{tr("Saved")}</th>
                  <th className="num">{tr("Applied")}</th>
                  <th className="num">{tr("Replied")}</th>
                  <th className="num">{tr("Avg fit")}</th>
                  <th style={{ width: 140 }}>{tr("Reply rate")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                const rt = r.applied ? Math.round(r.replied / r.applied * 100) : 0;
                return (
                  <tr key={r.source}>
                      <td><span className="src" style={{ color: 'var(--text)' }}>{r.source}</span></td>
                      <td className="num">{nfmt(r.seen)}</td>
                      <td className="num">{nfmt(r.saved)}</td>
                      <td className="num">{nfmt(r.applied)}</td>
                      <td className="num">{nfmt(r.replied)}</td>
                      <td className="num">{r.avg_score ?? '…'}</td>
                      <td>
                        <div className="flex items-center gap-2">
                          <span className="vbar" style={{ flex: 1 }}>
                            <i style={{ width: `${rt}%` }} />
                          </span>
                          <span className="tiny mono faint" style={{ width: 30, textAlign: 'right' }}>{r.applied ? `${rt}%` : '…'}</span>
                        </div>
                      </td>
                    </tr>);

              })}
              </tbody>
            </table>
          </div> :

        <div className="pad-4">
            <Empty icon="chart" title={tr("No numbers yet")} body={tr('Mark a posting applied and this table starts telling you which boards are worth the effort.')} />
          </div>
        }
      </div>


      <div className="grid grid-2 mb-4">
        <div className="card">
          <div className="card-head">
            <span className="card-title">{tr("Replies by role")}</span>
            <span className="tiny faint">{tr("the words that name your applications")}</span>
          </div>
          {data?.byTitle?.length ?
          <div className="card-pad grid" style={{ gap: 10 }}>
              {data.byTitle.map((r: any) => {
              const rt = r.sent ? Math.round(r.replied / r.sent * 100) : 0;
              return (
                <div key={r.word} className="flex items-center gap-3">
                    <span className="small" style={{ width: 110, flex: '0 0 110px' }}>{tr(r.word)}</span>
                    <span className="vbar" style={{ flex: 1 }}><i style={{ width: `${rt}%` }} /></span>
                    <span className="tiny mono faint" style={{ width: 64, textAlign: 'right' }}>
                      {nfmt(r.replied)}/{nfmt(r.sent)} · {nfmt(rt)}%
                    </span>
                  </div>);

            })}
            </div> :

          <div className="pad-4 tiny faint"> {tr("Mark a few postings applied and this names which roles get back to you. After ~30 applications your own numbers beat any generic scorer.")} 

          </div>
          }
        </div>

        <div className="card">
          <div className="card-head">
            <span className="card-title">{tr("Replies by fit")}</span>
            <span className="tiny faint">{tr("did higher scores actually reply")}</span>
          </div>
          {data?.byScore?.length ?
          <div className="card-pad grid" style={{ gap: 10 }}>
              {data.byScore.map((r: any) => {
              const rt = r.sent ? Math.round(r.replied / r.sent * 100) : 0;
              return (
                <div key={r.band} className="flex items-center gap-3">
                    <span className="mono small" style={{ width: 80, flex: '0 0 80px' }}>{tr(r.band)}</span>
                    <span className="vbar" style={{ flex: 1 }}><i style={{ width: `${rt}%` }} /></span>
                    <span className="tiny mono faint" style={{ width: 64, textAlign: 'right' }}>
                      {nfmt(r.replied)}/{nfmt(r.sent)} · {nfmt(rt)}%
                    </span>
                  </div>);

            })}
            </div> :

          <div className="pad-4 tiny faint">{tr("Nothing applied yet. This checks whether the scorer's promises hold in your real pipeline.")}</div>
          }
        </div>
      </div>

      <div className="grid grid-2">
        <div className="card">
          <div className="card-head"><span className="card-title">{tr("Where you have applied")}</span></div>
          {data?.byCompany?.length ?
          <div className="card-pad grid" style={{ gap: 8 }}>
              {data.byCompany.map((c: any) =>
            <div key={c.company} className="flex justify-between small">
                  <span className="truncate">{c.company}</span>
                  <span className="mono faint">{nfmt(c.applied)}</span>
                </div>
            )}
            </div> :

          <div className="pad-4 tiny faint">{tr("Nothing yet.")}</div>
          }
        </div>

        <div className="card">
          <div className="card-head"><span className="card-title">{tr("Boards that stopped answering")}</span></div>
          <div className="card-pad grid" style={{ gap: 10 }}>
            {broken.length ?
            broken.map((h) =>
            <div key={h.provider}>
                  <div className="flex justify-between small">
                    <span className="strong">{h.label || h.provider}</span>
                    <span className="tag tag-amber">{nfmt(h.consecutive_failures)}×</span>
                  </div>
                  <div className="tiny faint truncate" title={h.last_error}>{h.last_error || tr("no error recorded")}</div>
                </div>
            ) :

            <div className="flex items-center gap-2 small dim">
                <Icon name="check" size={14} /> {tr("Every configured board answered on its last run.")} 
            </div>
            }
            <a href="/sources" className="btn btn-sm mt-2">{tr("Open sources")}</a>
          </div>
        </div>
      </div>
    </div>);

}