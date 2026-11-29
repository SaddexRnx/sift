/**
 * Finding a company's board when you only know its name.
 *
 * Most careers pages are client-rendered, so sniffing the HTML finds nothing.
 * The boards themselves answer on well-known public endpoints, and the token
 * is almost always the company's own name. Probing those endpoints is a
 * handful of cheap requests and turns "paste a careers link" into "type the
 * company" for the long tail of employers.
 */
import { detectAts } from './index.ts';

export type DiscoveredBoard = {
  ats: string;
  token: string;
  name: string;
  jobs: number;
  careersUrl: string;
  via: 'probe' | 'page';
};

type Probe = {
  ats: string;
  label: string;
  url: (token: string) => string;
  count: (data: any) => number;
  careers: (token: string) => string;
};

const PROBES: Probe[] = [
  {
    ats: 'greenhouse',
    label: 'Greenhouse',
    url: (t) => `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(t)}/jobs`,
    count: (d) => (Array.isArray(d?.jobs) ? d.jobs.length : 0),
    careers: (t) => `https://boards.greenhouse.io/${t}`,
  },
  {
    ats: 'ashby',
    label: 'Ashby',
    url: (t) => `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(t)}`,
    count: (d) => (Array.isArray(d?.jobs) ? d.jobs.length : 0),
    careers: (t) => `https://jobs.ashbyhq.com/${t}`,
  },
  {
    ats: 'lever',
    label: 'Lever',
    url: (t) => `https://api.lever.co/v0/postings/${encodeURIComponent(t)}?mode=json`,
    count: (d) => (Array.isArray(d) ? d.length : 0),
    careers: (t) => `https://jobs.lever.co/${t}`,
  },
  {
    ats: 'workable',
    label: 'Workable',
    url: (t) => `https://apply.workable.com/api/v1/widget/accounts/${encodeURIComponent(t)}?details=true`,
    count: (d) => (Array.isArray(d?.jobs) ? d.jobs.length : 0),
    careers: (t) => `https://apply.workable.com/${t}/`,
  },
  {
    ats: 'smartrecruiters',
    label: 'SmartRecruiters',
    url: (t) => `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(t)}/postings?limit=1`,
    count: (d) => Number(d?.totalFound || (Array.isArray(d?.content) ? d.content.length : 0)),
    careers: (t) => `https://jobs.smartrecruiters.com/${t}`,
  },
  {
    ats: 'recruitee',
    label: 'Recruitee',
    url: (t) => `https://${encodeURIComponent(t)}.recruitee.com/api/offers/`,
    count: (d) => (Array.isArray(d?.offers) ? d.offers.length : 0),
    careers: (t) => `https://${t}.recruitee.com/`,
  },
];

const UA = 'Sift/0.1 (board discovery)';

async function probeJson(url: string): Promise<any | null> {
  try {
    const res = await fetch(url, {
      headers: { 'user-agent': UA, accept: 'application/json' },
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

function slug(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-');
}

/** "https://www.stripe.com/careers" → "stripe"; "Bosch Group" → "bosch". */
function rootToken(input: string): string | null {
  const raw = input.trim();
  if (!raw) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    const host = u.hostname.replace(/^www\./, '');
    const first = host.split('.')[0];
    if (first && !/^(careers?|jobs?|boards?|apply|www|app)$/i.test(first)) return slug(first);
    const seg = u.pathname.split('/').filter(Boolean).find((s) => !/^(careers?|jobs?|apply|embed|job_board)$/i.test(s));
    return seg ? slug(seg) : null;
  } catch {
    return slug(raw) || null;
  }
}

function candidates(input: string): string[] {
  const out: string[] = [];
  const add = (t: string | null | undefined) => {
    if (!t) return;
    const s = slug(t);
    if (s.length < 2 || s.length > 60 || out.includes(s)) return;
    out.push(s);
  };
  const root = rootToken(input);
  add(root);
  if (root) {
    add(root.replace(/-/g, ''));
    add(`${root}hq`);
    add(`${root}-inc`);
    add(`${root}-group`);
    add(`${root}gmbh`);
  }
  // A full URL can name the board in its path even when the host is generic.
  try {
    const u = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`);
    for (const seg of u.pathname.split('/').filter(Boolean).slice(0, 3)) add(seg);
  } catch {
    /* not a URL; the name is all we have */
  }
  return out.slice(0, 4);
}

/**
 * Ask every supported board whether it knows this company. A board that
 * answers with at least one posting is the company's board — the names are
 * specific enough that a false positive would have to be a different company
 * with the identical token.
 */
export async function discoverBoards(query: string): Promise<{
  query: string;
  found: DiscoveredBoard[];
  tried: Array<{ ats: string; token: string }>;
}> {
  const trimmed = query.trim();
  if (!trimmed) throw new Error('Give a company name, a domain, or a careers URL');

  // First: a careers URL that names its vendor is a certainty, not a guess.
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const det = await detectAts(trimmed);
      const probe = PROBES.find((p) => p.ats === det.ats);
      if (probe) {
        const data = await probeJson(probe.url(det.token));
        const jobs = data ? probe.count(data) : 0;
        if (jobs > 0) {
          return {
            query: trimmed,
            found: [
              {
                ats: det.ats,
                token: det.token,
                name: det.name,
                jobs,
                careersUrl: det.careers_url || probe.careers(det.token),
                via: 'page',
              },
            ],
            tried: [{ ats: det.ats, token: det.token }],
          };
        }
      }
    } catch {
      // No signature on the page — fall through to the token probe.
    }
  }

  const tokens = candidates(trimmed);
  const tried: Array<{ ats: string; token: string }> = [];
  const found: DiscoveredBoard[] = [];

  // Bounded and sequential per token so one slow host cannot stall the rest.
  for (const token of tokens) {
    for (const probe of PROBES) {
      tried.push({ ats: probe.ats, token });
      const data = await probeJson(probe.url(token));
      if (!data) continue;
      const jobs = probe.count(data);
      if (jobs <= 0) continue;
      found.push({
        ats: probe.ats,
        token,
        name: token.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
        jobs,
        careersUrl: probe.careers(token),
        via: 'probe',
      });
    }
  }

  return {
    query: trimmed,
    found: found.sort((a, b) => b.jobs - a.jobs),
    tried: tried.slice(0, 40),
  };
}
