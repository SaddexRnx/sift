/**
 * Public feeds. No token, no account — the breadth layer that catches small
 * companies which will never show up in an ATS sweep.
 *
 * These overlap each other heavily on purpose: overlap is what makes the
 * dedupe worth having, and what reveals which board is the real source.
 */
import { fetchJson, fetchText, parseFeed, mapLimit } from '../core/fetch.ts';
import { clean, decodeEntities, stripHtml } from '../core/normalize.ts';
import type { Provider } from './types.ts';
import type { JobInput } from '../core/upsert.ts';

export const arbeitnow: Provider = {
  id: 'arbeitnow',
  label: 'Arbeitnow',
  group: 'feed',
  needsToken: false,
  minGapMs: 250,
  async fetch({ limit }) {
    const out: any[] = [];
    const seen = new Set<string>();
    for (let page = 1; page <= 4 && out.length < limit; page++) {
      const data = await fetchJson(`https://www.arbeitnow.com/api/job-board-api?page=${page}`, { timeout: 30_000 });
      const rows = data?.data || [];
      if (!rows.length) break;
      for (const j of rows) {
        if (seen.has(j.slug)) continue;
        seen.add(j.slug);
        out.push(j);
      }
    }
    return out.slice(0, limit).map((j: any) => ({
      provider: 'arbeitnow',
      externalId: j.slug,
      title: clean(j.title, 200),
      company: clean(j.company_name, 160),
      location: clean(j.location, 160),
      url: j.url,
      description: stripHtml(j.description),
      postedAt: j.created_at ? new Date(j.created_at * 1000).toISOString() : null,
      employmentType: Array.isArray(j.job_types) ? j.job_types[0] : null,
      remote: j.remote === true,
    }));
  },
};

export const jobicy: Provider = {
  id: 'jobicy',
  label: 'Jobicy',
  group: 'feed',
  needsToken: false,
  async fetch({ limit }) {
    const budget = Math.min(limit, 2000);
    const out: any[] = [];
    const seen = new Set<string>();
    let cursor: string | null = null;
    for (let page = 0; page < 20 && out.length < budget; page++) {
      const url = cursor
        ? `https://jobicy.com/api/jobs?count=100&cursor=${encodeURIComponent(cursor)}`
        : 'https://jobicy.com/api/jobs?count=100';
      const data = await fetchJson(url, { timeout: 30_000 });
      const rows = data?.jobs || [];
      if (!rows.length) break;
      for (const j of rows) {
        const key = String(j.id);
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(j);
      }
      cursor = data?.nextCursor || null;
      if (!cursor || data?.hasMore === false) break;
    }
    return out.slice(0, budget).map((j: any) => ({
      provider: 'jobicy',
      externalId: String(j.id),
      title: clean(j.jobTitle, 200),
      company: clean(j.companyName, 160),
      location: clean(j.jobGeo, 160),
      url: j.url,
      description: stripHtml(j.jobDescription),
      postedAt: j.pubDate,
      employmentType: Array.isArray(j.jobType) ? j.jobType[0] : j.jobType || null,
      department: Array.isArray(j.jobIndustry) ? j.jobIndustry[0] : j.jobIndustry || null,
      remote: true,
      salaryMin: j.salaryMin ? Number(j.salaryMin) : null,
      salaryMax: j.salaryMax ? Number(j.salaryMax) : null,
      currency: j.salaryCurrency || null,
    }));
  },
};

export const remotive: Provider = {
  id: 'remotive',
  label: 'Remotive',
  group: 'feed',
  needsToken: false,
  async fetch({ limit }) {
    const data = await fetchJson(`https://remotive.com/api/remote-jobs?limit=${Math.min(limit, 200)}`, {
      timeout: 30_000,
    });
    return (data?.jobs || []).slice(0, limit).map((j: any) => ({
      provider: 'remotive',
      externalId: String(j.id),
      title: clean(j.title, 200),
      company: clean(j.company_name, 160),
      location: clean(j.candidate_required_location || 'Remote', 160),
      url: j.url,
      description: stripHtml(j.description),
      postedAt: j.publication_date,
      employmentType: j.job_type || null,
      department: j.category || null,
      remote: true,
    }));
  },
};

export const himalayas: Provider = {
  id: 'himalayas',
  label: 'Himalayas',
  group: 'feed',
  needsToken: false,
  async fetch({ limit }) {
    // The API caps a page at 20 and rate-limits deep offsets. Keep a fresh head
    // and rotate a smaller window through the archive with a real gap.
    const budget = Math.min(limit, 500);
    const pageSize = 20;
    const pages = Math.ceil(budget / pageSize);
    const head = Math.min(pages, 5);
    const out: any[] = [];
    const seen = new Set<string>();
    let total = 0;
    for (let p = 0; p < head; p++) {
      const data = await fetchJson(`https://himalayas.app/jobs/api?limit=${pageSize}&offset=${p * pageSize}`, { timeout: 30_000, minGapMs: 900 });
      total = Number(data?.totalCount) || total;
      for (const j of data?.jobs || []) {
        const key = String(j.guid || j.applicationLink || j.title);
        if (!seen.has(key)) { seen.add(key); out.push(j); }
      }
      if ((data?.jobs || []).length < pageSize) break;
    }
    const rest = pages - head;
    if (rest > 0 && total > pageSize) {
      const totalPages = Math.ceil(total / pageSize);
      const rotate = Math.floor(Date.now() / (6 * 60 * 60_000)) % totalPages;
      for (let i = 0; i < rest; i++) {
        const offset = ((rotate + i) % totalPages) * pageSize;
        try {
          const data = await fetchJson(`https://himalayas.app/jobs/api?limit=${pageSize}&offset=${offset}`, { timeout: 30_000, minGapMs: 900 });
          for (const j of data?.jobs || []) {
            const key = String(j.guid || j.applicationLink || j.title);
            if (!seen.has(key)) { seen.add(key); out.push(j); }
          }
        } catch {
          break;
        }
      }
    }
    return out.slice(0, budget).map((j: any) => ({
      provider: 'himalayas',
      externalId: String(j.guid || j.id || j.applicationLink),
      title: clean(j.title, 200),
      company: clean(j.companyName, 160),
      location: clean((j.locationRestrictions || []).join(', ') || 'Remote', 160),
      url: j.applicationLink || j.guid,
      applyUrl: j.applicationLink,
      description: stripHtml(j.description),
      postedAt: j.pubDate ? new Date(Number(j.pubDate) * 1000).toISOString() : null,
      employmentType: j.employmentType || null,
      remote: true,
      salaryMin: j.minSalary ? Number(j.minSalary) : null,
      salaryMax: j.maxSalary ? Number(j.maxSalary) : null,
      currency: j.salaryCurrency || null,
    }));
  },
};

export const workingnomads: Provider = {
  id: 'workingnomads',
  label: 'Working Nomads',
  group: 'feed',
  needsToken: false,
  async fetch({ limit }) {
    const data = await fetchJson('https://www.workingnomads.com/api/exposed_jobs/', { timeout: 30_000 });
    return (Array.isArray(data) ? data : []).slice(0, limit).map((j: any) => ({
      provider: 'workingnomads',
      externalId: String(j.url),
      title: clean(j.title, 200),
      company: clean(j.company_name, 160),
      location: clean(j.location || 'Remote', 160),
      url: j.url,
      description: stripHtml(j.description),
      postedAt: j.pub_date,
      department: j.category_name || null,
      remote: true,
    }));
  },
};

export const remoteok: Provider = {
  id: 'remoteok',
  label: 'Remote OK',
  group: 'feed',
  needsToken: false,
  async fetch({ limit }) {
    const data = await fetchJson('https://remoteok.com/api', { timeout: 30_000 });
    const rows = Array.isArray(data) ? data.filter((j: any) => j?.id && j?.position) : [];
    return rows.slice(0, limit).map((j: any) => ({
      provider: 'remoteok',
      externalId: String(j.id),
      title: clean(j.position, 200),
      company: clean(j.company, 160),
      location: clean(j.location || 'Remote', 160),
      url: j.url || `https://remoteok.com/remote-jobs/${j.slug}`,
      applyUrl: j.apply_url || j.url,
      description: stripHtml(j.description),
      postedAt: j.date,
      remote: true,
      salaryMin: j.salary_min ? Number(j.salary_min) : null,
      salaryMax: j.salary_max ? Number(j.salary_max) : null,
      currency: 'USD',
    }));
  },
};

export const weworkremotely: Provider = {
  id: 'weworkremotely',
  label: 'We Work Remotely',
  group: 'feed',
  needsToken: false,
  minGapMs: 300,
  async fetch({ limit }) {
    const categories = [
      'remote-programming-jobs',
      'remote-design-jobs',
      'remote-product-jobs',
      'remote-marketing-jobs',
      'remote-customer-support-jobs',
      'remote-sales-jobs',
    ];
    const items: Array<{ cat: string; item: ReturnType<typeof parseFeed>[number] }> = [];
    for (const cat of categories) {
      if (items.length >= limit) break;
      try {
        const xml = await fetchText(`https://weworkremotely.com/categories/${cat}.rss`, {
          accept: 'application/rss+xml, text/xml',
          timeout: 25_000,
        });
        for (const item of parseFeed(xml)) items.push({ cat, item });
      } catch {
        /* a dead category should not kill the provider */
      }
    }
    return items.slice(0, limit).map(({ cat, item }) => {
      const rawTitle = decodeEntities(item.title);
      const m = rawTitle.match(/^(.+?):\s*(.+)$/);
      const company = clean(m ? m[1] : '', 160) || 'We Work Remotely';
      const title = clean(m ? m[2] : rawTitle, 200);
      return {
        provider: 'weworkremotely',
        externalId: item.link,
        title,
        company,
        location: clean((item.description.match(/Region:\s*([^\n<]+)/i) || [])[1] || 'Remote', 160),
        url: item.link,
        description: stripHtml(item.description),
        postedAt: item.date,
        department: cat.replace('remote-', '').replace('-jobs', ''),
        remote: true,
      };
    });
  },
};

export const jobspresso: Provider = {
  id: 'jobspresso',
  label: 'Jobspresso',
  group: 'feed',
  needsToken: false,
  async fetch({ limit }) {
    const xml = await fetchText('https://jobspresso.co/?feed=job_feed', {
      accept: 'application/rss+xml, text/xml',
      timeout: 25_000,
    });
    return parseFeed(xml)
      .slice(0, limit)
      .map((item, i) => ({
        provider: 'jobspresso',
        externalId: item.link || `jobspresso-${i}`,
        title: clean(decodeEntities(item.title), 200),
        company: clean((item.description.match(/Company:\s*([^<\n]+)/i) || [])[1] || 'Unknown', 160),
        location: clean((item.description.match(/Location:\s*([^<\n]+)/i) || [])[1] || 'Remote', 160),
        url: item.link,
        description: stripHtml(item.description),
        postedAt: item.date,
        remote: true,
      }));
  },
};

/**
 * Hacker News "Who is hiring?" — the best single source of early-stage roles
 * that never reach an ATS. The comment format is free-form, so the parse is
 * deliberately conservative: a company name from the first segment and the
 * full text kept as the description.
 */
export const hackernews: Provider = {
  id: 'hn',
  label: 'HN Who is hiring',
  group: 'feed',
  needsToken: false,
  async fetch({ limit }) {
    const search = await fetchJson(
      'https://hn.algolia.com/api/v1/search?query=%22Ask%20HN%3A%20Who%20is%20hiring%3F%22&tags=story&hitsPerPage=5',
      { timeout: 20_000 }
    );
    const story = (search?.hits || []).find((h: any) => /who is hiring/i.test(h.title));
    if (!story) return [];
    const thread = await fetchJson(`https://hn.algolia.com/api/v1/items/${story.objectID}`, { timeout: 30_000 });
    const comments = (thread?.children || []).filter((c: any) => c.text && !c.deleted);
    return comments.slice(0, limit).map((c: any) => {
      const text = stripHtml(c.text);
      const firstLine = text.split('\n')[0] || '';
      const segs = firstLine.split('|').map((s) => s.trim());
      const company = clean(segs[0] || '', 160) || 'HN';
      const role = clean(segs[1] || '', 200) || 'Role in HN thread';
      const location = clean(segs.find((s) => /remote|onsite|hybrid|,\s*[A-Z]{2}|europe|usa|berlin|london/i.test(s)) || '', 160);
      return {
        provider: 'hn',
        externalId: String(c.id),
        title: role,
        company,
        location,
        url: `https://news.ycombinator.com/item?id=${c.id}`,
        description: text,
        postedAt: c.created_at,
        remote: /remote/i.test(firstLine),
      };
    });
  },
};

/** EU tech boards that still publish an open feed. */
export const euStartups: Provider = {
  id: 'berlinstartupjobs',
  label: 'Berlin Startup Jobs',
  group: 'feed',
  needsToken: false,
  async fetch({ limit }) {
    const xml = await fetchText('https://berlinstartupjobs.com/feed/', {
      accept: 'application/rss+xml, text/xml',
      timeout: 25_000,
    });
    return parseFeed(xml)
      .slice(0, limit)
      .map((item, i) => ({
        provider: 'berlinstartupjobs',
        externalId: item.link || `bsj-${i}`,
        title: clean(decodeEntities(item.title), 200),
        company: clean((item.title.match(/at\s+(.+)$/i) || [])[1] || 'Berlin Startup', 160),
        location: 'Berlin, Germany',
        url: item.link,
        description: stripHtml(item.description),
        postedAt: item.date,
      }));
  },
};

export const themuse: Provider = {
  id: 'themuse',
  label: 'The Muse',
  group: 'feed',
  needsToken: false,
  minGapMs: 300,
  // Their public jobs API started answering 403/404 in 2026. Keeping the
  // adapter means the day it comes back, one flag turns it on again.
  disabled: true,
  note: 'The Muse retired its public jobs API (403/404); left disabled.',
  async fetch({ limit }) {
    const out: any[] = [];
    for (let page = 1; page <= 5 && out.length < limit; page++) {
      const data = await fetchJson(`https://www.themuse.com/api/public/jobs?page=${page}&descending=true`, { timeout: 30_000 });
      const rows = data?.results || [];
      if (!rows.length) break;
      out.push(...rows);
    }
    return out
      .slice(0, limit)
      .map((j: any) => {
        const locations = (j.locations || []).map((l: any) => l.name).filter(Boolean);
        const remote = /remote|flexible/i.test(locations.join(' '));
        return {
          provider: 'themuse',
          externalId: String(j.id),
          title: clean(j.name, 200),
          company: clean(j.company?.name || 'Unknown', 160),
          location: clean(locations.join(' · '), 160),
          url: j.refs?.landing_page || '',
          description: stripHtml(j.contents || ''),
          postedAt: j.publication_date || null,
          department: (j.categories || [])[0]?.name || null,
          employmentType: j.type || null,
          remote,
        };
      })
      .filter((j: any) => j.url);
  },
};

export const remotejobs: Provider = {
  id: 'remotejobs',
  label: 'RemoteJobs.org',
  group: 'feed',
  needsToken: false,
  minGapMs: 250,
  async fetch({ limit }) {
    // A fresh head every sweep, plus a rotating window through the archive.
    // Without the window, offset pagination would only ever see the newest 2k.
    const budget = Math.min(limit, 2000);
    const pageSize = 50;
    const pages = Math.ceil(budget / pageSize);
    const head = Math.min(pages, 10);
    const first = await fetchJson(`https://remotejobs.org/api/v1/jobs?limit=${pageSize}&offset=0`, { timeout: 30_000 });
    const total = Number(first?.pagination?.total) || 0;
    const byId = new Map<string, any>();
    for (const j of first?.data || []) byId.set(String(j.id), j);
    for (let p = 1; p < head; p++) {
      const data = await fetchJson(`https://remotejobs.org/api/v1/jobs?limit=${pageSize}&offset=${p * pageSize}`, { timeout: 30_000 });
      for (const j of data?.data || []) byId.set(String(j.id), j);
    }
    const rest = pages - head;
    if (rest > 0 && total > pageSize) {
      const totalPages = Math.ceil(total / pageSize);
      const rotate = Math.floor(Date.now() / (6 * 60 * 60_000)) % totalPages;
      for (let i = 0; i < rest; i++) {
        const offset = ((rotate + i) % totalPages) * pageSize;
        const data = await fetchJson(`https://remotejobs.org/api/v1/jobs?limit=${pageSize}&offset=${offset}`, { timeout: 30_000 });
        for (const j of data?.data || []) byId.set(String(j.id), j);
      }
    }
    return [...byId.values()].slice(0, budget).map((j: any) => ({
      provider: 'remotejobs',
      externalId: String(j.id),
      title: clean(j.title, 200),
      company: clean(j.company?.name, 160),
      location: clean(j.location || 'Remote', 160),
      url: j.url,
      applyUrl: j.apply_url || j.url,
      description: stripHtml(j.description),
      postedAt: j.posted_at,
      employmentType: Array.isArray(j.employment_types) ? j.employment_types[0] : j.type || null,
      department: clean(j.category?.name, 120) || null,
      remote: j.location_normalization?.work_arrangement === 'remote' || /remote/i.test(j.location || ''),
      salaryMin: j.salary_min ? Number(j.salary_min) : null,
      salaryMax: j.salary_max ? Number(j.salary_max) : null,
      currency: j.salary_currency || null,
    }));
  },
};

export const yubhub: Provider = {
  id: 'yubhub',
  label: 'YubHub',
  group: 'feed',
  needsToken: false,
  minGapMs: 200,
  async fetch({ limit }) {
    // Each facet feed carries 100 schema.org JobPosting records. Sixteen facets
    // give useful breadth without pretending the feed is a full firehose.
    const facets = [
      'engineering', 'data-science', 'product-management', 'design',
      'marketing', 'sales', 'finance', 'operations', 'human-resources',
      'legal', 'healthcare', 'education', 'customer-service',
      'hospitality', 'retail', 'manufacturing', 'it',
    ];
    const budget = Math.min(limit, 2000);
    const byId = new Map<string, any>();
    for (const facet of facets) {
      if (byId.size >= budget) break;
      try {
        const data = await fetchJson(`https://feeds.yubhub.co/facet/category/${facet}.json`, { timeout: 30_000 });
        for (const j of data?.jobs || []) {
          const key = String(j.identifier?.value || j.url || j.title);
          if (!byId.has(key)) byId.set(key, j);
        }
      } catch {
        /* an empty facet is not a failed provider */
      }
    }
    return [...byId.values()].slice(0, budget).map((j: any) => {
      const address = (Array.isArray(j.jobLocation) ? j.jobLocation[0] : j.jobLocation)?.address || {};
      const place = [address.addressLocality, address.addressRegion, address.addressCountry].filter(Boolean).join(', ');
      const pay = j.baseSalary?.value || {};
      const arrangement = String(j['x-work-arrangement'] || '').toLowerCase();
      return {
        provider: 'yubhub',
        externalId: String(j.identifier?.value || j.url || j.title),
        title: clean(j.title, 200),
        company: clean(j.hiringOrganization?.name || 'YubHub', 160),
        location: clean(place || 'Remote', 160),
        url: j.url || j['x-apply-url'],
        applyUrl: j['x-apply-url'] || j.url,
        description: stripHtml(j.description),
        postedAt: j.datePosted || null,
        employmentType: Array.isArray(j.employmentType) ? j.employmentType[0] : j.employmentType || null,
        department: typeof j.occupationalCategory === 'string' ? clean(j.occupationalCategory, 120) : null,
        remote: arrangement === 'remote',
        salaryMin: pay.minValue ? Number(pay.minValue) : null,
        salaryMax: pay.maxValue ? Number(pay.maxValue) : null,
        currency: j.baseSalary?.currency || null,
      };
    });
  },
};


export function mapWordpressItem(item: ReturnType<typeof parseFeed>[number]): JobInput {
  return {
    provider: 'wordpressjobs',
    externalId: item.link,
    title: clean(decodeEntities(item.title), 200),
    company: clean(item.author, 160) || 'WordPress Jobs',
    location: 'Remote',
    url: item.link,
    description: stripHtml(item.description),
    postedAt: item.date || null,
    employmentType: 'Full-time',
    remote: true,
  };
}

export const wordpressjobs: Provider = {
  id: 'wordpressjobs',
  label: 'WordPress Jobs',
  group: 'feed',
  needsToken: false,
  minGapMs: 300,
  async fetch({ limit }) {
    const xml = await fetchText('https://jobs.wordpress.net/feed/', {
      accept: 'application/rss+xml, text/xml',
      timeout: 25_000,
    });
    return parseFeed(xml)
      .slice(0, Math.min(limit, 200))
      .map(mapWordpressItem);
  },
};

export const FEED_PROVIDERS: Provider[] = [
  themuse,
  arbeitnow,
  jobicy,
  remotive,
  himalayas,
  workingnomads,
  remoteok,
  weworkremotely,
  jobspresso,
  hackernews,
  euStartups,
  remotejobs,
  yubhub,
  wordpressjobs,
];
