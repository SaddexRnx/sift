/**
 * The likes page: what the deck kept, newest first.
 *
 * The card is stored whole when it is swiped, so the drawer opens instantly and
 * survives the index being rebuilt. The live posting is still asked about,
 * quietly, one at a time: a liked posting that has closed since is worth knowing
 * about before the reader writes to the company.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, api, timeAgo } from '../api.ts';
import { count, countryName, dfmt, nfmt, tr } from '../i18n.ts';
import { cleanLocation, Icon } from '../ui.tsx';
import PublicFooter from '../components/PublicFooter.tsx';
import PublicHeader from '../components/PublicHeader.tsx';
import {
  EMPTY_DECK,
  facetsOf,
  loadDeck,
  recordSwipe,
  saveDeck,
  type Card,
  type DeckState,
} from '../core/taste.ts';

/** How many postings to ask about when the page opens. Enough for a screen
 * and a scroll; the rest are checked as the reader scrolls to them. */
const REFRESH_ALL = 120;

function sourceLabel(source: string) {
  return String(source || '').replace(/[_-]+/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

/** "85k–120k EUR", or nothing. A salary below a thousand is scraped noise. */
function pay(min?: number | null, max?: number | null, currency?: string | null): string | null {
  const lo = Number(min) > 999 ? Number(min) : 0;
  const hi = Number(max) > 999 ? Number(max) : 0;
  if (!lo && !hi) return null;
  const f = (n: number) => nfmt(Math.round(n / 1000));
  const unit = String(currency || '').trim();
  const body = lo && hi && lo !== hi ? `${f(lo)}–${f(hi)}` : `${f(lo || hi)}`;
  return `${body}${unit ? `k ${unit}` : 'k'}`;
}

type Seen = Record<string, 'open' | 'gone'>;

export default function PublicLikes({ lang, onLang }: { lang: string; onLang: (lang: string) => void }) {
  const [state, setState] = useState<DeckState>(() => loadDeck());
  const [seen, setSeen] = useState<Seen>({});
  const [checking, setChecking] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [filter, setFilter] = useState<'all' | 'open'>('all');
  const started = useRef(false);

  useEffect(() => { saveDeck(state); }, [state]);

  useEffect(() => {
    if (!confirmClear) return;
    const timer = setTimeout(() => setConfirmClear(false), 6000);
    return () => clearTimeout(timer);
  }, [confirmClear]);

  const ids = state.saved;
  const cards = useMemo(
    () => ids.slice().reverse().map((id) => state.savedCards[String(id)]).filter(Boolean) as Card[],
    [ids, state.savedCards]
  );

  // Ask the index about each kept posting, one at a time, newest first. The
  // drawer never waits on this: a card is drawn from its own copy immediately.
  useEffect(() => {
    if (started.current || !cards.length) return;
    started.current = true;
    const targets = cards.slice(0, REFRESH_ALL);
    let stop = false;
    const run = async () => {
      setChecking(true);
      for (let i = 0; i < targets.length; i += 4) {
        if (stop) break;
        const batch = targets.slice(i, i + 4);
        const answers = await Promise.all(
          batch.map(async (card) => {
            try {
              const res = await api<{ job: Card }>(`/api/public/jobs/${card.id}`);
              return { id: card.id, job: res.job };
            } catch (e: any) {
              // A 404 means the index dropped it; any other failure is not a verdict.
              return { id: card.id, job: null, gone: e instanceof ApiError && e.status === 404 };
            }
          })
        );
        if (stop) break;
        setSeen((current) => {
          const next = { ...current };
          for (const answer of answers) next[String(answer.id)] = answer.job ? 'open' : (answer as any).gone ? 'gone' : 'open';
          return next;
        });
        setState((current) => {
          let changed = false;
          const savedCards = { ...current.savedCards };
          for (const answer of answers) {
            if (!answer.job) continue;
            const before = savedCards[String(answer.id)];
            if (!before) continue;
            // Keep what made the reader keep this card; refresh what the board owns.
            savedCards[String(answer.id)] = {
              ...before,
              title: answer.job.title,
              company: answer.job.company,
              location: answer.job.location,
              country: answer.job.country,
              remote: answer.job.remote,
              seniority: answer.job.seniority,
              salary_min: answer.job.salary_min,
              salary_max: answer.job.salary_max,
              currency: answer.job.currency,
              posted_at: answer.job.posted_at,
            };
            changed = true;
          }
          return changed ? { ...current, savedCards } : current;
        });
      }
      if (!stop) setChecking(false);
    };
    run();
    return () => { stop = true; };
    // One pass per visit, over the cards present when the page opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const drop = (card: Card) => {
    setState((current) => recordSwipe(current, card, 'passed'));
  };

  const forget = () => {
    setState({ ...EMPTY_DECK });
    setSeen({});
    setConfirmClear(false);
  };

  const gone = cards.filter((card) => seen[String(card.id)] === 'gone').length;
  const shown = filter === 'open' ? cards.filter((card) => seen[String(card.id)] !== 'gone') : cards;

  return (
    <div className='landing public-page likes-page'>
      <a className='skip-link' href='#main'>{tr('Skip to content')}</a>
      <PublicHeader lang={lang} onLang={onLang} current='likes' />
      <main className='pub-main' id='main' tabIndex={-1}>
        <header className='likes-head'>
          <div>
            <p className='pub-kicker'><span className='pub-kicker-rule' aria-hidden='true' />{tr('Your drawer')}</p>
            <h1>{tr('The ones you')}<br /><em>{tr('kept.')}</em></h1>
            <p className='likes-deck'>
              {ids.length
                ? count(ids.length, 'One posting kept on this device. Newest first.', '{n} postings kept on this device. Newest first.')
                : tr('Nothing kept yet. The deck deals a posting at a time; a card kept to the right lands here.')}
            </p>
          </div>
          <div className='likes-tools'>
            <Link className='land-btn land-btn-primary' to='/swipe'><Icon name='layers' size={14} />{tr('Back to the deck')}</Link>
            {ids.length > 0 && (
              <button
                type='button'
                className={`land-btn land-btn-quiet ${confirmClear ? 'is-danger' : ''}`}
                onClick={() => (confirmClear ? forget() : setConfirmClear(true))}
              >
                <Icon name='trash' size={14} />
                {confirmClear ? tr('Really forget them all?') : tr('Forget them all')}
              </button>
            )}
          </div>
        </header>

        {ids.length > 0 && (
          <div className='likes-bar'>
            <div className='likes-filter' role='group' aria-label={tr('Show')}>
              <button type='button' className={filter === 'all' ? 'is-on' : ''} aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>
                {tr('All')}<em>{nfmt(ids.length)}</em>
              </button>
              <button type='button' className={filter === 'open' ? 'is-on' : ''} aria-pressed={filter === 'open'} onClick={() => setFilter('open')}>
                {tr('Still open')}<em>{nfmt(ids.length - gone)}</em>
              </button>
            </div>
            <p className='likes-note'>
              <Icon name='shield' size={13} />
              {tr('Kept in this browser, never on the server. Clear site data and they are gone.')}
              {checking && <span className='likes-checking'>· {tr('Checking the index…')}</span>}
            </p>
          </div>
        )}

        {!ids.length ? (
          <section className='likes-empty'>
            <p className='pub-kicker'>{tr('The drawer is empty')}</p>
            <h2>{tr('A kept posting is a maybe, not a yes.')}</h2>
            <p>{tr('Keep what looks worth a second read; the deck learns the shape of it and deals more like it.')}</p>
            <Link className='land-btn land-btn-primary' to='/swipe'>{tr('Open the deck')}<Icon name='arrowRight' size={15} /></Link>
          </section>
        ) : !shown.length ? (
          <p className='pub-results-foot'>{tr('Every kept posting has closed. Switch back to All to see them.')}</p>
        ) : (
          <div className='likes-grid'>
            {shown.map((card) => {
              const isGone = seen[String(card.id)] === 'gone';
              const place = cleanLocation(card.location, card.country) || (card.country ? countryName(card.country) : '');
              const moneyText = pay(card.salary_min, card.salary_max, card.currency);
              const why = facetsOf(card).filter((facet) => facet.key.startsWith('word:')).slice(0, 2);
              const keptAt = state.savedAt[String(card.id)];
              const score = Number(card.score);
              return (
                <article key={card.id} className={`like-card ${isGone ? 'is-gone' : ''}`}>
                  <div className='like-top'>
                    <span className='like-company'><Icon name='building' size={13} />{card.company}</span>
                    {Number.isFinite(score) && <span className='like-score' title={tr('Fit score {n} out of 100', { n: Math.round(score) })}>{Math.round(score)}</span>}
                  </div>
                  <h2><Link to={`/jobs/${card.id}`}>{card.title}</Link></h2>
                  <ul className='like-facts'>
                    {place && <li><Icon name='pin' size={13} /><span>{place}</span></li>}
                    {moneyText && <li><Icon name='wallet' size={13} /><span>{moneyText}</span></li>}
                    <li><Icon name='clock' size={13} /><span>{timeAgo(card.posted_at || card.first_seen_at)}</span></li>
                  </ul>
                  {why.length > 0 && (
                    <div className='like-words'>{why.map((facet) => <span key={facet.key}>{facet.label}</span>)}</div>
                  )}
                  <footer className='like-foot'>
                    <span className={`like-status ${isGone ? 'is-gone' : ''}`} title={isGone ? tr('It may be filled, withdrawn, or the board stopped publishing it.') : undefined}>
                      {isGone
                        ? <><Icon name='alert' size={12} />{tr('No longer in the index')}</>
                        : keptAt ? tr('Kept {when},', { when: dfmt(keptAt, { day: 'numeric', month: 'short' }) }) : tr('Kept')}
                    </span>
                    {card.source && <span className='like-source'>{sourceLabel(card.source)}</span>}
                    <button type='button' className='iconbtn' onClick={() => drop(card)} title={tr('Remove from likes')} aria-label={tr('Remove {title} from your likes', { title: card.title })}>
                      <Icon name='x' size={13} />
                    </button>
                  </footer>
                </article>
              );
            })}
          </div>
        )}

        <p className='pub-results-foot'>{tr('A posting here is a bookmark, not an application. Open it, then apply on the board that published it.')}</p>
        <p className='pub-results-foot'>
          {tr('Kept')}{' '}{nfmt(state.saved.length)} · {tr('Passed')} {nfmt(state.passedCount)} · {tr('swipes on this device')} {nfmt(state.keptCount + state.passedCount)}
          {gone > 0 && <> · {count(gone, 'one closed', '{n} closed')}</>}
        </p>
      </main>
      <PublicFooter />
    </div>
  );
}
