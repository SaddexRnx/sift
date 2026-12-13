/**
 * Normalisation and the dedupe primitives.
 *
 * Every provider lands here before it touches the database, so the corpus has
 * exactly one shape and one identity rule per posting. This is what lets a
 * Greenhouse posting and a SmartRecruiters posting of the same role collapse
 * into one row that carries both sources.
 */
import { hash as digest } from 'node:crypto';
import { COUNTRIES } from './catalog.ts';

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', ndash: '–', mdash: '—',
  hellip: '…', bull: '•', middot: '·', copy: '©', reg: '®', trade: '™',
  eacute: 'é', egrave: 'è', agrave: 'à', uuml: 'ü', ouml: 'ö', auml: 'ä',
  szlig: 'ß', ccedil: 'ç', ntilde: 'ñ', oslash: 'ø', aring: 'å', aelig: 'æ',
};

export function decodeEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => safeChar(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => safeChar(parseInt(d, 10)))
    .replace(/&([a-z]+);/gi, (m, name) => ENTITIES[name.toLowerCase()] ?? m);
}

function safeChar(code: number): string {
  try {
    return String.fromCodePoint(code);
  } catch {
    return '';
  }
}

export function stripHtml(html: string): string {
  if (!html) return '';
  let s = String(html);
  s = s.replace(/<!--[\s\S]*?-->/g, ' ');
  s = s.replace(/<(script|style|noscript|svg|template)[\s\S]*?<\/\1>/gi, ' ');
  s = s.replace(/<br\s*\/?>/gi, '\n');
  s = s.replace(/<\/(p|div|li|tr|h[1-6]|section)>/gi, '\n');
  s = s.replace(/<li[^>]*>/gi, '• ');
  s = s.replace(/<[^>]+>/g, ' ');
  s = decodeEntities(s);
  s = s.replace(/\u00a0/g, ' ');
  // Normalise whitespace per line, keep paragraph structure.
  s = s
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n');
  s = s.replace(/\n{3,}/g, '\n\n');
  return s.trim();
}

export function clean(v: unknown, max = 400): string {
  if (v == null) return '';
  let s = String(v);
  if (/<[a-z][\s\S]*>/i.test(s)) s = stripHtml(s);
  s = decodeEntities(s).replace(/\s+/g, ' ').trim();
  return s.slice(0, max);
}

/**
 * Fold accents to their ASCII base instead of deleting them.
 *
 * "München" must become "munchen", not "m nchen" — otherwise a German city and
 * its English spelling never match, and the same job groups into two rows.
 */
function fold(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ß/g, 'ss')
    .replace(/[øØ]/g, 'o')
    .replace(/[łŁ]/g, 'l')
    .replace(/[đĐ]/g, 'd')
    .replace(/[æÆ]/g, 'ae')
    .replace(/[œŒ]/g, 'oe')
    .replace(/ı/g, 'i');
}

const NOISE_TITLE = [
  /\b(m|w|d|f|x|h)\s*\/\s*(m|w|d|f|x|h)(\s*\/\s*(m|w|d|f|x|h))?\b/gi,
  /\b(all genders|any gender|diverse|gn)\b/gi,
  /\b(remote|hybrid|on-?site|onsite)\b/gi,
  /\((?:fully\s+)?remote\)/gi,
  /\b(full[- ]?time|part[- ]?time|contract|permanent|internship)\b/gi,
  /[-–—|,]+\s*$/g,
  /\s{2,}/g,
];

export function normTitle(title: string): string {
  let t = fold(clean(title, 200).toLowerCase());
  for (const re of NOISE_TITLE) t = t.replace(re, ' ');
  // "(EU)", "(US)", "(EMEA)" are scope labels, not part of the role name.
  t = t.replace(/\(\s*(eu|us|usa|uk|emea|apac|latam|worldwide|global|anywhere)\s*\)/gi, ' ');
  // p{L} keeps non-Latin titles: stripping CJK to nothing made nine distinct
  // Chinese postings share one fingerprint.
  return t.replace(/[^\p{L}\p{N}+#.\s]/gu, ' ').replace(/\s+/g, ' ').trim();
}

const LEGAL_SUFFIX =
  /\b(inc|inc\.|incorporated|llc|l\.l\.c|ltd|ltd\.|limited|gmbh|ag|sa|s\.a|sas|sarl|bv|b\.v|nv|oy|ab|as|a\/s|aps|spa|s\.p\.a|plc|pte|pty|kk|kg|ug|srl|s\.r\.l|corp|corp\.|corporation|co|co\.|group|holdings|technologies|technology|labs|studio|studios)\b\.?/gi;

export function normCompany(company: string): string {
  let c = fold(clean(company, 160).toLowerCase());
  c = c.replace(/[®™©]/g, '');
  c = c.replace(LEGAL_SUFFIX, ' ');
  c = c.replace(/[^\p{L}\p{N}\s]/gu, ' ');
  c = c.replace(/\s+/g, ' ').trim();
  // "the foo company" → "foo"
  c = c.replace(/^the\s+/, '');
  return c;
}

export function normLocation(loc: string): string {
  let l = fold(clean(loc, 160).toLowerCase());
  if (/^(anywhere|worldwide|global|remote.*)$/.test(l)) return 'remote';
  l = l.replace(/\(remote\)|remote|hybrid|on-?site|onsite/gi, ' ');
  l = l.replace(/[^\p{L}\p{N},\s]/gu, ' ');
  const first = l.split(',')[0];
  return (first || l).replace(/\s+/g, ' ').trim();
}

const TRACKING = /^(utm_[a-z]+|gh_src|lever-[a-z]+|source|ref|referrer|src|fbclid|gclid|msclkid|mc_cid|mc_eid|trk|tracking|_hsenc|_hsmi)$/i;

export function canonicalUrl(input: string): string {
  try {
    const u = new URL(input, 'https://example.invalid');
    u.hash = '';
    u.hostname = u.hostname.toLowerCase().replace(/^www\./, '');
    const keep: [string, string][] = [];
    u.searchParams.forEach((v, k) => {
      if (!TRACKING.test(k)) keep.push([k, v]);
    });
    keep.sort(([a], [b]) => (a < b ? -1 : 1));
    u.search = keep.length ? `?${new URLSearchParams(keep).toString()}` : '';
    if (u.pathname !== '/') u.pathname = u.pathname.replace(/\/+$/, '');
    return u.toString();
  } catch {
    return String(input || '').trim();
  }
}

/**
 * A source's pay as a yearly figure, using the period the source names. An
 * unnamed period is left as written.
 */
export function yearlyPay(min: unknown, max: unknown, period: unknown) {
  const p = String(period || '').toLowerCase();
  const factor = p.includes('hour') ? 2080 : p.includes('day') ? 220 : p.includes('week') ? 52 : p.includes('month') ? 12 : 1;
  const one = (v: unknown) => (Number(v) > 0 ? Math.round(Number(v) * factor) : null);
  const salaryMin = one(min);
  const salaryMax = one(max);
  return { salaryMin, salaryMax, payStated: !!(salaryMin || salaryMax) };
}

/**
 * Whether two places can be the same opening: one board says the city, another
 * only "Remote" or nothing at all.
 */
export function samePlace(a: string, b: string): boolean {
  const x = normLocation(a || '');
  const y = normLocation(b || '');
  return x === y || !x || !y || x === 'remote' || y === 'remote';
}

/** The identity of a posting, independent of which board carried it. */
export function fingerprint(company: string, title: string, location: string): string {
  const key = `${normCompany(company)}|${normTitle(title)}|${normLocation(location || '')}`;
  return digest('sha1', key, 'hex');
}

export function descriptionHash(text: string): string {
  return digest('sha1', (text || '').slice(0, 20000), 'hex');
}

/** 64-bit simhash over word trigrams — near-duplicate detection across retitles. */
export function simhash(text: string): string {
  const words = (text || '')
    .toLowerCase()
    .replace(/[^a-z0-9+#\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const bits = new Array(64).fill(0);
  // `crypto.hash` is a one-shot call: no hash object per gram. A 4 KB posting
  // makes ~1800 of them, and this was 15 ms of pure CPU on every row the sweep
  // touched. Same md5, same output, a fraction of the cost.
  const feed = (gram: string) => {
    const h = digest('md5', gram, 'buffer') as Buffer;
    for (let b = 0; b < 64; b++) {
      const byte = h[b >> 3];
      const on = (byte >> (7 - (b % 8))) & 1;
      bits[b] += on ? 1 : -1;
    }
  };
  for (let i = 0; i < words.length; i++) {
    feed(words[i]);
    if (i + 1 < words.length) feed(words[i] + ' ' + words[i + 1]);
    if (i + 2 < words.length) feed(words[i] + ' ' + words[i + 1] + ' ' + words[i + 2]);
  }
  let out = '';
  for (let i = 0; i < 16; i++) {
    let nib = 0;
    for (let j = 0; j < 4; j++) nib = (nib << 1) | (bits[i * 4 + j] > 0 ? 1 : 0);
    out += nib.toString(16);
  }
  return out;
}

export function hamming(a: string, b: string): number {
  if (!a || !b || a.length !== b.length) return 64;
  let d = 0;
  for (let i = 0; i < a.length; i++) {
    let x = parseInt(a[i], 16) ^ parseInt(b[i], 16);
    while (x) {
      d += x & 1;
      x >>= 1;
    }
  }
  return d;
}

const REMOTE_RE = /\b(remote|fully remote|remote-first|work from home|wfh|anywhere|distributed team|telecommute)\b/i;
const ONSITE_RE = /\b(on-?site only|in-office only|no remote|not a remote|office-based only)\b/i;
const STRONG_REMOTE_RE =
  /\b(fully remote|100% remote|remote[- ]first|remote[- ]only|fully distributed|work from anywhere|remote position|remote role)\b/i;
const NO_REMOTE_RE = /\b(no remote|not remote|remote work is not|remote is not|keine remote|hybrid|on-?site)\b/i;

export function detectRemote(location: string, text = '', flags: unknown[] = []): boolean {
  if (flags.some((f) => String(f).toLowerCase().includes('remote'))) return true;
  const loc = (location || '').toLowerCase();
  if (ONSITE_RE.test(loc)) return false;
  if (REMOTE_RE.test(loc)) return true;
  if (/\bhybrid\b/i.test(loc)) return false;
  // A body that states it plainly beats a bare city name; a hedged mention or
  // an explicit refusal does not.
  const body = (text || '').slice(0, 2000);
  if (NO_REMOTE_RE.test(body)) return false;
  if (STRONG_REMOTE_RE.test(body)) return true;
  if (!loc) return REMOTE_RE.test(body);
  return false;
}

const COUNTRY_HINTS: [RegExp, string][] = [
  [/\b(germany|deutschland|berlin|munich|münchen|hamburg|cologne|köln|frankfurt|stuttgart|düsseldorf|leipzig|dresden)\b/i, 'DE'],
  [/\b(united kingdom|uk|england|london|manchester|edinburgh|scotland|wales|bristol|leeds)\b/i, 'GB'],
  [/\b(united states|usa|u\.s\.|new york|san francisco|seattle|austin|boston|chicago|los angeles|denver|atlanta)\b/i, 'US'],
  [/\b(france|paris|lyon|toulouse|nantes|marseille)\b/i, 'FR'],
  [/\b(netherlands|amsterdam|rotterdam|utrecht|eindhoven|the hague)\b/i, 'NL'],
  [/\b(spain|madrid|barcelona|valencia|seville|lisbon|portugal)\b/i, 'ES'],
  [/\b(italy|milan|milano|rome|roma|turin|torino)\b/i, 'IT'],
  [/\b(poland|warsaw|krakow|kraków|wroclaw|wrocław|gdansk|gdańsk)\b/i, 'PL'],
  [/\b(switzerland|zurich|zürich|geneva|basel|lausanne)\b/i, 'CH'],
  [/\b(austria|vienna|wien|graz|linz)\b/i, 'AT'],
  [/\b(sweden|stockholm|gothenburg|malmö|malmo)\b/i, 'SE'],
  [/\b(denmark|copenhagen|aarhus)\b/i, 'DK'],
  [/\b(norway|oslo|bergen)\b/i, 'NO'],
  [/\b(finland|helsinki|espoo)\b/i, 'FI'],
  [/\b(ireland|dublin|cork|galway)\b/i, 'IE'],
  [/\b(belgium|brussels|bruxelles|antwerp|ghent)\b/i, 'BE'],
  [/\b(czech|prague|praha|brno)\b/i, 'CZ'],
  [/\b(romania|bucharest|cluj|timisoara)\b/i, 'RO'],
  [/\b(bulgaria|sofia|plovdiv)\b/i, 'BG'],
  [/\b(greece|athens|thessaloniki)\b/i, 'GR'],
  [/\b(turkey|türkiye|istanbul|ankara|izmir)\b/i, 'TR'],
  [/\b(canada|toronto|vancouver|montreal|ottawa|calgary)\b/i, 'CA'],
  [/\b(australia|sydney|melbourne|brisbane|perth)\b/i, 'AU'],
  [/\b(india|bangalore|bengaluru|hyderabad|pune|mumbai|delhi|noida|gurgaon|chennai)\b/i, 'IN'],
  [/\b(uae|dubai|abu dhabi|united arab emirates)\b/i, 'AE'],
  [/\b(saudi|riyadh|jeddah|ksa)\b/i, 'SA'],
  [/\b(qatar|doha)\b/i, 'QA'],
  [/\b(egypt|cairo|alexandria)\b/i, 'EG'],
  [/\b(morocco|casablanca|rabat|marrakech)\b/i, 'MA'],
  [/\b(tunisia|tunis)\b/i, 'TN'],
  [/\b(algeria|algiers|alger|oran|annaba|constantine)\b/i, 'DZ'],
  [/\b(singapore)\b/i, 'SG'],
  [/\b(japan|tokyo|osaka)\b/i, 'JP'],
  [/\b(south korea|seoul)\b/i, 'KR'],
  [/\b(brazil|são paulo|sao paulo|rio de janeiro)\b/i, 'BR'],
  [/\b(mexico|mexico city|guadalajara|monterrey)\b/i, 'MX'],
  [/\b(argentina|buenos aires)\b/i, 'AR'],
  [/\b(south africa|cape town|johannesburg)\b/i, 'ZA'],
  [/\b(nigeria|lagos|abuja)\b/i, 'NG'],
  [/\b(kenya|nairobi)\b/i, 'KE'],
  [/\b(israel|tel aviv)\b/i, 'IL'],
];

function escapeRe(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function countryFromLocation(location: string): string | null {
  const loc = clean(location, 200);
  if (!loc) return null;
  if (/^(remote|anywhere|worldwide|global|hybrid)$/i.test(loc)) return null;

  // Canada first: "Vancouver, BC" and "Toronto, ON" end in a two-letter code
  // that would otherwise be read as a US state.
  if (CANADA_RE.test(loc)) return 'CA';

  // "US", "USA", "United States", "Remote (U.S.)" — bare "US" must be in
  // capitals, because "join us" is not a country.
  if (/\bunited states\b/i.test(loc)) return 'US';
  if (/(?:^|[^A-Za-z])U\.?S\.?A?(?:[^A-Za-z]|$)/.test(loc)) return 'US';

  // A full country name is the most reliable signal there is.
  for (const c of COUNTRIES) {
    if (new RegExp(`\\b${escapeRe(c.name)}\\b`, 'i').test(loc)) return c.code;
  }

  // Country and city names beat a bare code: "Buenos Aires, AR" is Argentina,
  // not Arkansas, and "tunisia, tn" is Tunisia, not Tennessee.
  for (const [re, code] of COUNTRY_HINTS) if (re.test(loc)) return code;

  // "San Francisco, CA" is California. A trailing state code after a city name
  // was previously returned verbatim, which turned 223 San Francisco postings
  // into Canada and 441 New York postings into the country "NY".
  if (US_CITY_RE.test(loc)) return 'US';
  for (const token of loc.split(/[,;|/·•–—()]+/)) {
    const t = token.trim();
    if (/^[A-Z]{2}$/.test(t) && US_STATES.has(t)) return 'US';
    if (/^[A-Z]{2}$/.test(t) && CA_PROVINCES.has(t)) return 'CA';
  }

  // A real trailing ISO code, e.g. "Paris, FR" or "Berlin, DE".
  const tail = loc.split(',').map((s) => s.trim());
  const last = (tail[tail.length - 1] || '').toUpperCase();
  if (last === 'UK') return 'GB';
  if (/^[A-Z]{2}$/.test(last) && ISO_CODES.has(last)) return last;
  return null;
}

/**
 * Country for a whole posting, not just its location line.
 *
 * Boards write "Remote" in the location and put the truth in the title
 * ("... (U.S. Based, Remote Contractor)") or in the first paragraph ("must be
 * authorised to work in the United States"). Ignoring those left 1,800 rows
 * with no country at all, which is exactly what a country filter needs.
 */
export function countryFromJob(title: string, location: string, description: string): string | null {
  const fromLocation = countryFromLocation(location);
  if (fromLocation) return fromLocation;
  const fromTitle = countryFromLocation(title);
  if (fromTitle) return fromTitle;
  const text = `${title}
${(description || '').slice(0, 4000)}`;
  if (US_STRONG.test(text)) return 'US';
  if (UK_STRONG.test(text)) return 'GB';
  return null;
}

const US_STRONG =
  /(?:^|[.(s])(?:u.?s.?|usa|united states)[s-]{0,3}(?:based|only|remote|residents?|citizens?|persons?|work authori[sz]ation|time ?zones?)|based in (?:the )?(?:u.?s.?|usa|united states)|(?:located|reside|live) in (?:the )?(?:u.?s.?|united states)|(?:authori[sz]ed|eligible|permitted|right) to work in (?:the )?(?:u.?s.?|usa|united states)/i;
const UK_STRONG =
  /(?:^|[.(s])(?:uk|united kingdom)[s-]{0,3}(?:based|only|remote|residents?)|based in (?:the )?(?:uk|united kingdom)/i;

const CANADA_RE =
  /\b(canada|canadian|toronto|vancouver|montreal|ottawa|calgary|edmonton|winnipeg|halifax|victoria,? bc|british columbia|ontario|quebec|alberta|manitoba|saskatchewan|nova scotia|new brunswick|newfoundland)\b/i;

const US_CITY_RE = new RegExp(
  '\\b(' +
    [
      'san francisco', 'sf', 'palo alto', 'menlo park', 'mountain view', 'sunnyvale', 'san jose', 'oakland', 'berkeley',
      'san diego', 'santa monica', 'culver city', 'los angeles', 'irvine', 'sacramento',
      'seattle', 'bellevue', 'redmond', 'kirkland', 'tacoma', 'spokane',
      'new york', 'new york city', 'nyc', 'brooklyn', 'manhattan', 'queens', 'jersey city', 'newark', 'hoboken',
      'boston', 'cambridge', 'somerville', 'worcester', 'providence', 'hartford', 'stamford',
      'austin', 'dallas', 'houston', 'san antonio', 'plano', 'irving',
      'chicago', 'evanston', 'denver', 'boulder', 'colorado springs',
      'atlanta', 'miami', 'orlando', 'tampa', 'jacksonville', 'charlotte', 'raleigh', 'durham',
      'philadelphia', 'pittsburgh', 'washington', 'arlington', 'reston', 'mclean', 'baltimore', 'laurel', 'woodlawn',
      'nashville', 'memphis', 'minneapolis', 'saint paul', 'detroit', 'ann arbor', 'columbus', 'cincinnati', 'cleveland',
      'indianapolis', 'st. louis', 'saint louis', 'kansas city', 'new orleans', 'las vegas', 'phoenix', 'tempe', 'scottsdale',
      'salt lake city', 'honolulu', 'anchorage', 'boise', 'omaha', 'des moines', 'milwaukee', 'madison',
      'buffalo', 'rochester', 'albany', 'wilmington', 'richmond', 'norfolk', 'buffalo grove',
    ].join('|') +
    ')\\b',
  'i'
);

// All 50 states plus DC. DE (Germany) and IN (India) are left out on purpose:
// in postings they are almost always the country, not Delaware or Indiana.
const US_STATES = new Set(
  'AL AK AZ AR CA CO CT FL GA HI ID IL IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC PR'
    .split(' ')
    .filter((c) => c !== 'DE' && c !== 'IN')
);
const CA_PROVINCES = new Set(['BC', 'ON', 'QC', 'AB', 'NS', 'MB', 'SK', 'NB', 'NL', 'PE']);
const ISO_CODES = new Set(
  'AE AT AU BE BG BR CA CH CZ DE DK EG ES FI FR GB GR HR HU IE IL IN IT JP KE KR KW LT LU LV MA MX MY NG NL NO NZ OM PE PH PL PT QA RO RS SA SE SG SI SK TH TR TW UA US VN ZA'.split(
    ' '
  )
);

const SENIORITY: [RegExp, string][] = [
  [/\b(intern|internship|trainee|praktikum|working student|werkstudent)\b/i, 'intern'],
  [/\b(graduate|entry level|junior|jr\.?|absolvent)\b/i, 'junior'],
  [/\b(principal|staff|distinguished)\b/i, 'staff'],
  [/\b(lead|leader|leiter|leitung)\b/i, 'lead'],
  [/\b(head of|director|vp|vice president|chief|cto|ceo|cfo)\b/i, 'exec'],
  [/\b(senior|sr\.?|erfahren)\b/i, 'senior'],
];

export function detectSeniority(title: string): string | null {
  for (const [re, level] of SENIORITY) if (re.test(title)) return level;
  if (/\b(engineer|developer|designer|manager|analyst|scientist|specialist)\b/i.test(title)) return 'mid';
  return null;
}

const CURRENCY_MAP: Record<string, string> = {
  '€': 'EUR', $: 'USD', '£': 'GBP', '¥': 'JPY', '₹': 'INR', '₦': 'NGN',
  'CHF': 'CHF', 'SEK': 'SEK', 'NOK': 'NOK', 'DKK': 'DKK', 'PLN': 'PLN',
  'CZK': 'CZK', 'RON': 'RON', 'TRY': 'TRY', 'AED': 'AED', 'SAR': 'SAR',
  'CAD': 'CAD', 'AUD': 'AUD', 'SGD': 'SGD', 'BRL': 'BRL', 'MXN': 'MXN',
};

export function parseSalary(text: string): { min?: number; max?: number; currency?: string } {
  if (!text) return {};
  const snippet = String(text).replace(/\u00a0/g, ' ').slice(0, 6000);
  const currencyMatch = snippet.match(/[€$£¥₹₦]|\b(CHF|SEK|NOK|DKK|PLN|CZK|RON|TRY|AED|SAR|CAD|AUD|SGD|BRL|MXN|EUR|USD|GBP|INR)\b/);
  const currency = currencyMatch ? (CURRENCY_MAP[currencyMatch[0]] || currencyMatch[0]) : undefined;

  const toNumber = (raw: string): number | undefined => {
    let s = raw.replace(/[€$£\s]/g, '').toLowerCase();
    const k = s.endsWith('k');
    s = s.replace(/k$/, '');
    const thousandsDots = /^\d{1,3}(\.\d{3})+$/.test(s);
    if (thousandsDots) s = s.replace(/\./g, '');
    else if (/^\d+,\d{3}$/.test(s)) s = s.replace(',', '');
    else s = s.replace(',', '.');
    const n = Number.parseFloat(s);
    if (!Number.isFinite(n)) return undefined;
    // A trailing "k" is the only thing that turns 80 into 80,000. Bare small
    // numbers ("€400 gym contribution") stay small and get rejected below.
    return k ? Math.round(n * 1000) : Math.round(n);
  };

  // A number only counts as pay inside a sentence that is about pay. Parsing a
  // whole job ad at once lets "performance-based compensation" leak onto a gym
  // benefit three bullets later, so every check runs per segment.
  const CONTEXT = /(salary|compensation|remuneration|gehalt|verg[üu]tung|brutto|ote|\bpay\b|per year|p\.a\.|\/yr|\/year|yearly|annual pay|pay range|salary range|range of)/i;
  const plausible = (n?: number) => !!n && n >= 12_000 && n <= 900_000;

  const segments = snippet
    .split(/\n+|(?<=[.;!?•·])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 3 && s.length < 400);

  const rangeRe =
    /([€$£]?\s?\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{1,2})?\s?k?)\s*(?:-|–|—|\bto\b|\bbis\b)\s*([€$£]?\s?\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{1,2})?\s?k?)/gi;
  const singleRe =
    /([€$£]\s?\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{2})?|\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{2})?\s?(?:€|EUR|USD|GBP|CHF)|[1-9]\d{4}\s?(?:€|EUR|USD|GBP|CHF))/g;

  for (const seg of segments) {
    const aboutPay = CONTEXT.test(seg) || /[€$£]\s?\d/.test(seg);
    if (!aboutPay) continue;

    rangeRe.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = rangeRe.exec(seg))) {
      const a = toNumber(m[1]);
      const b = toNumber(m[2]);
      if (!plausible(a) || !plausible(b)) continue;
      const lo = Math.min(a!, b!);
      const hi = Math.max(a!, b!);
      if (hi / lo > 3) continue;
      return { min: lo, max: hi, currency };
    }

    singleRe.lastIndex = 0;
    while ((m = singleRe.exec(seg))) {
      const v = toNumber(m[1]);
      if (!plausible(v)) continue;
      return { min: v, max: v, currency };
    }
  }
  return { currency };
}

const EMPLOYMENT: [RegExp, string][] = [
  [/\b(intern|internship|praktikum|working student|werkstudent)\b/i, 'internship'],
  [/\b(freelance|freiberuflich|contractor|contract role)\b/i, 'contract'],
  [/\b(part[- ]?time|teilzeit)\b/i, 'part_time'],
  [/\b(contract|befristet|fixed[- ]term)\b/i, 'contract'],
  [/\b(full[- ]?time|vollzeit|permanent)\b/i, 'full_time'],
];

export function detectEmployment(text: string, given?: string): string | null {
  if (given) {
    const g = given.toLowerCase().replace(/\s+/g, '_');
    if (['full_time', 'part_time', 'contract', 'internship', 'temporary', 'freelance', 'volunteer'].includes(g)) return g;
    if (/intern/.test(g)) return 'internship';
    if (/part/.test(g)) return 'part_time';
    if (/contract|temporary/.test(g)) return 'contract';
    if (/full/.test(g)) return 'full_time';
  }
  for (const [re, v] of EMPLOYMENT) if (re.test(text || '')) return v;
  return null;
}

export function daysSince(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  return Math.max(0, Math.floor((Date.now() - t) / 864e5));
}

export function parseDate(v: unknown): string | null {
  if (!v) return null;
  if (typeof v === 'number') {
    const ms = v > 1e12 ? v : v > 1e9 ? v * 1000 : null;
    return ms ? new Date(ms).toISOString() : null;
  }
  const s = String(v).trim();
  if (!s) return null;
  if (/^\d{10}$/.test(s)) return new Date(Number(s) * 1000).toISOString();
  if (/^\d{13}$/.test(s)) return new Date(Number(s)).toISOString();
  const t = Date.parse(s);
  if (!Number.isNaN(t)) {
    // Reject absurd values (year 1970 or 2200).
    if (t < Date.parse('2000-01-01') || t > Date.now() + 400 * 864e5) return null;
    return new Date(t).toISOString();
  }
  return null;
}

/** 0–100 completeness, used to pick the best copy when two sources overlap. */
export function qualityScore(j: {
  description?: string;
  salary_min?: number | null;
  location?: string;
  apply_url?: string;
  posted_at?: string | null;
  employment_type?: string | null;
}): number {
  let q = 0;
  const d = (j.description || '').length;
  q += Math.min(45, Math.round((d / 2500) * 45));
  if (j.salary_min) q += 15;
  if (j.location) q += 10;
  if (j.apply_url) q += 10;
  if (j.posted_at) q += 10;
  if (j.employment_type) q += 10;
  return Math.min(100, q);
}
