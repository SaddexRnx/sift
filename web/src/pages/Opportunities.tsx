import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, timeAgo, useDebounced } from '../api.ts';
import { Empty, Icon } from '../ui.tsx';
import { dfmt, nfmt, tr } from '../i18n.ts';

/**
 * The four registers that are not "a job": internships, training, volunteering
 * and scholarships. The first three are postings and open in the desk; a
 * scholarship has no score, no pipeline, and no employer — it links out.
 */
type Kind = 'internship' | 'training' | 'volunteer' | 'scholarship';

type Item = {
  id: string;
  kind: Kind;
  title: string;
  org: string | null;
  location: string | null;
  href: string;
  source: string;
  postedAt: string | null;
  deadline: string | null;
  level: string | null;
  summary: string | null;
  external: boolean;
  remote: boolean;
};

type Res = { kind: Kind; total: number; counts: Record<Kind, number>; items: Item[] };

const TABS: Array<{ kind: Kind; label: string; note: string }> = [
  { kind: 'internship', label: 'Internships', note: 'Summer, year-round and off-cycle — scored like any other posting.' },
  { kind: 'training', label: 'Training', note: 'Trainee, apprentice and working-student roles already in the index.' },
  { kind: 'volunteer', label: 'Volunteering', note: 'Unpaid by choice, not by accident. Kept out of salary ranking.' },
  { kind: 'scholarship', label: 'Scholarships', note: 'Funded study and fellowships, soonest deadline first.' },
];

const SOURCE_LABELS: Record<string, string> = {
  simplify2027: 'Simplify · internships',
  simplifynewgrad: 'Simplify · new grad',
  volunteerconnector: 'VolunteerConnector',
  wordpressjobs: 'WordPress Jobs',
  scholars4dev: 'Scholars4Dev',
  scholarshipscorner: 'Scholarships Corner',
  opportunitiescircle: 'Opportunities Circle',
  opportunitiesforafricans: 'Opportunities for Africans',
  opportunitydesk: 'Opportunity Desk',
};

const sourceLabel = (id: string) => SOURCE_LABELS[id] || id;

function Card({ item }: { item: Item }) {
  const today = new Date().toISOString().slice(0, 10);
  const closed = !!item.deadline && item.deadline < today;
  const stamp = item.deadline
    ? closed
      ? `${tr('Closed')} ${dfmt(item.deadline, { day: 'numeric', month: 'short' })}`
      : `${tr('Closes')} ${dfmt(item.deadline, { day: 'numeric', month: 'short' })}`
    : item.postedAt
      ? timeAgo(item.postedAt)
      : null;

  const body = (
    <>
      <div className="opp-top">
        <span className="opp-source">{sourceLabel(item.source)}</span>
        {stamp && <span className={`opp-stamp ${closed ? 'closed' : ''}`}>{stamp}</span>}
      </div>
      <h2 className="opp-title">{item.title}</h2>
      <p className="opp-meta">{[item.org, item.location].filter(Boolean).join(' · ')}</p>
      {item.summary && <p className="opp-summary">{item.summary}</p>}
      <div className="opp-foot">
        {item.level && <span className="opp-chip">{item.level}</span>}
        {item.remote && <span className="opp-chip">Remote</span>}
        <span className="opp-go">
          {item.external ? tr('Apply') : tr('Open posting')} <Icon name="arrowRight" size={12} />
        </span>
      </div>
    </>
  );

  return item.external ? (
    <a className="opp-card" href={item.href} target="_blank" rel="noreferrer">
      {body}
    </a>
  ) : (
    <Link className="opp-card" to={item.href}>
      {body}
    </Link>
  );
}

export default function Opportunities() {
  const [kind, setKind] = useState<Kind>('internship');
  const [q, setQ] = useState('');
  const debounced = useDebounced(q, 260);
  const [res, setRes] = useState<Res | null>(null);
  const [busy, setBusy] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    setBusy(true);
    setFailed(false);
    api<Res>(`/api/opportunities?kind=${kind}&q=${encodeURIComponent(debounced)}&limit=60`)
      .then((data) => {
        if (live) setRes(data);
      })
      .catch(() => {
        if (live) setFailed(true);
      })
      .finally(() => {
        if (live) setBusy(false);
      });
    return () => {
      live = false;
    };
  }, [kind, debounced]);

  const counts = res?.counts;
  const total = counts ? counts.internship + counts.training + counts.volunteer + counts.scholarship : 0;
  const active = TABS.find((t) => t.kind === kind) || TABS[0];
  const items = res?.items || [];

  return (
    <div className="content opps-page">
      <header className="opps-hero">
        <div>
          <p className="opps-kicker">{tr('Opportunities')} · {tr('four registers')}</p>
          <h1 className="opps-title">{tr('Not only')}<br /><em>{tr('a job.')}</em></h1>
          <p className="opps-deck">
            {tr('The index already carries the work. This desk carries the rest: a first internship, a funded degree, a trainee seat, a cause that pays in something other than money.')}
          </p>
        </div>
        <div className="opps-hero-figure">
          <span className="opps-hero-num">{counts ? nfmt(total) : '…'}</span>
          <span className="opps-hero-label">{tr('open across the four registers')}</span>
        </div>
      </header>

      <div className="opps-tabs" role="tablist" aria-label={tr('Opportunity registers')}>
        {TABS.map((tab) => (
          <button
            key={tab.kind}
            type="button"
            role="tab"
            aria-selected={kind === tab.kind}
            className={`opps-tab ${kind === tab.kind ? 'active' : ''}`}
            onClick={() => setKind(tab.kind)}
          >
            <span className="opps-tab-label">{tr(tab.label)}</span>
            <span className="opps-tab-count">{counts ? nfmt(counts[tab.kind]) : '…'}</span>
          </button>
        ))}
      </div>

      <div className="opps-toolbar">
        <p className="opps-note">{tr(active.note)}</p>
        <label className="opps-search">
          <Icon name="search" size={14} />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={tr('Search this register')}
            aria-label={tr('Search this register')}
          />
        </label>
      </div>

      {failed ? (
        <Empty icon="alert" title={tr('This register did not answer')} body={tr('The server is up but the query failed. Reload the page; the posting feed is untouched.')} />
      ) : !res && busy ? (
        <div className="opps-grid" aria-hidden="true">
          {[0, 1, 2, 3].map((i) => <div key={i} className="opp-card opp-skeleton" />)}
        </div>
      ) : items.length === 0 ? (
        <Empty
          icon={kind === 'scholarship' ? 'sparkles' : 'search'}
          title={tr('Nothing in this drawer yet')}
          body={q ? tr('No entry matches “{q}”. Clear the search or try a wider word.', { q }) : tr('The next sweep will fill it. Scholarships refresh twice a day; postings every six hours.')}
        />
      ) : (
        <>
          <div className={`opps-grid ${busy ? 'is-busy' : ''}`} aria-busy={busy}>
            {items.map((item) => <Card key={item.id} item={item} />)}
          </div>
          <p className="opps-total">
            {nfmt(res?.total || items.length)} {tr('in this register')}
          </p>
        </>
      )}
    </div>
  );
}
