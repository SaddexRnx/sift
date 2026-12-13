/** Typed-ish API client and the two hooks the app actually needs. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { getLocale, serverText, tr } from './i18n.ts';

export type User = { id: number; email: string; name: string; role: string };

export type Profile = {
  headline: string;
  location: string;
  countries: string[];
  remote_ok: boolean;
  remote_scope?: 'anywhere' | 'targets';
  languages: Array<{ lang: string; level: string }>;
  needs_sponsorship: boolean;
  years: number;
  seniority: string;
  titles: string[];
  skills: string[];
  exclude: string[];
  min_salary: number | null;
  currency: string;
  cv_text: string;
  ui_lang?: 'en' | 'fr';
  translate_jobs?: boolean;
};

export type Job = {
  id: number;
  title: string;
  company: string;
  location: string;
  country: string | null;
  seniority: string | null;
  remote: number;
  employment_type: string | null;
  salary_min: number | null;
  salary_max: number | null;
  currency: string | null;
  posted_at: string | null;
  first_seen_at: string;
  canonical_url: string;
  apply_url: string | null;
  source: string;
  department: string | null;
  state: string | null;
  score: number | null;
  note: string | null;
  source_count: number;
  liveness?: 'live' | 'gone' | 'unknown';
  liveness_checked_at?: string | null;
  ghost?: { level: 'fresh' | 'aging' | 'stale' | 'reposted'; ageDays: number; repost: boolean };
  description?: string;
};

export type Dimension = { id: string; label: string; score: number; max: number; detail: string };
export type Gate = { id: string; label: string; status: 'pass' | 'flag' | 'fail'; detail: string };
export type Verdict = {
  score: number;
  band: 'strong' | 'good' | 'fair' | 'weak';
  gates: Gate[];
  dimensions: Dimension[];
  highlights: string[];
  gaps: string[];
  evidence?: Array<{ kind: 'cv' | 'posting' | 'preference'; label: string; detail: string }>;
  deep?: { score: number; verdict: string; reasons: string[]; gaps: string[]; questions: string[]; model: string } | null;
};

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function api<T = any>(
  path: string,
  opts: { method?: string; body?: unknown; timeoutMs?: number } = {}
): Promise<T> {
  const timeoutMs = opts.timeoutMs ?? 20_000;
  let res: Response;
  try {
    res = await fetch(path, {
      method: opts.method || 'GET',
      credentials: 'same-origin',
      headers: opts.body ? { 'content-type': 'application/json' } : undefined,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e: any) {
    if (e?.name === 'TimeoutError' || e?.name === 'AbortError')
      throw new ApiError(0, tr('The server did not answer in {s} seconds. It may be mid-sweep, or a model is still writing. Try again.', { s: String(Math.round(timeoutMs / 1000)) }));
    throw new ApiError(0, tr('Could not reach the server.'));
  }
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    throw new ApiError(res.status, tr('The server sent something unexpected.'));
  }
  if (!res.ok) throw new ApiError(res.status, data?.error ? serverText(data.error) : tr('Request failed'), data?.code);
  return data as T;
}

export function useApi<T>(path: string | null, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!!path);
  const seq = useRef(0);
  const landed = useRef(false);

  const reload = useCallback(async () => {
    if (!path) return;
    const mine = ++seq.current;
    setLoading(true);
    try {
      const res = await api<T>(path);
      // A response that lands while nothing newer is in flight must be used.
      // Dropping it on a stale sequence number leaves the app on its boot
      // screen forever, which is the worst state a page can be in.
      if (mine === seq.current || !landed.current) {
        landed.current = true;
        setData(res);
        setError(null);
      }
    } catch (e: any) {
      if (mine === seq.current) setError(e.message || 'Something went wrong');
    } finally {
      if (mine === seq.current || !landed.current) setLoading(false);
    }
  }, [path]);

  // One request per path change. A short auto-retry here used to fire a second
  // expensive /api/jobs query while the first was still reading a cold index,
  // and the two would time out together. The API already has a bounded timeout,
  // and the error state offers an explicit Try again.
  useEffect(() => {
    reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, ...deps]);

  return { data, error, loading, reload, setData };
}

/** One path, many card sets: a deck page that keeps what it has while the next
 * page loads, instead of blanking to a skeleton on every deal. */
export function useApiPaged<T>(pathOf: (page: number) => string, page: number) {
  // Kept by address rather than page number: when the caller's query changes,
  // the pages of the old one must not be shown as pages of the new one.
  const [byPath, setByPath] = useState<Record<string, T>>({});
  const path = pathOf(page);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const seq = useRef(0);
  // Pages already on their way, so a prefetch is not asked for twice.
  const inFlight = useRef<Set<string>>(new Set());

  // A prefetched page is kept because byPage changed, so the request that set
  // it is not re-run: only the page on screen is refetched after a retry.
  const load = useCallback(
    async (target: string) => {
      if (byPath[target] !== undefined) return;
      const mine = ++seq.current;
      setLoading(true);
      try {
        const res = await api<T>(target);
        if (mine === seq.current) {
          setByPath((current) => ({ ...current, [target]: res }));
          setError(null);
        }
      } catch (e: any) {
        if (mine === seq.current) setError(e.message || 'Something went wrong');
      } finally {
        if (mine === seq.current) setLoading(false);
      }
    },
    [byPath]
  );

  useEffect(() => { load(path); }, [load, path]);

  /** Fetch a page before it is on screen, ignoring what a prefetch loads. */
  const prefetch = useCallback(
    (number: number) => {
      const target = pathOf(number);
      if (number < 0 || byPath[target] !== undefined || inFlight.current.has(target)) return;
      inFlight.current.add(target);
      void api<T>(target).then(
        (res) => {
          inFlight.current.delete(target);
          setByPath((current) => (current[target] !== undefined ? current : { ...current, [target]: res }));
        },
        () => { inFlight.current.delete(target); /* fetched again on arrival */ }
      );
    },
    // pathOf is rebuilt every render; the address it returns is what matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [byPath, path]
  );

  const retry = useCallback(() => {
    setError(null);
    setByPath((current) => {
      const copy = { ...current };
      delete copy[path];
      return copy;
    });
  }, [path]);

  return { data: byPath[path] as T | undefined, error, loading, retry, prefetch };
}

/** Debounce a fast-changing value (search boxes). */export function useDebounced<T>(value: T, ms = 250): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function timeAgo(iso: string | null | undefined): string {
  if (!iso) return tr('undated');
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return tr('undated');
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 90) return tr('just now');
  const rtf = new Intl.RelativeTimeFormat(getLocale() === 'fr' ? 'fr-FR' : 'en-GB', { numeric: 'auto', style: 'short' });
  const m = s / 60;
  if (m < 60) return rtf.format(-Math.round(m), 'minute');
  const h = m / 60;
  if (h < 24) return rtf.format(-Math.round(h), 'hour');
  const d = h / 24;
  if (d < 30) return rtf.format(-Math.round(d), 'day');
  return rtf.format(-Math.round(d / 30), 'month');
}

export function money(min: number | null, max: number | null, currency: string | null): string | null {
  if (!min && !max) return null;
  const f = (n: number) => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));
  const c = currency || '';
  if (min && max && min !== max) return `${f(min)}–${f(max)} ${c}`.trim();
  return `${f((min || max)!)} ${c}`.trim();
}

export const STATE_LABEL: Record<string, string> = {
  new: 'New',
  saved: 'Saved',
  applied: 'Applied',
  interview: 'Interview',
  offer: 'Offer',
  rejected: 'Closed',
  dismissed: 'Dismissed',
};

/** The stored state is English; what the reader sees follows the interface. */
export function stateLabel(state: string): string {
  return tr(STATE_LABEL[state] || state);
}
