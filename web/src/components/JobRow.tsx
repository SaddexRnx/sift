import { tr } from "../i18n.ts";import { memo } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, money, timeAgo, type Job } from '../api.ts';
import { Age, Icon, Remote, Score, SourceTag, cleanLocation, useToast } from '../ui.tsx';

/**
 * One posting, one line. The whole interaction model:
 *   click  → read it
 *   s      → save       x → dismiss       ↵ → open
 * Every action confirms with a toast that can be undone, so a misfire costs
 * one click rather than a lost job.
 */
export const JobRow = memo(function JobRow({ job, onChange, selected }: {job: Job;onChange?: () => void;selected?: boolean;}) {
  const nav = useNavigate();
  const toast = useToast();

  const setState = async (state: string, undo?: string) => {
    try {
      await api(`/api/jobs/${job.id}/state`, { method: 'POST', body: { state } });
      onChange?.();
      if (undo) {
        toast.push(state === 'dismissed' ? tr('Dismissed') : state === 'saved' ? tr('Saved') : undo === 'saved' ? tr('Removed from saved') : tr('Updated'), {
          label: tr('Undo'),
          run: async () => {
            await api(`/api/jobs/${job.id}/state`, { method: 'POST', body: { state: undo } });
            onChange?.();
          }
        });
      }
    } catch (e: any) {
      toast.push(e.message || tr('Could not update'));
    }
  };

  const saved = job.state === 'saved';

  return (
    <div className="row" style={selected ? { background: 'var(--brass-soft)' } : undefined}>
      <a
        className="row-link"
        href={`/jobs/${job.id}`}
        onClick={(e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
          e.preventDefault();
          nav(`/jobs/${job.id}`);
        }}
        aria-label={`${job.title} ${tr('at')} ${job.company}`} />
      
      <Score value={job.score} />
      <div style={{ minWidth: 0 }}>
        <div className="row-title">
          <span className="truncate">{job.title}</span>
          <Remote value={job.remote} />
        </div>
        <div className="row-company">
          <span className="strong" style={{ color: 'var(--text-dim)' }}>{job.company}</span>
          {job.ghost && job.ghost.level !== 'fresh' &&
          <span
            className={`tiny ${job.ghost.repost || job.ghost.level === 'stale' ? '' : 'faint'}`}
            style={job.ghost.repost || job.ghost.level === 'stale' ? { color: 'var(--amber)' } : undefined}
            title={job.ghost.repost ? tr("Reposted from an older listing") : tr('Open {n} days', { n: job.ghost.ageDays })}>
            
              {job.ghost.repost ? tr("reposted") : tr('{n}d', { n: job.ghost.ageDays })}
            </span>
          }
          {cleanLocation(job.location, job.country) && <><span className="row-sep">·</span><span className="truncate">{cleanLocation(job.location, job.country)}</span></>}
          {money(job.salary_min, job.salary_max, job.currency) &&
          <><span className="row-sep">·</span><span className="mono tiny">{money(job.salary_min, job.salary_max, job.currency)}</span></>
          }
        </div>
      </div>
      <div className="row-meta">
        <SourceTag source={job.source} count={job.source_count} />
        <Age iso={job.posted_at || job.first_seen_at} />
        <div className="row-actions">
          <button
            className={`iconbtn ${saved ? 'active' : ''}`}
            title={saved ? tr("Remove from saved") : tr("Save (s)")}
            aria-label={saved ? tr("Unsave") : tr("Save")}
            onClick={() => setState(saved ? 'new' : 'saved', saved ? 'saved' : 'dismissed')}>
            
            <Icon name="bookmark" />
          </button>
          <button className="iconbtn danger" title={tr("Dismiss (x)")} aria-label={tr("Dismiss")} onClick={() => setState('dismissed', 'new')}>
            <Icon name="x" />
          </button>
        </div>
      </div>
    </div>);

});

export function JobRowCompact({ job }: {job: Job;}) {
  return (
    <a className="row" href={`/jobs/${job.id}`} style={{ gridTemplateColumns: '40px minmax(0,1fr)' }}>
      <Score value={job.score} size="sm" />
      <div style={{ minWidth: 0 }}>
        <div className="row-title" style={{ fontSize: 13 }}>
          <span className="truncate">{job.title}</span>
        </div>
        <div className="row-company">
          <span>{job.company}</span>
          <span className="row-sep">·</span>
          <span>{timeAgo(job.posted_at || job.first_seen_at)}</span>
        </div>
      </div>
    </a>);

}
