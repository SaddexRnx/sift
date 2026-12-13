/**
 * Provider registry, ATS detection, and the seed company list.
 *
 * The seed is deliberately small and verified: every token below answered with
 * live postings when this was written. Breadth comes from users adding their
 * own companies (paste a careers URL) and from the reverse sweep, not from a
 * hardcoded list that rots.
 */
import type { Provider, Company } from './types.ts';
import { ATS_PROVIDERS } from './ats.ts';
import { FEED_PROVIDERS } from './feeds.ts';
import { OPEN_FEED_PROVIDERS } from './openfeeds.ts';
import { AGGREGATOR_PROVIDERS } from './aggregators.ts';
import { simplify2027, simplifyNewGrad } from './internships.ts';
import { volunteerconnector } from './volunteer.ts';
import { safeFetch } from '../core/guard.ts';

export const ALL_PROVIDERS: Provider[] = [...ATS_PROVIDERS, ...FEED_PROVIDERS, simplify2027, simplifyNewGrad, volunteerconnector, ...OPEN_FEED_PROVIDERS, ...AGGREGATOR_PROVIDERS];

export const PROVIDERS_BY_ID = new Map(ALL_PROVIDERS.map((p) => [p.id, p]));

export const ATS_IDS = new Set(ATS_PROVIDERS.map((p) => p.id));

// ─── Detection ──────────────────────────────────────────────────────────────

type Detected = { ats: string; token: string; name?: string };

const HOST_RULES: Array<{ re: RegExp; ats: string; token: (m: RegExpMatchArray, u: URL) => string | null }> = [
  { re: /^(?:boards|job-boards)\.(?:eu\.)?greenhouse\.io$/i, ats: 'greenhouse', token: (m, u) => u.pathname.split('/').filter(Boolean)[0] || null },
  { re: /^boards-api\.greenhouse\.io$/i, ats: 'greenhouse', token: (m, u) => u.pathname.split('/').filter(Boolean)[2] || null },
  { re: /^jobs\.(?:eu\.)?ashbyhq\.com$/i, ats: 'ashby', token: (m, u) => u.pathname.split('/').filter(Boolean)[0] || null },
  { re: /^jobs\.(?:eu\.)?lever\.co$/i, ats: 'lever', token: (m, u) => u.pathname.split('/').filter(Boolean)[0] || null },
  { re: /^apply\.workable\.com$/i, ats: 'workable', token: (m, u) => u.pathname.split('/').filter(Boolean)[0] || null },
  { re: /^(?:jobs|careers)\.smartrecruiters\.com$/i, ats: 'smartrecruiters', token: (m, u) => u.pathname.split('/').filter(Boolean)[0] || null },
  { re: /^([a-z0-9-]+)\.recruitee\.com$/i, ats: 'recruitee', token: (m) => m[1] },
  { re: /^([a-z0-9-]+)\.teamtailor\.com$/i, ats: 'teamtailor', token: (m) => m[1] },
  { re: /^([a-z0-9-]+)\.bamboohr\.com$/i, ats: 'bamboohr', token: (m) => m[1] },
  { re: /^([a-z0-9-]+)\.breezy\.hr$/i, ats: 'breezy', token: (m) => m[1] },
  { re: /^([a-z0-9-]+)\.jobs\.personio\.(?:de|com)$/i, ats: 'personio', token: (m) => m[1] },
  { re: /^([a-z0-9-]+)\.wd\d+\.myworkdayjobs\.com$/i, ats: 'workday', token: (m, u) => {
      const segs = u.pathname.split('/').filter(Boolean);
      const site = segs.find((s) => /career|jobs|external|site/i.test(s)) || segs[0];
      return site ? `${m[1]}|${site}` : null;
    } },
];

export function detectFromUrl(url: string): Detected | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  for (const rule of HOST_RULES) {
    const m = u.hostname.match(rule.re);
    if (!m) continue;
    const token = rule.token(m, u);
    if (token) return { ats: rule.ats, token };
  }
  return null;
}

/**
 * For career pages on the company's own domain, sniff the HTML for the vendor.
 * This is how "paste any careers URL" works for the long tail.
 */
const HTML_SIGNATURES: Array<{ re: RegExp; ats: string; token: (html: string, u: URL) => string | null }> = [
  { re: /boards\.greenhouse\.io|greenhouse\.io\/embed/i, ats: 'greenhouse', token: (h) => (h.match(/greenhouse\.io\/(?:embed\/job_board\?for=)?([a-z0-9_-]+)/i) || [])[1] || null },
  { re: /jobs\.ashbyhq\.com/i, ats: 'ashby', token: (h) => (h.match(/jobs\.ashbyhq\.com\/([a-z0-9_.-]+)/i) || [])[1] || null },
  { re: /jobs\.lever\.co/i, ats: 'lever', token: (h) => (h.match(/jobs\.lever\.co\/([a-z0-9_.-]+)/i) || [])[1] || null },
  { re: /apply\.workable\.com/i, ats: 'workable', token: (h) => (h.match(/apply\.workable\.com\/([a-z0-9_-]+)/i) || [])[1] || null },
  { re: /smartrecruiters\.com/i, ats: 'smartrecruiters', token: (h) => (h.match(/smartrecruiters\.com\/([a-z0-9_.-]+)/i) || [])[1] || null },
  { re: /\.recruitee\.com/i, ats: 'recruitee', token: (h) => (h.match(/https?:\/\/([a-z0-9-]+)\.recruitee\.com/i) || [])[1] || null },
  { re: /\.teamtailor\.com/i, ats: 'teamtailor', token: (h) => (h.match(/https?:\/\/([a-z0-9-]+)\.teamtailor\.com/i) || [])[1] || null },
  { re: /\.bamboohr\.com/i, ats: 'bamboohr', token: (h) => (h.match(/https?:\/\/([a-z0-9-]+)\.bamboohr\.com/i) || [])[1] || null },
  { re: /\.breezy\.hr/i, ats: 'breezy', token: (h) => (h.match(/https?:\/\/([a-z0-9-]+)\.breezy\.hr/i) || [])[1] || null },
  { re: /\.personio\.(de|com)/i, ats: 'personio', token: (h) => (h.match(/https?:\/\/([a-z0-9-]+)\.jobs\.personio\./i) || [])[1] || null },
  { re: /myworkdayjobs\.com/i, ats: 'workday', token: (h) => {
      const m = h.match(/https?:\/\/([a-z0-9-]+)\.wd\d+\.myworkdayjobs\.com\/(?:[a-z]{2}-[A-Z]{2}\/)?([A-Za-z0-9_-]+)/i);
      return m ? `${m[1]}|${m[2]}` : null;
    } },
];

const VENDOR_HOST =
  /(greenhouse\.io|ashbyhq\.com|lever\.co|workable\.com|smartrecruiters\.com|recruitee\.com|teamtailor\.com|bamboohr\.com|breezy\.hr|personio\.|myworkdayjobs\.com)$/i;

/** "vercel" → "Vercel", "BoschGroup" → "Bosch Group", "hugging-face" → "Hugging Face". */
export function prettyToken(token: string): string {
  const base = token.split('|')[0];
  return base
    .replace(/[-_]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

export async function detectAts(rawUrl: string): Promise<Detected & { careers_url: string; name: string }> {
  const direct = detectFromUrl(rawUrl);
  const u = new URL(rawUrl);
  // On a vendor domain the first hostname label is "boards" or "jobs", which is
  // not a company name. The board token always is.
  let name = u.hostname.replace(/^www\./, '').split('.')[0];
  name = name.charAt(0).toUpperCase() + name.slice(1);
  if (direct) {
    if (VENDOR_HOST.test(u.hostname)) name = prettyToken(direct.token);
    return { ...direct, careers_url: rawUrl, name };
  }
  // Typed by a person, so it goes through the guard. A refused address reads the
  // same as a page with no board on it, which tells a prober nothing.
  const html = await safeFetch(rawUrl, { timeout: 25_000, headers: { accept: 'text/html', 'user-agent': 'Sift/0.1 (board detection)' } })
    .then((res) => (res.ok ? res.text() : ''))
    .catch(() => '');
  for (const sig of HTML_SIGNATURES) {
    if (!sig.re.test(html)) continue;
    const token = sig.token(html, u);
    if (token) return { ats: sig.ats, token, careers_url: rawUrl, name: VENDOR_HOST.test(u.hostname) ? prettyToken(token) : name };
  }
  throw new Error(
    'Could not recognise the applicant tracking system on that page. Try the board URL itself, or add the ATS and token manually.'
  );
}

// ─── Seed: verified live at build time ──────────────────────────────────────

const GH = [
  ['Stripe', 'stripe'], ['Figma', 'figma'], ['Airbnb', 'airbnb'], ['Coinbase', 'coinbase'],
  ['Robinhood', 'robinhood'], ['Datadog', 'datadog'], ['GitLab', 'gitlab'], ['Anthropic', 'anthropic'],
  ['Reddit', 'reddit'], ['Dropbox', 'dropbox'], ['Instacart', 'instacart'], ['Brex', 'brex'],
  ['Discord', 'discord'], ['Flexport', 'flexport'], ['Affirm', 'affirm'], ['Asana', 'asana'],
  ['Cloudflare', 'cloudflare'],
] as const;

const ASHBY = [
  ['Linear', 'linear'], ['Ramp', 'ramp'], ['OpenAI', 'openai'], ['Notion', 'notion'],
  ['Vanta', 'vanta'], ['PostHog', 'posthog'], ['Clerk', 'clerk'], ['Warp', 'warp'],
  ['Hex', 'hex'], ['Cognition', 'cognition'], ['Modal', 'modal'], ['Sierra', 'sierra'],
  ['Decagon', 'decagon'],
] as const;

const MISC: Array<[string, string, string]> = [
  ['Palantir', 'lever', 'palantir'],
  ['Coalfire', 'lever', 'coalfire'],
  ['Hugging Face', 'workable', 'huggingface'],
  ['Skroutz', 'workable', 'skroutz'],
  ['bunq', 'recruitee', 'bunq'],
  ['Storytel', 'teamtailor', 'storytel'],
  ['Bosch', 'smartrecruiters', 'BoschGroup'],
];

export function seedCompanies(): Array<{ name: string; ats: string; token: string }> {
  return [
    ...GH.map(([name, token]) => ({ name, ats: 'greenhouse', token })),
    ...ASHBY.map(([name, token]) => ({ name, ats: 'ashby', token })),
    ...MISC.map(([name, ats, token]) => ({ name, ats, token })),
  ];
}

export function providersForCompany(company: Company): Provider[] {
  const p = PROVIDERS_BY_ID.get(company.ats);
  return p ? [p] : [];
}
