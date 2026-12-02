import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { timeAgo, useApi, useDebounced } from '../api.ts';
import { count, nfmt, tr } from '../i18n.ts';
import { cleanLocation, Icon } from '../ui.tsx';
import PublicFooter from '../components/PublicFooter.tsx';
import PublicHeader from '../components/PublicHeader.tsx';

type Kind = 'internship' | 'training' | 'volunteer';
const KINDS: Kind[] = ['internship', 'training', 'volunteer'];
const KIND_LABEL: Record<Kind, string> = { internship: 'Internships', training: 'Training', volunteer: 'Volunteering' };
const INTRO: Record<Kind, string> = {
  internship: 'Summer, year-round and off-cycle. A first seat, read the same way as any other posting.',
  training: 'Trainee, apprentice, working-student and graduate-programme seats already in the index.',
  volunteer: 'Roles that pay in something other than money. Kept out of the salary sort on purpose.',
};

type Opening = {
  id: number;
  title: string;
  company: string;
  location: string | null;
  country: string | null;
  remote: number;
  currency: string | null;
  posted_at: string | null;
  first_seen_at: string;
  source: string;
};

type Response = {
  kind: Kind;
  total: number;
  counts: Record<Kind, number>;
  items: Opening[];
  hasMore: boolean;
  generatedAt: string;
};

function sourceLabel(source: string) {
  return source.replace(/[_-]+/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function Row({ item }: { item: Opening }) {
  const place = cleanLocation(item.location, item.country) || tr('Location not given');
  return (
    <Link className='pub-role' to={'/jobs/' + item.id}>
      <div className='pub-role-main'>
        <div className='pub-role-top'>
          <span className='pub-role-company'>{item.company}</span>
          <span className='pub-role-dot' aria-hidden='true'>·</span>
          <span>{sourceLabel(item.source)}</span>
        </div>
        <h2>{item.title}</h2>
        <div className='pub-role-tags'>
          <span className='pub-tag pub-tag-place'><Icon name='pin' size={13} />{place}</span>
          <span className='pub-tag'>{item.remote ? tr('Remote') : tr('On-site')}</span>
        </div>
      </div>
      <div className='pub-role-side'>
        <time dateTime={item.posted_at || item.first_seen_at}>{timeAgo(item.posted_at || item.first_seen_at)}</time>
        <span className='pub-role-arrow' aria-hidden='true'><Icon name='arrow-right' size={17} /></span>
      </div>
    </Link>
  );
}

export default function PublicOpportunities({ lang, onLang }: { lang: string; onLang: (lang: string) => void }) {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const raw = params.get('kind') || 'internship';
  const kind: Kind = (KINDS as string[]).includes(raw) ? (raw as Kind) : 'internship';
  const q = params.get('q') || '';
  const [draft, setDraft] = useState(q);
  useEffect(() => setDraft(q), [q]);
  const debounced = useDebounced(draft, 320);

  useEffect(() => {
    if (debounced === q) return;
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      if (debounced.trim()) next.set('q', debounced.trim());
      else next.delete('q');
      return next;
    }, { replace: true });
  }, [debounced, q, setParams]);

  const path = useMemo(() => {
    const next = new URLSearchParams({ kind, limit: '12' });
    if (q) next.set('q', q);
    return '/api/public/openings?' + next.toString();
  }, [kind, q]);
  const result = useApi<Response>(path);
  const counts = result.data?.counts;
  const total = result.data?.total ?? 0;
  const items = result.data?.items ?? [];

  const pick = (next: Kind) => {
    setParams((previous) => {
      const copy = new URLSearchParams(previous);
      if (next === 'internship') copy.delete('kind');
      else copy.set('kind', next);
      return copy;
    });
  };

  return (
    <div className='landing public-page'>
      <a className='skip-link' href='#main'>{tr('Skip to content')}</a>
      <PublicHeader lang={lang} onLang={onLang} current='openings' />
      <main className='pub-main' id='main' tabIndex={-1}>
      <section className='pub-masthead'>
        <div className='pub-masthead-copy'>
          <p className='pub-kicker'><span className='pub-kicker-rule' aria-hidden='true' />{tr('The public opening desk')}</p>
          <h1>{tr('Not only')}<br /><em>{tr('a job.')}</em></h1>
          <p className='pub-deck'>{tr('Internships, trainee seats and volunteering read without an account, a CV, or a terminal. Every role opens the same record as the rest of the index and links back to the board that published it.')}</p>
          <div className='pub-actions'>
            <a className='land-btn land-btn-primary' href='#results'>{tr('See the openings')}<Icon name='arrow-right' size={15} /></a>
            <button type='button' className='land-btn land-btn-quiet' onClick={() => navigate('/jobs')}>{tr('Read open roles')}<Icon name='arrow-right' size={15} /></button>
          </div>
        </div>
        <aside className='pub-masthead-note'>
          <p className='pub-quote-mark' aria-hidden='true'>“</p>
          <p className='pub-quote'>{tr('Three registers, one desk.')}</p>
          <p className='pub-quote-note'>{tr('Internships, training and volunteering are ordinary postings: same record, same source, same detail page. Scholarships stay in the signed-in desk.')}</p>
          <dl className='pub-masthead-facts'>
            <div><dt>{tr('Openings')}</dt><dd>{counts ? nfmt(counts.internship + counts.training + counts.volunteer) : '…'}</dd></div>
            <div><dt>{tr('Registers')}</dt><dd>3</dd></div>
            <div><dt>{tr('Updated')}</dt><dd>{result.data ? timeAgo(result.data.generatedAt) : '…'}</dd></div>
          </dl>
        </aside>
      </section>

      <section className='pub-results' id='results' aria-busy={result.loading && !!result.data}>
        <div className='pub-results-head'>
          <div>
            <p className='pub-kicker'>{tr('The registers')}</p>
            <h2 aria-live='polite'>{result.data ? count(total, '{n} opening', '{n} openings') : tr('Openings')}</h2>
            <p className='pub-results-meta'>{tr(INTRO[kind])}</p>
          </div>
        </div>

        <div className='pub-choice-grid opps-pub-tabs' role='tablist' aria-label={tr('Registers')}>
          {KINDS.map((item) => (
            <button
              key={item}
              type='button'
              role='tab'
              aria-selected={kind === item}
              className={kind === item ? 'is-on' : ''}
              onClick={() => pick(item)}
            >
              {tr(KIND_LABEL[item])}
              <em>{counts ? nfmt(counts[item]) : '…'}</em>
            </button>
          ))}
        </div>

        <label className='pub-search'>
          <Icon name='search' size={15} />
          <input
            type='search'
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder={tr('Search this register')}
            aria-label={tr('Search this register')}
          />
        </label>

        {result.error ? (
          <p className='pub-results-foot'>{tr('This register did not answer. Reload the page; the posting feed is untouched.')}</p>
        ) : !result.data ? (
          <div className='pub-skeleton' aria-hidden='true'>
            {[0, 1, 2, 3].map((i) => (<div key={i} className='pub-skeleton-row'><span /><span /><span /></div>))}
          </div>
        ) : items.length === 0 ? (
          <p className='pub-results-foot'>{q ? tr('No entry matches “{q}”. Clear the search or try a wider word.', { q }) : tr('The next sweep will fill this register.')}</p>
        ) : (
          <div className='pub-role-list'>
            {items.map((item) => <Row key={item.id} item={item} />)}
          </div>
        )}

        <p className='pub-results-foot'>
          {tr('No account. No CV. No install. Every opening links back to the board that published it.')}
        </p>
      </section>
      </main>
      <PublicFooter />
    </div>
  );
}