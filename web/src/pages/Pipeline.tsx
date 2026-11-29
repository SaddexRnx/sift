import { count, nfmt, tr } from "../i18n.ts";import { Link } from 'react-router-dom';
import { useApi, type Job } from '../api.ts';
import { Empty, Icon, Score, cleanLocation } from '../ui.tsx';

const COLUMNS: Array<{key: string;label: string;hint: string;}> = [
{ key: 'saved', label: 'Saved', hint: 'Decided to look again' },
{ key: 'applied', label: 'Applied', hint: 'Sent, waiting' },
{ key: 'interview', label: 'Interview', hint: 'They replied' },
{ key: 'offer', label: 'Offer', hint: 'The good one' },
{ key: 'rejected', label: 'Closed', hint: 'Learn from it' }];


export default function Pipeline() {
  const { data, loading } = useApi<{columns: Record<string, Job[]>;total: number;}>('/api/pipeline');
  const cols = data?.columns || {};
  const total = data?.total || 0;

  return (
    <div className="content">
      <div className="page-head">
        <div>
          <h1 className="page-title">{tr("Pipeline")}</h1>
          <p className="page-sub">
            {total ? tr('{n} in play. Move a card by opening it and setting a state.', { n: count(total, '{n} application', '{n} applications') }) : tr("Nothing in play yet — save a posting and it appears here.")}
          </p>
        </div>
        <Link className="btn" to="/feed?state=saved"><Icon name="feed" /> {tr("Saved postings")}</Link>
      </div>

      {loading ?
      <div className="kanban">
          {COLUMNS.map((c) =>
        <div className="kcol" key={c.key}>
              <div className="kcol-head"><span className="kcol-title">{tr(c.label)}</span></div>
              <div className="pad-4"><div className="skeleton" style={{ height: 44 }} /></div>
            </div>
        )}
        </div> :
      total === 0 ?
      <Empty
        icon="pipeline"
        headingLevel={2}
        title={tr("An empty pipeline is a clean start")}
        body={tr('Save a posting from the feed, then mark it applied when you send it. Sift keeps the history so follow-ups and reply rates are real numbers, not guesses.')}
        action={<Link className="btn btn-primary" to="/feed">{tr("Browse the feed")}</Link>} /> :


      <div className="kanban">
          {COLUMNS.map((c) => {
          const items = cols[c.key] || [];
          return (
            <div className="kcol" key={c.key}>
                <div className="kcol-head">
                  <div>
                    <span className="kcol-title">{tr(c.label)}</span>
                    <div className="tiny faint" style={{ marginTop: 2 }}>{tr(c.hint)}</div>
                  </div>
                  <span className="kcol-n">{nfmt(items.length)}</span>
                </div>
                {items.map((j) =>
              <Link className="kcard" to={`/jobs/${j.id}`} key={j.id}>
                    <div className="kcard-title">{j.title}</div>
                    <div className="kcard-meta">
                      <span className="truncate">{j.company}</span>
                      <span className="ml-auto shrink-0">{j.score != null ? <Score value={j.score} size="sm" /> : null}</span>
                    </div>
                    {j.location &&
                <div className="kcard-meta mt-1">
                        <span className="truncate">{cleanLocation(j.location, j.country)}</span>
                      </div>
                }
                  </Link>
              )}
                {!items.length && <div className="tiny faint" style={{ padding: '14px 12px' }}>{tr("Nothing here.")}</div>}
              </div>);

        })}
        </div>
      }
    </div>);

}
