/**
 * The deck: one posting at a time, keep it or pass it.
 *
 * A job posting is not a person, so the deck reads like a trading card more
 * than a dating profile: the facts that make a reader decide go on the face
 * (score, country, pay, level, how old it is, the opening line), and the
 * reader's own swipes reorder what comes next. Everything learned stays in this
 * browser. Nothing is sent, and nothing is asked for an account.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useApiPaged } from '../api.ts';
import { countryName, nfmt, tr } from '../i18n.ts';
import { cleanLocation, Icon } from '../ui.tsx';
import PublicFooter from '../components/PublicFooter.tsx';
import PublicHeader from '../components/PublicHeader.tsx';
import {
  EMPTY_DECK,
  affinity,
  deal,
  facetsOf,
  learned,
  loadDeck,
  reasons,
  recordSwipe,
  saveDeck,
  unlearn,
  undo,
  type Card,
  type DeckState,
  type Swipe,
} from '../core/taste.ts';
import {
  type Filters,
  NO_FILTERS,
  activeCount,
  applyFilters,
  countriesIn,
  levelOf,
  loadFilters,
  FRESH_DAYS,
  matches,
  saveFilters,
} from '../core/deckFilters.ts';

type Deck = { cards: Card[]; total: number; open: number; generatedAt: string };

/** A page of cards per deal; the client deals a few at a time from each page. */
const PAGE = 60;
const EMPTY_TITLE: Record<Filters['fresh'], string> = {
  day: 'Nothing new in 24 hours for these filters.',
  '3days': 'Nothing new in 3 days for these filters.',
  week: 'Nothing new in 7 days for these filters.',
};
const HAND = 6;
const MAX_LEARNED = 7;

function sourceLabel(source: string) {
  return String(source || '').replace(/[_-]+/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

/** Pay as a reader reads it: "85k–120k EUR". Whole thousands, no imaginary precision. */
function pay(min?: number | null, max?: number | null, currency?: string | null): string | null {
  const lo = Number(min) > 999 ? Number(min) : 0;
  const hi = Number(max) > 999 ? Number(max) : 0;
  if (!lo && !hi) return null;
  const f = (n: number) => nfmt(Math.round(n / 1000));
  const unit = String(currency || '').trim();
  const body = lo && hi && lo !== hi ? `${f(lo)}–${f(hi)}` : `${f(lo || hi)}`;
  return `${body}${unit ? `k ${unit}` : 'k'}`;
}

/** The first real sentence of the posting, stripped of board boilerplate. */
function openingLine(gist: string, title: string, company: string): string {
  const noise = new Set(
    [title, company, 'Apply now', 'apply now', 'Job description', 'About us', 'About the role', 'Who we are',
      'Ready to apply', 'Requirements', 'What you will do', 'Responsibilities', 'We are looking for']
  );
  const text = String(gist || '')
    .replace(/<<[^>]*>>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const sentences = text.split(/(?<=[.!?])\s+/);
  for (const sentence of sentences) {
    const clean = sentence.trim();
    if (clean.length < 40) continue;
    if (noise.has(clean.replace(/[.:]$/, ''))) continue;
    return clean.length > 230 ? `${clean.slice(0, 227).trimEnd()}…` : clean;
  }
  return text.length > 230 ? `${text.slice(0, 227).trimEnd()}…` : text;
}

function levelName(value?: string | null) {
  const level = String(value || '').toLowerCase();
  if (!level) return '';
  return tr(level.charAt(0).toUpperCase() + level.slice(1));
}

function ageDays(card: Card): number {
  const iso = card.posted_at || card.first_seen_at;
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(t) ? -1 : Math.floor((Date.now() - t) / 864e5);
}

// ── The card ────────────────────────────────────────────────────────────────

function StackCard({
  card,
  state,
  onOpen,
}: {
  card: Card;
  state: DeckState;
  onOpen: () => void;
}) {
  const place = cleanLocation(card.location, card.country) || (card.country ? countryName(card.country) : '');
  const money = pay(card.salary_min, card.salary_max, card.currency);
  const level = levelName(card.seniority);
  const days = ageDays(card);
  const fit = affinity(state, card);
  const why = reasons(state, card, state.keptCount + state.passedCount, 3);
  const score = Number(card.score);
  const hasScore = Number.isFinite(score);
  const weight = Number(card.weight);
  const total = Number(card.weight_total);
  const line = openingLine(String((card as any).gist || ''), card.title, card.company);
  const facets = facetsOf(card).filter((facet) => facet.key.startsWith('word:')).slice(0, 3);

  return (
    <article className='deck-card-face'>
      <span className='deck-watermark' aria-hidden='true'>{(card.company || '?').trim().charAt(0).toUpperCase()}</span>
      <header className='deck-card-top'>
        <span className='deck-kicker'>{tr('The posting')}</span>
        {fit !== 0 && (
          <span className={`deck-fit ${fit > 0 ? 'is-like' : 'is-pass'}`} title={tr('How much this posting agrees with what you have kept')}>
            <Icon name={fit > 0 ? 'check' : 'x'} size={12} />
            {fit > 0 ? tr('{n}% your kind', { n: Math.abs(fit) }) : tr('{n}% unlike what you keep', { n: Math.abs(fit) })}
          </span>
        )}
      </header>

      <div className='deck-card-head'>
        {hasScore ? (
          <div className='deck-score' title={tr('Fit score {n} out of 100', { n: Math.round(score) })}>
            <span className='deck-score-num'>{Math.round(score)}</span>
            <span className='deck-score-cap'>{total > 0 && weight >= 0 ? tr('dev match') : tr('score')}</span>
          </div>
        ) : (
          <div className='deck-score is-empty' title={tr('Not scored')}><span className='deck-score-num'>–</span><span className='deck-score-cap'>{tr('no score')}</span></div>
        )}
        <div className='deck-card-title'>
          <p className='deck-company'>
            <Icon name='building' size={13} />
            <span>{card.company}</span>
            {card.source && <><span className='deck-dot'>·</span><span className='deck-source'>{sourceLabel(card.source)}</span></>}
          </p>
          <h3>{card.title}</h3>
        </div>
      </div>

      <ul className='deck-facts'>
        <li><Icon name={card.remote ? 'globe' : 'building'} size={14} /><span>{card.remote ? tr('Remote') : tr('On-site')}</span></li>
        <li><Icon name='clock' size={14} /><span>{days < 0 ? tr('undated') : days <= 0 ? tr('today') : tr('{n} days ago', { n: nfmt(days) })}</span></li>
        {facets.map((facet) => (
          <li key={facet.key} className='deck-fact-word'><span>{facet.label}</span></li>
        ))}
      </ul>

      {line && <p className='deck-gist'>{line}</p>}

      <dl className='deck-sheet'>
        <div><dt>{tr('Where')}</dt><dd>{place || countryName(card.country || '') || <span className='deck-unstated'>{tr('not stated')}</span>}</dd></div>
        <div><dt>{tr('Level')}</dt><dd>{level || <span className='deck-unstated'>{tr('not stated')}</span>}</dd></div>
        <div><dt>{tr('Pay')}</dt><dd>{money || <span className='deck-unstated'>{tr('not stated')}</span>}</dd></div>
        <div><dt>{tr('Listed by')}</dt><dd>{sourceLabel(card.source) || <span className='deck-unstated'>{tr('unknown')}</span>}</dd></div>
      </dl>

      <footer className='deck-card-foot'>
        {why.length ? (
          <div className='deck-why'>
            {why.map((reason) => (
              <span key={reason.key} className={`deck-chip ${reason.value > 0 ? 'is-like' : 'is-pass'}`} title={tr('{kept} kept, {passed} passed', { kept: reason.kept, passed: reason.passed })}>
                <Icon name={reason.value > 0 ? 'arrowUp' : 'arrowDown'} size={11} />
                {reason.label}
              </span>
            ))}
          </div>
        ) : (
          <span className='deck-why-hint'>{tr('Swipe a few and this card starts explaining itself.')}</span>
        )}
        <button type='button' className='deck-open' onClick={onOpen} title={tr('Open the posting')}>
          {tr('Read it')}<Icon name='arrowRight' size={13} />
        </button>
      </footer>
    </article>
  );
}

// ── The page ────────────────────────────────────────────────────────────────

export default function PublicDeck({ lang, onLang }: { lang: string; onLang: (lang: string) => void }) {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [state, setState] = useState<DeckState>(() => loadDeck());
  // The deck arrives in pages of PAGE cards. Swiping through one page is what
  // asks for the next, so the deck is never limited to what arrived first: it
  // keeps dealing, and every new page is drawn fresh from the server.
  const [page, setPage] = useState(0);
  const [filters, setFilters] = useState<Filters>(() => loadFilters());
  useEffect(() => { saveFilters(filters); }, [filters]);
  const days = FRESH_DAYS[filters.fresh];
  const result = useApiPaged<Deck>((n) => `/api/public/deck?limit=${PAGE}&page=${n}&days=${days}`, page);
  const allCards = useMemo(() => result.data?.cards ?? [], [result.data]);
  // One page in hand plus the next one already on its way: a swipe never waits.
  useEffect(() => { if (result.data) result.prefetch(page + 1); }, [result, page]);
  // Country and level are filtered here, in the visitor's own browser: the
  // server never learns which country they asked for.
  const cards = useMemo(() => applyFilters(allCards, filters), [allCards, filters]);
  const places = useMemo(() => countriesIn(allCards), [allCards]);

  const [hand, setHand] = useState<Card[]>([]);
  const [dragging, setDragging] = useState<{ dx: number; dy: number } | null>(null);
  const [flung, setFlung] = useState<{ card: Card; verdict: Swipe } | null>(null);
  const [toast, setToast] = useState<{ text: string; undo?: boolean } | null>(null);
  const [tasteOpen, setTasteOpen] = useState(false);
  // Only say the deck is empty when this page really came back empty.
  const [asked, setAsked] = useState(false);
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => { document.documentElement.classList.add('deck-open'); return () => document.documentElement.classList.remove('deck-open'); }, []);
  useEffect(() => { saveDeck(state); }, [state]);

  // A hand is dealt from the deal it has. Changing a filter throws the hand
  // away rather than leaving cards the visitor just excluded on top.
  const filterKey = `${filters.where}|${filters.level}|${filters.fresh}`;
  const lastFilter = useRef(filterKey);
  useEffect(() => {
    if (!cards.length) {
      // Nothing fits the new choice: the old cards must not stay on top.
      if (lastFilter.current !== filterKey) {
        lastFilter.current = filterKey;
        setHand([]);
      }
      return;
    }
    setHand((current) => {
      if (lastFilter.current !== filterKey) {
        lastFilter.current = filterKey;
        return deal(cards, state, state.swipes, HAND);
      }
      if (current.some((card) => !state.swipes[card.id] && matches(card, filters))) return current;
      return deal(cards, state, state.swipes, HAND);
    });
  }, [cards, state, filterKey, filters]);

  const speak = useCallback((text: string, withUndo = false) => {
    setToast({ text, undo: withUndo });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 5200);
  }, []);

  const swipe = useCallback((card: Card, verdict: Swipe) => {
    if (settle.current) return;
    setFlung({ card, verdict });
    setDragging(null);
    settle.current = setTimeout(() => {
      settle.current = null;
      setState((current) => recordSwipe(current, card, verdict));
      setHand((current) => current.filter((item) => item.id !== card.id));
      setFlung(null);
      speak(
        verdict === 'kept' ? tr('Kept. It is on your likes page.') : tr('Passed. Less like this next deal.'),
        true
      );
    }, 240);
  }, [speak]);

  const takeBack = useCallback(() => {
    setState((current) => {
      const back = undo(current);
      if (!back.cardId) return current;
      const card = allCards.find((item) => item.id === back.cardId);
      // Put the card back on top, so undo visibly returns the hand to where it was.
      if (card) setHand((hand) => (hand.some((item) => item.id === card.id) ? hand : [card, ...hand]));
      speak(back.verdict === 'kept' ? tr('That keep is undone.') : tr('That pass is undone.'));
      return back.state;
    });
  }, [allCards, speak]);

  // A new page of cards asks for a new hand even while old ones are waiting.
  const nextHand = useCallback(() => {
    setHand([]);
    setPage((n) => n + 1);
    setAsked(true);
  }, []);

  // Deals fetched in a row that had nothing left to show. A narrow window can be
  // swiped dry, and asking for the next page would then never stop.
  const dry = useRef(0);
  useEffect(() => { if (hand.length) dry.current = 0; }, [hand.length]);

  // One page is a week's worth of swiping, but not an afternoon's: when the
  // cards in hand run low, reach for the next page without being asked, and
  // when this page is spent, deal from the next one.
  useEffect(() => {
    if (!result.data) return;
    const unswiped = allCards.filter((card) => !state.swipes[card.id]).length;
    if (unswiped > 15) return;
    result.prefetch(page + 1);
    if (unswiped === 0 && allCards.length && !hand.length && !result.loading && dry.current < 3) {
      dry.current += 1;
      setPage((n) => n + 1);
    }
  }, [allCards, hand.length, state.swipes, page, result]);

  // Coming back from a posting lands on the next card, not the one just read.
  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    if (!query.has('card')) return;
    query.delete('card');
    const next = new URLSearchParams(query);
    setParams(next, { replace: true });
    // Only on arrival: the marker is gone afterwards.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Nothing in this deal fits what was asked, as opposed to all of it swiped.
  const nothing = !!result.data && !cards.length;
  // A later page can arrive empty or still loading; the count from any page will do.
  const totalIndex = result.data?.total ?? 0;
  const top = hand[0];
  const below = hand.slice(1, 3);
  const done = state.keptCount + state.passedCount;
  const currentId = Number(params.get('card'));
  const viewing = currentId ? allCards.find((card) => card.id === currentId) : null;
  const open = useCallback((card: Card) => {
    const next = new URLSearchParams(params);
    next.set('card', String(card.id));
    setParams(next);
    navigate(`/jobs/${card.id}`);
  }, [navigate, params, setParams]);

  // Keyboard: the whole deck is reachable without a pointer.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const tag = (event.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const key = event.key.toLowerCase();
      if ((key === 'arrowright' || key === 'd') && top) { event.preventDefault(); swipe(top, 'kept'); }
      else if ((key === 'arrowleft' || key === 'a') && top) { event.preventDefault(); swipe(top, 'passed'); }
      else if (key === 'z' || key === 'backspace') { event.preventDefault(); takeBack(); }
      else if ((key === 'enter' || key === 'arrowup') && top) { event.preventDefault(); open(top); }
      else if (key === 'escape') setTasteOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [top, swipe, takeBack, open]);

  // Drag: a card follows the pointer, leans, and commits past the threshold.
  const drag = useRef<{ x0: number; y0: number; id: number } | null>(null);
  const onPointerDown = (event: React.PointerEvent) => {
    if (!top || flung) return;
    if ((event.target as HTMLElement).closest('button, a')) return;
    drag.current = { x0: event.clientX, y0: event.clientY, id: top.id };
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  };
  const onPointerMove = (event: React.PointerEvent) => {
    if (!drag.current) return;
    setDragging({ dx: event.clientX - drag.current.x0, dy: event.clientY - drag.current.y0 });
  };
  const onPointerUp = () => {
    if (!drag.current) return;
    const moved = dragging;
    drag.current = null;
    setDragging(null);
    if (!top || !moved) return;
    if (moved.dx > 110) swipe(top, 'kept');
    else if (moved.dx < -110) swipe(top, 'passed');
    else if (moved.dy < -120) open(top);
  };

  const dx = dragging?.dx ?? 0;
  const dy = dragging?.dy ?? 0;
  const flight = flung ? (flung.verdict === 'kept' ? 1 : -1) : 0;
  const lean = Math.max(-16, Math.min(16, (dx || flight * 420) / 22));
  const lift = flung ? -30 : dy * 0.18;
  const style = dragging || flung
    ? { transform: `translate(${flung ? flight * 620 : dx}px, ${lift}px) rotate(${lean}deg)`, transition: flung ? 'transform 240ms cubic-bezier(.2,.7,.2,1), opacity 240ms ease' : 'none', opacity: flung ? 0 : 1 }
    : undefined;
  const leaning = dx > 110 ? 'kept' : dx < -110 ? 'passed' : dy < -120 ? 'open' : null;

  const learnedRows = learned(state, MAX_LEARNED);

  return (
    <div className='landing public-page deck-page'>
      <a className='skip-link' href='#main'>{tr('Skip to content')}</a>
      <PublicHeader lang={lang} onLang={onLang} current='swipe' />
      <main className='pub-main deck-main' id='main' tabIndex={-1}>
        <header className='deck-head'>
          <div>
            <p className='pub-kicker'><span className='pub-kicker-rule' aria-hidden='true' />{tr('The deck')}</p>
            <h1>{tr('Keep the ones')}<br /><em>{tr('worth reading.')}</em></h1>
            <p className='deck-deck'>{tr('One posting at a time. Swipe right to keep it, left to pass, up to read it. What you keep teaches the next hand, and your likes stay on this device.')}</p>
          </div>
          <nav className='deck-tabs' aria-label={tr('Your deck')}>
            <button type='button' className='deck-tab is-on' aria-current='page'>
              {tr('Deck')}<em>{nfmt(done)}</em>
            </button>
            <button type='button' className='deck-tab' onClick={() => setTasteOpen(true)}>
              {tr('What it learned')}<em>{nfmt(learnedRows.length)}</em>
            </button>
            <Link className='deck-tab deck-tab-likes' to='/likes'>
              <Icon name='bookmark' size={13} />{tr('Likes')}<em>{nfmt(state.saved.length)}</em>
            </Link>
          </nav>
        </header>

        <DeckFilters
          filters={filters}
          onChange={(next) => {
            // Another age window is another deal, so it starts at the first page.
            if (next.fresh !== filters.fresh) setPage(0);
            setFilters(next);
          }}
          places={places}
          shown={cards.length}
          of={allCards.length}
          index={totalIndex}
        />

        <div className='deck-stage-wrap deck-stage-wrap-cards'>
          {/* The phone card covers the page, so the way back to Likes and to
              what the deck learned travels with it. */}
          <div className='deck-mobile-bar'>
            <Link className='deck-mobile-brand' to='/'>Sift</Link>
            <div className='deck-mobile-actions'>
              <button type='button' onClick={() => setTasteOpen(true)}>
                {tr('What it learned')}<em>{nfmt(learnedRows.length)}</em>
              </button>
              <Link to='/likes'>{tr('Likes')}<em>{nfmt(state.saved.length)}</em></Link>
            </div>
          </div>
          <div className='deck-stage' aria-live='polite'>
            {result.error && !cards.length ? (
              <div className='deck-empty'>
                <p className='pub-kicker'>{tr('The deck')}</p>
                <h2>{tr('The index did not answer.')}</h2>
                <p>{tr('Reload the page; the deck is a view of the index, and the index is untouched.')}</p>
                <button type='button' className='land-btn land-btn-primary' onClick={() => result.retry()}>{tr('Try again')}</button>
              </div>
            ) : !result.data ? (
              <div className='deck-skeleton' aria-hidden='true'><span /><span /><span /></div>
            ) : !top ? (
              <div className='deck-empty'>
                <Icon name='sparkles' size={26} />
                <h2>{viewing ? tr('That card has been swiped.') : nothing ? tr(EMPTY_TITLE[filters.fresh]) : done ? tr('That is every card in this hand.') : tr('The deck is empty for now.')}</h2>
                <p>{nothing ? tr('Widen the filters, or deal another hand.') : tr('New postings arrive with every sweep. Deal another hand, or read what you kept.')}</p>
                <div className='deck-empty-actions'>
                  {nothing && activeCount(filters) > 0 && (
                    <button type='button' className='land-btn land-btn-primary' onClick={() => { setPage(0); setFilters(NO_FILTERS); }}>{tr('Widen the filters')}</button>
                  )}
                  <button type='button' className='land-btn land-btn-primary' onClick={nextHand} disabled={result.loading}>{result.loading ? tr('Dealing…') : tr('Deal a new hand')}</button>
                  <Link className='land-btn land-btn-quiet' to='/likes'>{tr('Your likes')}</Link>
                </div>
              </div>
            ) : (
              <>
                {/* The cards behind are an edge, not content: a sliver of paper
                    with no text of its own, so nothing wide can hide in them. */}
                {below.slice().reverse().map((card, index) => (
                  <div key={card.id} className={`deck-under deck-under-${below.length - index}`} aria-hidden='true' />
                ))}
                <div
                  className={`deck-card ${dragging ? 'is-dragging' : ''} ${flung ? 'is-flung' : ''}`}
                  style={style}
                  onPointerDown={onPointerDown}
                  onPointerMove={onPointerMove}
                  onPointerUp={onPointerUp}
                  onPointerCancel={onPointerUp}
                >
                  <StackCard card={top} state={state} onOpen={() => open(top)} />
                  {leaning && (
                    <span className={`deck-stamp deck-stamp-${leaning}`} aria-hidden='true'>
                      {leaning === 'kept' ? tr('Keep') : leaning === 'passed' ? tr('Pass') : tr('Read')}
                    </span>
                  )}
                </div>
              </>
            )}
          </div>
        </div>

        <div className='deck-stage-wrap deck-stage-wrap-rail'>
          <aside className='deck-rail'>
            <div className='deck-learned'>
              <div className='deck-rail-head'>
                <span>{tr('What this deck has learned')}</span>
                {done > 0 && <em>{nfmt(done)}</em>}
              </div>
              {learnedRows.length ? (
                <ul className='deck-learned-list'>
                  {learnedRows.map((row) => (
                    <li key={row.key} className={row.value > 0 ? 'is-like' : row.value < 0 ? 'is-pass' : ''}>
                      <span className='deck-learned-name'>{row.label}</span>
                      <span className='deck-learned-count' title={tr('{kept} kept, {passed} passed', { kept: row.kept, passed: row.passed })}>
                        {row.kept > 0 && <b className='is-like'>+{row.kept}</b>}
                        {row.passed > 0 && <b className='is-pass'>−{row.passed}</b>}
                      </span>
                      <button type='button' className='deck-forget' onClick={() => setState((current) => unlearn(current, row.key))} title={tr('Forget this')} aria-label={tr('Forget {name}', { name: row.label })}>
                        <Icon name='x' size={11} />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className='deck-rail-empty'>{tr('Nothing yet. Every swipe is a vote for a country, a level, a pay band or a word in the title.')}</p>
              )}
            </div>
            <div className='deck-rail-figs'>
              <div><span>{tr('Kept')}</span><b>{nfmt(state.saved.length)}</b></div>
              <div><span>{tr('Passed')}</span><b>{nfmt(state.passedCount)}</b></div>
              <div><span>{tr('In the index')}</span><b>{result.data ? nfmt(result.data.total) : '…'}</b></div>
            </div>
            <p className='deck-privacy'><Icon name='shield' size={13} />{tr('Your swipes stay in this browser. No account, no address, nothing sent to the server but the request for more cards.')}</p>
          </aside>
        </div>

        <div className='deck-controls'>
          {/* On a phone the two verdicts are the thumb's; Read and Undo sit
              between them, smaller, where a thumb can still reach them. */}
          <button type='button' className='deck-btn deck-btn-pass' onClick={() => top && swipe(top, 'passed')} disabled={!top} title={tr('Pass (←)')} aria-label={tr('Pass')}>
            <Icon name='x' size={19} /><span>{tr('Pass')}</span>
          </button>
          <button type='button' className='deck-btn deck-btn-undo' onClick={takeBack} disabled={!done} title={tr('Undo (Z)')} aria-label={tr('Undo')}>
            <Icon name='refresh' size={16} /><span>{tr('Undo')}</span>
          </button>
          <button type='button' className='deck-btn deck-btn-read' onClick={() => top && open(top)} disabled={!top} title={tr('Read the posting (↑)')} aria-label={tr('Read')}>
            <Icon name='arrowUp' size={16} /><span>{tr('Read')}</span>
          </button>
          <button type='button' className='deck-btn deck-btn-keep' onClick={() => top && swipe(top, 'kept')} disabled={!top} title={tr('Keep (→)')} aria-label={tr('Keep')}>
            <Icon name='bookmark' size={18} /><span>{tr('Keep')}</span>
          </button>
        </div>
        <p className='deck-keys'>{tr('Drag the card, or use ← pass, → keep, ↑ read, Z undo.')}</p>

        {result.data && (
          <section className='deck-more'>
            <p className='pub-kicker'>{tr('Still in this deal')}</p>
            <div className='deck-upnext' role='list'>
              {hand.slice(1, 5).map((card) => (
                <button
                  key={card.id}
                  type='button'
                  role='listitem'
                  className='deck-upnext-row'
                  onClick={() => open(card)}
                >
                  <span className='deck-upnext-title'>{card.title}</span>
                  <span className='deck-upnext-meta'>
                    {card.company}
                    {card.country ? ` · ${countryName(card.country)}` : ''}
                    {Number.isFinite(Number(card.score)) ? ` · ${Math.round(Number(card.score))}` : ''}
                  </span>
                </button>
              ))}
              {hand.length <= 1 && <p className='deck-upnext-empty'>{tr('No more cards behind this one.')}</p>}
            </div>
            <button type='button' className='pub-more' onClick={nextHand}>
              {tr('Deal another hand')}
            </button>
            {asked && !cards.length && !result.loading && <p className='pub-results-foot'>{tr('The next sweep will fill the deck.')}</p>}
          </section>
        )}
      </main>
      <PublicFooter />
      <DeckDock />

      {toast && (
        <div className='deck-toast' role='status'>
          <span>{toast.text}</span>
          {toast.undo && <button type='button' onClick={takeBack}>{tr('Undo')}</button>}
        </div>
      )}
      {tasteOpen && (
        <TasteSheet
          state={state}
          onClose={() => setTasteOpen(false)}
          onForget={(key) => setState((current) => unlearn(current, key))}
        />
      )}
    </div>
  );
}

function DeckFilters({
  filters,
  onChange,
  places,
  shown,
  of,
  index,
}: {
  filters: Filters;
  onChange: (next: Filters) => void;
  places: { code: string; count: number }[];
  shown: number;
  of: number;
  /** Every open posting in the index, so the deck is never mistaken for its batch. */
  index: number;
}) {
  const active = activeCount(filters);
  return (
    <div className='deck-filters' role='group' aria-label={tr('Narrow the deck')}>
      {/* Country first: it is the question most people open a job board with.
          The list is only what this hand holds, so it is never a dead end. */}
      <label className='deck-filter'>
        <span>{tr('Where')}</span>
        <select
          value={filters.where}
          onChange={(event) => onChange({ ...filters, where: event.target.value })}
        >
          <option value=''>{tr('Anywhere')}</option>
          <option value='remote'>{tr('Remote only')}</option>
          {places.map((place) => (
            <option key={place.code} value={place.code}>
              {countryName(place.code)}
            </option>
          ))}
        </select>
      </label>
      <label className='deck-filter'>
        <span>{tr('Up to')}</span>
        <select
          value={filters.level}
          onChange={(event) => onChange({ ...filters, level: event.target.value as Filters['level'] })}
        >
          <option value='any'>{tr('Any level')}</option>
          <option value='junior'>{tr('Junior or entry')}</option>
          <option value='mid'>{tr('Mid level')}</option>
          <option value='senior'>{tr('Senior too')}</option>
        </select>
      </label>
      <label className='deck-filter'>
        <span>{tr('Listed')}</span>
        <select
          value={filters.fresh}
          onChange={(event) => onChange({ ...filters, fresh: event.target.value as Filters['fresh'] })}
        >
          <option value='day'>{tr('Last 24 hours')}</option>
          <option value='3days'>{tr('Last 3 days')}</option>
          <option value='week'>{tr('Last 7 days')}</option>
        </select>
      </label>
      <p className='deck-filter-count' aria-live='polite'>
        {/* A deal is one batch, not the deck: say both numbers so the batch size
            never reads as the size of the index. */}
        {active
          ? tr('{shown} of {of} in this deal match', { shown: nfmt(shown), of: nfmt(of) })
          : tr('{of} in this deal', { of: nfmt(of) })}
        {index > 0 && <span className='deck-filter-index'>{tr('of {index} listed in this period', { index: nfmt(index) })}</span>}
        {active > 0 && (
          <button type='button' className='deck-filter-clear' onClick={() => onChange(NO_FILTERS)}>
            {tr('Clear filters')}
          </button>
        )}
      </p>
    </div>
  );
}

function TasteSheet({ state, onClose, onForget }: { state: DeckState; onClose: () => void; onForget: (key: string) => void }) {
  const rows = learned(state, 40);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.focus(); }, []);
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div className='deck-sheet-scrim' onClick={onClose}>
      <div className='deck-sheet' role='dialog' aria-modal='true' aria-labelledby='deck-sheet-title' tabIndex={-1} ref={ref} onClick={(event) => event.stopPropagation()}>
        <header>
          <div>
            <p className='pub-kicker'>{tr('What it learned')}</p>
            <h2 id='deck-sheet-title'>{tr('Every belief is two counts')}</h2>
          </div>
          <button type='button' className='iconbtn' onClick={onClose} aria-label={tr('Close')}><Icon name='x' size={15} /></button>
        </header>
        <p className='deck-sheet-note'>{tr('A facet is kept as a plus and a minus: how many cards you kept with it, and how many you passed. Forget one and the swipes behind it stay.')}</p>
        {rows.length ? (
          <ul className='deck-sheet-list'>
            {rows.map((row) => (
              <li key={row.key} className={row.value > 0 ? 'is-like' : row.value < 0 ? 'is-pass' : ''}>
                <span className='deck-sheet-name'>{row.label}</span>
                <span className='deck-sheet-bar' aria-hidden='true'>
                  <i style={{ width: `${Math.min(100, (row.kept / Math.max(1, row.kept + row.passed)) * 100)}%` }} />
                </span>
                <span className='deck-sheet-count'>{tr('{kept} kept, {passed} passed', { kept: row.kept, passed: row.passed })}</span>
                <button type='button' className='deck-forget' onClick={() => onForget(row.key)} title={tr('Forget this')} aria-label={tr('Forget {name}', { name: row.label })}><Icon name='x' size={11} /></button>
              </li>
            ))}
          </ul>
        ) : (
          <p className='deck-rail-empty'>{tr('Nothing yet. Each swipe votes for a country, a level, a pay band, a source and the words in the title.')}</p>
        )}
        <footer>
          <Link className='land-btn land-btn-quiet' to='/likes'>{tr('Your likes')}</Link>
        </footer>
      </div>
    </div>,
    document.body
  );
}

/** A small "back to the deck" chip once the reader scrolls past the stage. */
function DeckDock() {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const onScroll = () => setShown(window.scrollY > 900);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  if (!shown) return null;
  return (
    <a className='deck-dock' href='#main'>
      <Icon name='arrowUp' size={14} />{tr('Back to the deck')}
    </a>
  );
}
