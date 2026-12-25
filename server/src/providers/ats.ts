/**
 * ATS adapters. These are the durable half of job discovery: the employer's
 * own board, served as JSON, no login, no captcha, no aggregator lag.
 *
 * Every adapter maps one vendor shape into `JobInput`. Nothing else in the
 * codebase knows what a Greenhouse response looks like.
 */
import { fetchJson, fetchJsonPost, fetchText, parseFeed, mapLimit } from '../core/fetch.ts';
import { clean, countryFromLocation, decodeEntities, stripHtml, parseDate, yearlyPay } from '../core/normalize.ts';
import type { Provider, ProviderCtx, Company } from './types.ts';

function companyName(c: Company | undefined, fallback: string): string {
  return c?.name?.trim() || fallback;
}

// ─── Greenhouse ─────────────────────────────────────────────────────────────

/**
 * The yearly range for the posting's own country, else the first one. Hourly
 * figures are left out: shown as a salary they would be badly wrong.
 */
export function greenhousePay(ranges: any, location: string) {
  const yearly = (Array.isArray(ranges) ? ranges : []).filter(
    (r: any) => Number(r?.min_cents) >= 1_200_000 && Number(r?.max_cents || r?.min_cents) <= 90_000_000
  );
  if (!yearly.length) return {};
  const code = countryFromLocation(location);
  const names = code
    ? [new Intl.DisplayNames(['en'], { type: 'region' }).of(code), code === 'US' ? 'U.S.' : code === 'GB' ? 'UK' : '']
    : [];
  const local = yearly.find((r: any) => names.some((n) => n && String(r.title || '').toLowerCase().includes(n.toLowerCase())));
  const range = local || yearly[0];
  return {
    salaryMin: Math.round(range.min_cents / 100),
    salaryMax: Math.round((range.max_cents || range.min_cents) / 100),
    currency: range.currency_type || null,
    payStated: true,
  };
}

export const greenhouse: Provider = {
  id: 'greenhouse',
  label: 'Greenhouse',
  group: 'ats',
  needsToken: true,
  minGapMs: 150,
  async fetch({ company, limit }: ProviderCtx) {
    const token = company!.token;
    // `content=true` inlines the body, which is what makes scoring worthwhile.
    // Very large boards fall back to a list-only read so memory stays bounded.
    let data: any;
    try {
      data = await fetchJson(
        `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(token)}/jobs?content=true&pay_transparency=true`,
        { timeout: 45_000 }
      );
    } catch {
      data = await fetchJson(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(token)}/jobs`);
    }
    const jobs = (data?.jobs || []).slice(0, limit);
    return jobs.map((j: any) => ({
      provider: 'greenhouse',
      externalId: String(j.id),
      title: clean(j.title, 200),
      company: companyName(company, token),
      location: clean(j.location?.name || j.offices?.[0]?.name || '', 160),
      url: j.absolute_url || `https://boards.greenhouse.io/${token}/jobs/${j.id}`,
      applyUrl: j.absolute_url,
      description: decodeEntities(String(j.content || '')),
      ...greenhousePay(j.pay_input_ranges, j.location?.name || ''),
      // updated_at moves on every edit, so a year-old posting looked new.
      postedAt: parseDate(j.first_published || j.updated_at || j.created_at),
      department: clean(j.departments?.[0]?.name || '', 120),
      remote: /remote/i.test(String(j.location?.name || '')),
      raw: undefined,
    }));
  },
};

// ─── Ashby ──────────────────────────────────────────────────────────────────

/** Ashby lists pay as components; the tier summary beside them is only text. */
export function ashbyPay(compensation: any) {
  const salary = (compensation?.summaryComponents || []).find(
    (c: any) => c?.compensationType === 'Salary' && (c.minValue || c.maxValue)
  );
  if (!salary) return {};
  return { ...yearlyPay(salary.minValue, salary.maxValue, salary.interval), currency: salary.currencyCode || null };
}

export const ashby: Provider = {
  id: 'ashby',
  label: 'Ashby',
  group: 'ats',
  needsToken: true,
  minGapMs: 150,
  async fetch({ company, limit }: ProviderCtx) {
    const token = company!.token;
    const data = await fetchJson(
      `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(token)}?includeCompensation=true`,
      { timeout: 45_000 }
    );
    return (data?.jobs || [])
      .filter((j: any) => j.isListed !== false)
      .slice(0, limit)
      .map((j: any) => ({
        provider: 'ashby',
        externalId: String(j.id),
        title: clean(j.title, 200),
        company: companyName(company, token),
        location: clean(j.location || '', 160),
        url: j.jobUrl || j.applyUrl || `https://jobs.ashbyhq.com/${token}/${j.id}`,
        applyUrl: j.applyUrl || j.jobUrl,
        description: stripHtml(j.descriptionHtml || j.descriptionPlain || ''),
        postedAt: parseDate(j.publishedAt || j.updatedAt),
        department: clean(j.department || j.team || '', 120),
        employmentType: j.employmentType || null,
        remote: j.isRemote === true,
        ...ashbyPay(j.compensation),
      }));
  },
};

// ─── Lever ──────────────────────────────────────────────────────────────────

export const lever: Provider = {
  id: 'lever',
  label: 'Lever',
  group: 'ats',
  needsToken: true,
  minGapMs: 150,
  async fetch({ company, limit }: ProviderCtx) {
    const token = company!.token;
    const data = await fetchJson(`https://api.lever.co/v0/postings/${encodeURIComponent(token)}?mode=json`, {
      timeout: 40_000,
    });
    return (Array.isArray(data) ? data : []).slice(0, limit).map((j: any) => ({
      provider: 'lever',
      externalId: String(j.id),
      title: clean(j.text, 200),
      company: companyName(company, token),
      location: clean(j.categories?.location || '', 160),
      url: j.hostedUrl || `https://jobs.lever.co/${token}/${j.id}`,
      applyUrl: j.applyUrl || (j.hostedUrl ? `${j.hostedUrl}/apply` : undefined),
      description: stripHtml(
        [j.descriptionPlain || j.description, j.lists?.map((l: any) => l.content).join('\n'), j.additionalPlain]
          .filter(Boolean)
          .join('\n\n')
      ),
      postedAt: parseDate(j.createdAt || j.createdAtMillis),
      department: clean(j.categories?.team || '', 120),
      employmentType: j.categories?.commitment || null,
      remote: /remote/i.test(String(j.categories?.location || '')),
      ...yearlyPay(j.salaryRange?.min, j.salaryRange?.max, j.salaryRange?.interval),
      currency: j.salaryRange?.currency ?? null,
    }));
  },
};

// ─── Workable ───────────────────────────────────────────────────────────────

export const workable: Provider = {
  id: 'workable',
  label: 'Workable',
  group: 'ats',
  needsToken: true,
  minGapMs: 160,
  async fetch({ company, limit }: ProviderCtx) {
    const token = company!.token;
    const data = await fetchJson(
      `https://apply.workable.com/api/v1/widget/accounts/${encodeURIComponent(token)}?details=true`,
      { timeout: 35_000 }
    );
    const list = data?.jobs || [];
    return list.slice(0, limit).map((j: any) => {
      const loc = [j.location?.city, j.location?.region, j.location?.country]
        .filter(Boolean)
        .join(', ');
      return {
        provider: 'workable',
        externalId: String(j.shortcode || j.id),
        title: clean(j.title, 200),
        company: companyName(company, data?.name || token),
        location: clean(loc, 160),
        url: j.url || j.shortlink || `https://apply.workable.com/${token}/j/${j.shortcode}/`,
        applyUrl: j.shortlink || j.url,
        description: stripHtml(j.description || j.requirements || ''),
        postedAt: parseDate(j.created_at || j.published_on || j.updated_at),
        department: clean(j.department || '', 120),
        employmentType: j.employment_type || j.type || null,
        remote: j.telecommuting === true || /remote/i.test(loc),
      } satisfies ReturnType<NonNullable<Provider['fetch']>>[number];
    });
  },
};

// ─── SmartRecruiters ────────────────────────────────────────────────────────

export const smartrecruiters: Provider = {
  id: 'smartrecruiters',
  label: 'SmartRecruiters',
  group: 'ats',
  needsToken: true,
  minGapMs: 180,
  async fetch({ company, limit, detailCap = 60 }: ProviderCtx) {
    const token = company!.token;
    const out: any[] = [];
    const pageSize = 100;
    for (let offset = 0; offset < limit; offset += pageSize) {
      const page = await fetchJson(
        `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(token)}/postings?limit=${pageSize}&offset=${offset}&status=PUBLIC`,
        { timeout: 35_000 }
      );
      const content = page?.content || [];
      out.push(...content);
      if (out.length >= (page?.totalFound || 0) || content.length < pageSize) break;
      if (offset + pageSize >= limit) break;
    }
    const kept = out.slice(0, limit);
    const details = await mapLimit(kept.slice(0, detailCap), 4, async (j: any) => {
      try {
        const d = await fetchJson(
          `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(token)}/postings/${encodeURIComponent(j.id)}`,
          { timeout: 25_000, minGapMs: 120 }
        );
        const s = d?.jobAd?.sections || {};
        return [
          s.companyDescription?.text,
          s.jobDescription?.text,
          s.qualifications?.text,
          s.additionalInformation?.text,
        ]
          .filter(Boolean)
          .join('\n\n');
      } catch {
        return '';
      }
    });
    const detailFor = new Map<string, string>();
    kept.slice(0, detailCap).forEach((j: any, i: number) => detailFor.set(String(j.id), details[i] || ''));

    return kept.map((j: any) => {
      const loc = [j.location?.city, j.location?.country].filter(Boolean).join(', ');
      const ref = j.ref || j.id;
      return {
        provider: 'smartrecruiters',
        externalId: String(j.id),
        title: clean(j.name, 200),
        company: companyName(company, j.company?.name || token),
        location: clean(loc, 160),
        url:
          j.refNumber && String(j.ref).startsWith('http')
            ? j.ref
            : `https://jobs.smartrecruiters.com/${encodeURIComponent(token)}/${encodeURIComponent(String(j.id))}`,
        applyUrl: `https://jobs.smartrecruiters.com/${encodeURIComponent(token)}/${encodeURIComponent(String(j.id))}`,
        description: stripHtml(detailFor.get(String(j.id)) || ''),
        postedAt: parseDate(j.releasedDate),
        department: clean(j.department?.label || '', 120),
        employmentType: j.typeOfEmployment?.label || null,
        remote: j.location?.remote === true,
        raw: ref ? undefined : undefined,
      };
    });
  },
};

// ─── Recruitee ──────────────────────────────────────────────────────────────

export const recruitee: Provider = {
  id: 'recruitee',
  label: 'Recruitee',
  group: 'ats',
  needsToken: true,
  minGapMs: 150,
  async fetch({ company, limit }: ProviderCtx) {
    const token = company!.token;
    const data = await fetchJson(`https://${encodeURIComponent(token)}.recruitee.com/api/offers/`, {
      timeout: 35_000,
    });
    return (data?.offers || []).slice(0, limit).map((j: any) => ({
      provider: 'recruitee',
      externalId: String(j.id),
      title: clean(j.title, 200),
      company: companyName(company, token),
      location: clean([j.city, j.country_code].filter(Boolean).join(', ') || j.location || '', 160),
      url: j.careers_url || `https://${token}.recruitee.com/o/${j.slug}`,
      applyUrl: j.careers_apply_url || j.careers_url,
      description: stripHtml([j.description, j.requirements].filter(Boolean).join('\n\n')),
      postedAt: parseDate(j.published_at || j.created_at),
      department: clean(j.department || '', 120),
      employmentType: j.employment_type_code || null,
      remote: j.remote === true,
      ...yearlyPay(j.salary?.min, j.salary?.max, j.salary?.period),
      currency: j.salary?.currency ?? null,
    }));
  },
};

// ─── Teamtailor (RSS) ───────────────────────────────────────────────────────

export const teamtailor: Provider = {
  id: 'teamtailor',
  label: 'Teamtailor',
  group: 'ats',
  needsToken: true,
  minGapMs: 200,
  async fetch({ company, limit }: ProviderCtx) {
    const token = company!.token;
    const xml = await fetchText(`https://${encodeURIComponent(token)}.teamtailor.com/jobs.rss`, {
      accept: 'application/rss+xml, application/xml, text/xml',
      timeout: 30_000,
    });
    const channelTitle = clean((xml.match(/<channel[\s\S]*?<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '', 160);
    // The place is in Teamtailor's own tags, which the shared reader skips.
    const places = (xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || []).map((block) => {
      const tag = (name: string) => clean(decodeEntities((block.match(new RegExp(`<${name}>([^<]*)</${name}>`)) || [])[1] || ''), 80);
      return {
        location: [tag('tt:city'), tag('tt:country')].filter(Boolean).join(', '),
        remote: /^(fully|temporary)$/i.test(tag('remoteStatus')),
        department: tag('tt:department'),
      };
    });
    return parseFeed(xml)
      .slice(0, limit)
      .map((item, i) => ({
        provider: 'teamtailor',
        externalId: item.link || `${token}-${i}`,
        title: clean(decodeEntities(item.title), 200),
        company: companyName(company, channelTitle || token),
        location: places[i]?.location || '',
        remote: places[i]?.remote || undefined,
        department: places[i]?.department || undefined,
        url: item.link,
        // The feed escapes its HTML, so it is decoded before it is stripped.
        description: stripHtml(decodeEntities(item.description)),
        postedAt: parseDate(item.date),
      }));
  },
};

// ─── BambooHR ───────────────────────────────────────────────────────────────

export const bamboohr: Provider = {
  id: 'bamboohr',
  label: 'BambooHR',
  group: 'ats',
  needsToken: true,
  minGapMs: 200,
  async fetch({ company, limit, detailCap = 40 }: ProviderCtx) {
    const token = company!.token;
    const data = await fetchJson(`https://${encodeURIComponent(token)}.bamboohr.com/careers/list`, {
      timeout: 30_000,
    });
    const list = (data?.result || []).slice(0, limit);
    const details = await mapLimit(list.slice(0, detailCap), 4, async (j: any) => {
      try {
        const d = await fetchJson(
          `https://${encodeURIComponent(token)}.bamboohr.com/careers/${encodeURIComponent(j.id)}/detail`,
          { timeout: 20_000, minGapMs: 120 }
        );
        return stripHtml(d?.jobOpening?.description || d?.jobOpening?.descriptionHtml || '');
      } catch {
        return '';
      }
    });
    return list.map((j: any, i: number) => ({
      provider: 'bamboohr',
      externalId: String(j.id),
      title: clean(j.jobOpeningName, 200),
      company: companyName(company, token),
      location: clean([j.location?.city, j.location?.state, j.location?.country].filter(Boolean).join(', '), 160),
      url: `https://${token}.bamboohr.com/careers/${j.id}`,
      description: details[i] || '',
      postedAt: parseDate(j.datePosted || j.postedDate),
      department: clean(j.departmentLabel || '', 120),
      employmentType: j.employmentStatusLabel || j.type?.label || null,
      remote: /remote/i.test(String(j.location?.city || '')),
    }));
  },
};

// ─── Breezy ─────────────────────────────────────────────────────────────────

export const breezy: Provider = {
  id: 'breezy',
  label: 'Breezy',
  group: 'ats',
  needsToken: true,
  minGapMs: 180,
  async fetch({ company, limit }: ProviderCtx) {
    const token = company!.token;
    const data = await fetchJson(`https://${encodeURIComponent(token)}.breezy.hr/json`, { timeout: 30_000 });
    return (Array.isArray(data) ? data : []).slice(0, limit).map((j: any) => ({
      provider: 'breezy',
      externalId: String(j._id || j.id),
      title: clean(j.name, 200),
      company: companyName(company, token),
      location: clean(j.location?.name || j.location?.city || '', 160),
      url: j.url || `https://${token}.breezy.hr/p/${j._id}`,
      description: stripHtml(j.description || ''),
      postedAt: parseDate(j.published_date || j.updated_date),
      department: clean(j.department || '', 120),
      employmentType: j.type?.name || null,
      remote: /remote/i.test(String(j.location?.name || '')),
    }));
  },
};

// ─── Personio (XML) ─────────────────────────────────────────────────────────

function pickTag(xml: string, tag: string): string {
  const m = xml.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i'));
  if (!m) return '';
  return m[1].replace(/^<!\[CDATA\[/, '').replace(/\]\]>$/, '').trim();
}

export const personio: Provider = {
  id: 'personio',
  label: 'Personio',
  group: 'ats',
  needsToken: true,
  minGapMs: 300,
  note: 'Often rate-limits datacenter IPs; the health page will say so.',
  async fetch({ company, limit }: ProviderCtx) {
    const token = company!.token;
    let xml = '';
    for (const tld of ['de', 'com']) {
      try {
        xml = await fetchText(`https://${encodeURIComponent(token)}.jobs.personio.${tld}/xml`, {
          accept: 'application/xml, text/xml',
          timeout: 25_000,
        });
        if (xml.includes('<position')) break;
      } catch {
        /* try next tld */
      }
    }
    const blocks = xml.match(/<position[\s>][\s\S]*?<\/position>/gi) || [];
    return blocks.slice(0, limit).map((b) => {
      const id = pickTag(b, 'id');
      const office = pickTag(b, 'office');
      const desc = (b.match(/<jobDescription[\s\S]*?<value>([\s\S]*?)<\/value>/i) || [])[1] || '';
      return {
        provider: 'personio',
        externalId: id,
        title: clean(pickTag(b, 'name'), 200),
        company: companyName(company, token),
        location: clean(office, 160),
        url: `https://${token}.jobs.personio.de/job/${id}`,
        description: stripHtml(decodeEntities(desc)),
        postedAt: parseDate(pickTag(b, 'createdAt')),
        department: clean(pickTag(b, 'department'), 120),
        employmentType: pickTag(b, 'employmentType') || null,
      };
    });
  },
};

// ─── Workday ────────────────────────────────────────────────────────────────

/**
 * Workday tenant/site pair, e.g. token = "nvidia|NVIDIAExternalCareerSite"
 * with host derived from the careers URL when the company was added.
 */
export const workday: Provider = {
  id: 'workday',
  label: 'Workday',
  group: 'ats',
  needsToken: true,
  minGapMs: 400,
  note: 'Behind a bot wall on many hosts. Fragile by nature — failures are recorded, not retried hard.',
  async fetch({ company, limit, detailCap = 40 }: ProviderCtx) {
    const token = company!.token;
    const [tenant, site] = token.split('|');
    if (!tenant || !site) throw new Error('Workday token must look like "tenant|SiteId"');
    let host = 'myworkdayjobs.com';
    try {
      // Only Workday's own domains: the address came from whoever added the board.
      const given = company?.careers_url ? new URL(company.careers_url).hostname : '';
      if (/\.(myworkdayjobs|myworkdaysite)\.com$/i.test(given)) host = given;
    } catch {
      /* default */
    }
    const base = `https://${host}/wday/cxs/${tenant}/${site}`;
    const searchTerms = ['engineer', 'developer', 'manager', 'analyst', 'designer'];
    const seen = new Map<string, any>();
    for (const term of searchTerms) {
      if (seen.size >= limit) break;
      const page = await fetchJsonPost<any>(
        `${base}/jobs`,
        { appliedFacets: {}, limit: 20, offset: 0, searchText: term },
        { timeout: 30_000, retries: 0 }
      ).catch(() => null);
      for (const p of page?.jobPostings || []) {
        seen.set(p.externalPath, p);
        if (seen.size >= limit) break;
      }
    }
    const list = [...seen.values()];
    const details = await mapLimit(list.slice(0, detailCap), 3, async (p: any) => {
      try {
        const d = await fetchJson(`${base}${p.externalPath}`, { timeout: 25_000, retries: 0, minGapMs: 350 });
        return d?.jobPostingInfo || {};
      } catch {
        return {};
      }
    });
    return list.map((p: any, i: number) => {
      const d = details[i] || {};
      return {
        provider: 'workday',
        externalId: String(p.externalPath || p.title),
        title: clean(p.title, 200),
        company: companyName(company, tenant),
        location: clean(p.locationsText || d.location || '', 160),
        url: d.externalUrl || `https://${host}/${site}${p.externalPath}`,
        applyUrl: d.externalUrl,
        description: stripHtml(d.jobDescription || ''),
        postedAt: parseDate(p.postedOn || d.startDate),
        employmentType: d.timeType || null,
        remote: /remote/i.test(String(d.remoteType || p.locationsText || '')),
      };
    });
  },
};

export const ATS_PROVIDERS: Provider[] = [
  greenhouse,
  ashby,
  lever,
  workable,
  smartrecruiters,
  recruitee,
  teamtailor,
  bamboohr,
  breezy,
  personio,
  workday,
];
