import { countryName, getLocale, nfmt, tr } from "./i18n.ts"; /** Shared primitives: icons, score, tags, toasts, empty states. */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { timeAgo } from './api.ts';

// ─── Icons (inline, one stroke weight, 24px grid) ───────────────────────────

const PATHS: Record<string, string> = {
  today: 'M12 3v2m0 14v2M5.6 5.6l1.4 1.4m10 10 1.4 1.4M3 12h2m14 0h2M5.6 18.4 7 17m10-10 1.4-1.4',
  scout: 'M12 12 20.5 6.5M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-4.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9Zm0-8.5v-2m0 15v-2M4 12h2m12 0h2',
  feed: 'M4 6h16M4 12h16M4 18h10',
  pipeline: 'M4 5h4v14H4zM10 5h4v9h-4zM16 5h4v5h-4z',
  sources: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 0c2.5 2.2 4 5.4 4 9s-1.5 6.8-4 9m0-18c-2.5 2.2-4 5.4-4 9s1.5 6.8 4 9M3.5 9h17M3.5 15h17',
  chart: 'M4 20V10m5 10V4m5 16v-7m5 7V8',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8a7 7 0 0 1 14 0',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm8-3a8 8 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a8 8 0 0 0-2-1.2L15 3H9l-.5 2.6a8 8 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6a8 8 0 0 0 0 2.4l-2 1.6 2 3.4 2.4-1a8 8 0 0 0 2 1.2L9 21h6l.5-2.6a8 8 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2Z',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14Zm5.2-1.8L21 21',
  check: 'M5 13l4 4L19 7',
  x: 'M6 6l12 12M18 6 6 18',
  bookmark: 'M6 4h12v17l-6-4-6 4V4Z',
  external: 'M14 4h6v6m0-6L10 14M18 14v6H4V6h6',
  arrowRight: 'M4 12h15m-6-6 6 6-6 6',
  chevronLeft: 'M15 5l-7 7 7 7',
  plus: 'M12 5v14M5 12h14',
  refresh: 'M20 12a8 8 0 1 1-2.3-5.6M20 4v5h-5',
  play: 'M8 5l11 7-11 7V5Z',
  alert: 'M12 8v5m0 3.5v.5M10.3 4l-7 12A1.7 1.7 0 0 0 4.8 19h14.4a1.7 1.7 0 0 0 1.5-3l-7-12a1.7 1.7 0 0 0-3 0Z',
  shield: 'M12 3l8 3v6c0 4.4-3.4 7.7-8 9-4.6-1.3-8-4.6-8-9V6l8-3Z',
  copy: 'M9 9h10v12H9zM5 15V3h10',
  trash: 'M4 7h16M9 7V4h6v3m-8 0 1 14h8l1-14',
  menu: 'M4 7h16M4 12h16M4 17h16',
  info: 'M12 11v6m0-10v.5M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-13v5l3 2',
  building: 'M5 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16M15 9h2a2 2 0 0 1 2 2v10M3 21h18M9 7h2M9 11h2M9 15h2',
  pin: 'M12 21s7-5.4 7-11a7 7 0 1 0-14 0c0 5.6 7 11 7 11Zm0-8a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z',
  zap: 'M13 3 5 14h6l-1 7 8-11h-6l1-7Z',
  filter: 'M4 6h16l-6 7v5l-4 2v-7L4 6Z',
  globe: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm-9-9h18M12 3c2.5 2.4 4 5.6 4 9s-1.5 6.6-4 9c-2.5-2.4-4-5.6-4-9s1.5-6.6 4-9Z',
  wallet: 'M4 8h16v11H4V8Zm0 0V6a2 2 0 0 1 2-2h10M16 13.5h2',
  layers: 'M12 3 3 8l9 5 9-5-9-5ZM3 13l9 5 9-5M3 17.5l9 5 9-5',
  download: 'M12 4v10m0 0 4-4m-4 4-4-4M5 20h14',
  upload: 'M12 20V10m0 0 4 4m-4-4-4 4M5 4h14',
  loader: 'M12 3a9 9 0 1 0 9 9',
  'chevron-up': 'M6 15l6-6 6 6',
  'chevron-down': 'M6 9l6 6 6-6',
  file: 'M14 3v5h5M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z',
  sparkles: 'M12 3l1.7 4.8L18.5 9.5l-4.8 1.7L12 16l-1.7-4.8L5.5 9.5l4.8-1.7L12 3ZM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15Z',
  paperclip: 'M20 11l-8.5 8.5a5 5 0 0 1-7-7L14 3a3.5 3.5 0 0 1 5 5l-9.5 9.5a2 2 0 0 1-3-3L15 6',
  'arrow-right': 'M5 12h14m0 0-6-6m6 6-6 6',
  'arrow-left': 'M19 12H5m0 0 6-6m-6 6 6 6',
  target: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-5a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm0-3.5v-.01',
  arrowUp: 'M12 20V5m0 0-6 6m6-6 6 6',
  arrowDown: 'M12 4v15m0 0 6-6m-6 6-6-6',
  dots: 'M5 12h.01M12 12h.01M19 12h.01',
  lock: 'M6 11h12v10H6V11Zm3 0V7a3 3 0 0 1 6 0v4',
  mail: 'M3 6h18v12H3zM3 7l9 6 9-6',
  sun: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  moon: 'M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11Z',
  palette: 'M12 3a9 9 0 1 0 0 18h1.6a2.4 2.4 0 0 0 0-4.8H12a1.7 1.7 0 0 1 0-3.4h4.6A4.4 4.4 0 0 0 21 8.4 5.6 5.6 0 0 0 15.4 3H12ZM7.5 8h.01M6 12h.01M8.5 16h.01',
  bell: 'M6 8a6 6 0 1 1 12 0c0 7 2 8 2 8H4s2-1 2-8Zm4 11a2 2 0 0 0 4 0'
};

export function Icon({ name, size = 16, className = '' }: {name: keyof typeof PATHS | string;size?: number;className?: string;}) {
  const d = PATHS[name] || PATHS.info;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true">
      
      <path d={d} />
    </svg>);

}

// ─── Score ──────────────────────────────────────────────────────────────────

export function Score({ value, size = 'md' }: {value: number | null | undefined;size?: 'sm' | 'md' | 'lg';}) {
  if (value == null) {
    return (
      <div className="score score-empty score-fair score-md" title={tr("Not scored yet")} role="img" aria-label={tr("Not scored yet")}>
        <svg className="score-ring" viewBox="0 0 36 36" aria-hidden="true">
          <circle className="track" cx="18" cy="18" r="15.5" />
        </svg>
        <div className="score-num" aria-hidden="true">–</div>
      </div>);

  }
  const band = value >= 75 ? 'strong' : value >= 55 ? 'good' : value >= 35 ? 'fair' : 'weak';
  const pct = Math.max(0, Math.min(100, value));
  return (
    <div className={`score score-${band} score-${size}`} title={tr('{n}/100 fit', { n: value })} role="img" aria-label={tr('Fit score {n} out of 100', { n: value })}>
      <svg className="score-ring" viewBox="0 0 36 36" aria-hidden="true">
        <circle className="track" cx="18" cy="18" r="15.5" />
        <circle className="fill" cx="18" cy="18" r="15.5" pathLength="100" strokeDasharray="100" strokeDashoffset={100 - pct} />
      </svg>
      <div className="score-num" aria-hidden="true">{value}</div>
    </div>);

}

export function ScoreLabel({ value }: {value: number | null;}) {
  if (value == null) return <span className="tag tag-line">{tr("unscored")}</span>;
  const [label, cls] = value >= 75 ? ['strong', 'tag-sage'] : value >= 55 ? ['good', 'tag-amber'] : value >= 35 ? ['fair', 'tag'] : ['weak', 'tag tag-line'];
  return <span className={`tag ${cls}`}>{tr(label)}</span>;
}

// ─── Tags ───────────────────────────────────────────────────────────────────

/** Board feeds repeat the city as the region ("Berlin, Berlin, Germany").
 * Show the place once without losing a genuinely distinct region. */
// Some stored places carry a German state as a constant.
const STATES: Record<string, string> = {
  BADEN_WUERTTEMBERG: 'Baden-Württemberg', BAYERN: 'Bayern', BERLIN: 'Berlin', BRANDENBURG: 'Brandenburg',
  BREMEN: 'Bremen', HAMBURG: 'Hamburg', HESSEN: 'Hessen', MECKLENBURG_VORPOMMERN: 'Mecklenburg-Vorpommern',
  NIEDERSACHSEN: 'Niedersachsen', NORDRHEIN_WESTFALEN: 'Nordrhein-Westfalen', RHEINLAND_PFALZ: 'Rheinland-Pfalz',
  SAARLAND: 'Saarland', SACHSEN: 'Sachsen', SACHSEN_ANHALT: 'Sachsen-Anhalt',
  SCHLESWIG_HOLSTEIN: 'Schleswig-Holstein', THUERINGEN: 'Thüringen',
};

export function cleanLocation(value?: string | null, country?: string | null): string {
  const parts = String(value || '').split(',').map((part) => part.trim()).filter(Boolean)
    .map((part, i, all) => {
      if (STATES[part]) return STATES[part];
      // "Munich, de": a bare lower-case country code at the end.
      if (i > 0 && i === all.length - 1 && /^[a-z]{2}$/.test(part)) return countryName(part.toUpperCase());
      return part;
    });
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const part of parts) {
    const key = part.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(part);
  }
  if (country && getLocale() === 'fr' && unique.length) {
    const code = country.toUpperCase();
    const aliases: Record<string, string[]> = { US: ['United States', 'USA', 'U.S.'], GB: ['United Kingdom', 'UK'], AE: ['UAE'], KR: ['South Korea'], RU: ['Russia'], CZ: ['Czech Republic'] };
    const english = (() => { try { return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) || ''; } catch { return ''; } })();
    const names = [english, ...(aliases[code] || [])].filter(Boolean).map((name) => name.toLowerCase());
    const last = unique[unique.length - 1];
    const localized = countryName(code);
    if (names.includes(last.toLowerCase())) unique[unique.length - 1] = localized;
    else if (last.toLowerCase() === code.toLowerCase() && localized !== code) unique[unique.length - 1] = localized;
  }
  return unique.join(', ');
}

export function SourceTag({ source, count }: {source: string;count?: number;}) {
  return (
    <span className="src" title={count && count > 1 ? tr('Also on {n} other boards', { n: count - 1 }) : tr("Source")}>
      {source}
      {count && count > 1 ? <span style={{ color: 'var(--brass-text)' }}> +{nfmt(count - 1)}</span> : null}
    </span>);

}

export function Remote({ value }: {value: number;}) {
  if (!value) return null;
  return <span className="tag tag-sage tag-dot">{tr("remote")}</span>;
}

export function Age({ iso }: {iso: string | null;}) {
  return (
    <span className="tag tag-line" title={iso || ''}>
      <Icon name="clock" size={11} />
      {timeAgo(iso)}
    </span>);

}

// ─── Toasts ─────────────────────────────────────────────────────────────────

type Toast = {id: number;message: string;action?: {label: string;run: () => void;};};
const ToastCtx = createContext<{push: (m: string, a?: Toast['action']) => void;}>({ push: () => {} });

export function ToastProvider({ children }: {children: ReactNode;}) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((message: string, action?: Toast['action']) => {
    const id = Date.now() + Math.random();
    setItems((all) => [...all.slice(-2), { id, message, action }]);
    setTimeout(() => setItems((all) => all.filter((t) => t.id !== id)), action ? 6000 : 3200);
  }, []);
  const value = useMemo(() => ({ push }), [push]);
  return (
    <ToastCtx.Provider value={value}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((t) =>
        <div className="toast" key={t.id}>
            <span>{t.message}</span>
            {t.action &&
          <button
            onClick={() => {
              t.action!.run();
              setItems((all) => all.filter((x) => x.id !== t.id));
            }}>
            
                {t.action.label}
              </button>
          }
          </div>
        )}
      </div>
    </ToastCtx.Provider>);

}

export const useToast = () => useContext(ToastCtx);

// ─── Empty / loading ────────────────────────────────────────────────────────

export function Empty({ icon = 'search', title, body, action, headingLevel = 3 }: {icon?: string;title: string;body?: string;action?: ReactNode;headingLevel?: 2 | 3;}) {
  return (
    <div className="empty">
      <Icon name={icon} size={30} className="empty-icon" />
      {headingLevel === 2 ? <h2>{title}</h2> : <h3>{title}</h3>}
      {body && <p>{body}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>);

}

export function RowsSkeleton({ n = 6 }: {n?: number;}) {
  return (
    <div className="rows">
      {Array.from({ length: n }).map((_, i) =>
      <div className="row" key={i} style={{ pointerEvents: 'none' }}>
          <div className="skeleton" style={{ width: 30, height: 30, borderRadius: '50%', margin: '0 auto' }} />
          <div>
            <div className="skeleton" style={{ width: `${45 + i * 13 % 35}%`, height: 13 }} />
            <div className="skeleton mt-2" style={{ width: '25%', height: 10 }} />
          </div>
          <div className="skeleton" style={{ width: 90, height: 18 }} />
        </div>
      )}
    </div>);

}

// ─── Small inputs ───────────────────────────────────────────────────────────

export function Chips({
  values,
  onChange,
  placeholder,
  transform = (v) => v,
  id






}: {values: string[];onChange: (v: string[]) => void;placeholder?: string;transform?: (v: string) => string;id?: string;}) {
  const [draft, setDraft] = useState('');
  const commit = () => {
    const parts = draft.
    split(',').
    map((s) => transform(s.trim())).
    filter(Boolean);
    if (!parts.length) return;
    const next = [...values];
    for (const p of parts) if (!next.includes(p)) next.push(p);
    onChange(next);
    setDraft('');
  };
  return (
    <div className="chips" onClick={(e) => (e.currentTarget.querySelector('input') as HTMLInputElement)?.focus()}>
      {values.map((v) =>
      <span className="chip" key={v}>
          {v}
          <button type="button" aria-label={tr('Remove {value}', { value: v })} onClick={() => onChange(values.filter((x) => x !== v))}>
            <Icon name="x" size={11} />
          </button>
        </span>
      )}
      <input
        id={id}
        value={draft}
        placeholder={values.length ? '' : placeholder}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ',') {
            e.preventDefault();
            commit();
          } else if (e.key === 'Backspace' && !draft && values.length) {
            onChange(values.slice(0, -1));
          }
        }} />
      
    </div>);

}

export function Seg<T extends string>({ value, options, onChange }: {value: T;options: Array<{value: T;label: string;}>;onChange: (v: T) => void;}) {
  return (
    <div className="seg" role="group">
      {options.map((o) =>
      <button key={o.value} type="button" aria-pressed={value === o.value} className={value === o.value ? tr("active") : ''} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      )}
    </div>);

}

export function Modal({ open, onClose, children, width = 560, label = tr('Dialog') }: {open: boolean;onClose: () => void;children: ReactNode;width?: number;label?: string;}) {
  const panel = useRef<HTMLDivElement>(null);
  const restore = useRef<HTMLElement | null>(null);
  // The parent may pass a fresh closure on every keystroke. Keep the latest
  // one without making the focus/lock effect restart on each render.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    restore.current = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const focusable = () => Array.from(
      panel.current?.querySelectorAll<HTMLElement>(
        'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'
      ) || []
    ).filter((el) => el.getClientRects().length > 0);

    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = focusable();
      if (!items.length) {
        event.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (!panel.current?.contains(active)) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKey, true);
    const timer = window.setTimeout(() => focusable()[0]?.focus(), 30);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('keydown', onKey, true);
      document.body.style.overflow = previousOverflow;
      if (restore.current?.isConnected) restore.current.focus();
    };
  }, [open]);

  if (!open) return null;
  return (
    <div className="overlay" onClick={(event) => {if (event.target === event.currentTarget) closeRef.current();}} style={{ alignItems: 'center', paddingTop: 0 }}>
      <div ref={panel} className="palette" role="dialog" aria-modal="true" aria-label={label} style={{ width }} onClick={(e) => e.stopPropagation()}>
        {children}
      </div>
    </div>);

}