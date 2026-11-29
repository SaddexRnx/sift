/**
 * schema.org JobPosting, read straight out of the page.
 *
 * Every serious careers page embeds one of these for Google Jobs, and it is
 * better structured than anything a heuristic over the rendered text can
 * produce: salary, employment type, posting date and the full body text, in
 * the employer's own words. Reading it is cheaper and more truthful than
 * guessing from markup.
 */
import { stripHtml } from './normalize.ts';

export type LdSalary = { min: number | null; max: number | null; currency: string | null; unit: string | null };

export type JobPostingLd = {
  title: string;
  description: string;
  datePosted: string | null;
  validThrough: string | null;
  employmentType: string | null;
  hiringOrganization: string | null;
  location: string | null;
  remote: boolean;
  salary: LdSalary | null;
};

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : value == null ? [] : [value];
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function types(node: any): string[] {
  return asArray(node?.['@type']).map((t) => String(t));
}

function money(value: unknown): number | null {
  if (value == null) return null;
  const n = typeof value === 'number' ? value : Number(String(value).replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
}

function salaryOf(node: any): LdSalary | null {
  const spec = asArray(node?.baseSalary)[0];
  if (!spec) return null;
  const value = spec.value ?? spec;
  const min = money(value?.minValue ?? value?.value ?? spec?.value);
  const max = money(value?.maxValue ?? value?.value ?? spec?.value);
  const currency = text(spec.currency) || text(value?.currency) || null;
  const unit = text(value?.unitText || value?.unitCode) || null;
  if (min == null && max == null) return null;
  return { min, max, currency: currency ? currency.toUpperCase().slice(0, 3) : null, unit };
}

function locationOf(node: any): { location: string; remote: boolean } {
  const remote = /telecommute|remote/i.test(text(node?.jobLocationType));
  const places = asArray(node?.jobLocation).flatMap((place: any) => asArray(place?.address ? place : place?.jobLocation)).slice(0, 3);
  const parts: string[] = [];
  for (const place of places) {
    const addr = place?.address ?? place;
    if (!addr || typeof addr !== 'object') continue;
    const city = text(addr.addressLocality);
    const region = text(addr.addressRegion);
    const country = text(addr.addressCountry?.name || addr.addressCountry);
    const line = [city, region, country].filter(Boolean).join(', ');
    if (line && !parts.includes(line)) parts.push(line);
  }
  return { location: parts.join(' · '), remote };
}

function readNode(node: any): JobPostingLd | null {
  if (!node || typeof node !== 'object') return null;
  if (!types(node).some((t) => /JobPosting$/i.test(t))) return null;
  const description = stripHtml(text(node.description)).slice(0, 40_000);
  const placed = locationOf(node);
  return {
    title: text(node.title),
    description,
    datePosted: text(node.datePosted) || null,
    validThrough: text(node.validThrough) || null,
    employmentType: asArray(node.employmentType).map(text).filter(Boolean).join(', ') || null,
    hiringOrganization: text(node.hiringOrganization?.name || node.hiringOrganization) || null,
    location: placed.location,
    remote: placed.remote,
    salary: salaryOf(node),
  };
}

/** Every JobPosting in the document, in page order. */
export function jobPostingsFromHtml(html: string): JobPostingLd[] {
  const out: JobPostingLd[] = [];
  const re = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const raw = m[1].trim();
    if (!raw) continue;
    let data: any;
    try {
      data = JSON.parse(raw);
    } catch {
      // A trailing comma or an HTML entity is common enough that one bad block
      // should not lose the good ones beside it.
      try {
        data = JSON.parse(raw.replace(/,\s*([}\]])/g, '$1'));
      } catch {
        continue;
      }
    }
    for (const node of asArray(data)) {
      const direct = readNode(node);
      if (direct) {
        out.push(direct);
        continue;
      }
      for (const child of asArray(node?.['@graph'])) {
        const found = readNode(child);
        if (found) out.push(found);
      }
    }
  }
  return out;
}

/** The best posting on the page: the first one that carries a body. */
export function bestJobPosting(html: string): JobPostingLd | null {
  const all = jobPostingsFromHtml(html);
  return all.find((p) => p.description.length >= 200) || all[0] || null;
}
