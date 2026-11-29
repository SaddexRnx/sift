/**
 * Dataset import — the "C" layer.
 *
 * Merged public datasets (AIHawk's 6M-posting dump, Hugging Face job corpora,
 * someone's CSV export) are the fastest way to fill a cold index. They are also
 * the dirtiest: duplicated, retitled, and often without an apply URL. They go
 * through the same normaliser and the same dedupe as everything else, so a
 * dataset row that matches a Greenhouse posting enriches it instead of
 * becoming a second, worse copy.
 *
 * Accepts JSONL / NDJSON / JSON / CSV, local paths or http(s) URLs, and stops
 * at a byte cap so a 5 GB archive cannot take down a small VPS.
 */
import { createReadStream, existsSync } from 'node:fs';
import { fetchText } from '../core/fetch.ts';
import { clean } from '../core/normalize.ts';
import type { JobInput } from '../core/upsert.ts';

const MB = 1024 * 1024;

export type DatasetOptions = {
  source: string;
  limit: number;
  maxBytes?: number;
  mapping?: Record<string, string>;
};

const FIELD_ALIASES: Record<string, string[]> = {
  title: ['title', 'position', 'job_title', 'jobtitle', 'name', 'role', 'text'],
  company: ['company', 'company_name', 'companyname', 'employer', 'organisation', 'organization', 'firm'],
  location: ['location', 'city', 'job_location', 'joblocation', 'place', 'address', 'geo', 'countries_derived'],
  url: ['url', 'job_url', 'joburl', 'link', 'apply_url', 'applyurl', 'absolute_url', 'hostedurl', 'job_link', 'posting_url'],
  description: ['description', 'description_html', 'descriptionhtml', 'body', 'content', 'job_description', 'details', 'full_description'],
  posted_at: ['posted_at', 'date', 'date_posted', 'published', 'published_at', 'created_at', 'created', 'pubdate', 'posted_date', 'first_seen'],
  salary_min: ['salary_min', 'min_salary', 'salary_from', 'salarymin'],
  salary_max: ['salary_max', 'max_salary', 'salary_to', 'salarymax'],
  currency: ['currency', 'salary_currency'],
  employment_type: ['employment_type', 'job_type', 'jobtype', 'type', 'contract_type'],
  department: ['department', 'category', 'team', 'function'],
  external_id: ['id', 'job_id', 'jobid', 'guid', 'slug'],
};

type Row = Record<string, unknown>;

function pick(row: Row, key: string, mapping?: Record<string, string>): unknown {
  if (mapping?.[key] && row[mapping[key]] !== undefined) return row[mapping[key]];
  for (const alias of FIELD_ALIASES[key] || []) {
    for (const k of Object.keys(row)) {
      if (k.toLowerCase() === alias) return row[k];
    }
  }
  return undefined;
}

function toJob(row: Row, source: string, mapping?: Record<string, string>): JobInput | null {
  const title = clean(pick(row, 'title', mapping), 200);
  const company = clean(pick(row, 'company', mapping), 160);
  const url = clean(pick(row, 'url', mapping), 800);
  if (!title || !company) return null;
  if (!url && !row.__fallbackUrl) return null;
  const id = pick(row, 'external_id', mapping);
  return {
    provider: 'dataset',
    externalId: String(id ?? url ?? `${company}-${title}`).slice(0, 200),
    title,
    company,
    location: clean(pick(row, 'location', mapping), 160),
    url: url || String(row.__fallbackUrl),
    applyUrl: url || undefined,
    description: String(pick(row, 'description', mapping) ?? ''),
    postedAt: (pick(row, 'posted_at', mapping) as string) ?? null,
    salaryMin: numberOrNull(pick(row, 'salary_min', mapping)),
    salaryMax: numberOrNull(pick(row, 'salary_max', mapping)),
    currency: (pick(row, 'currency', mapping) as string) ?? null,
    employmentType: (pick(row, 'employment_type', mapping) as string) ?? null,
    department: (pick(row, 'department', mapping) as string) ?? null,
  };
}

function numberOrNull(v: unknown): number | null {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(String(v).replace(/[^\d.]/g, ''));
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

function parseCsv(text: string): Row[] {
  const rows: string[][] = [];
  let field = '';
  let row: string[] = [];
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (c !== '\r') field += c;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  const header = rows.shift();
  if (!header) return [];
  return rows
    .filter((r) => r.length)
    .map((r) => Object.fromEntries(header.map((h, i) => [h.trim(), r[i] ?? ''])));
}

function detectFormat(text: string, source: string): 'json' | 'jsonl' | 'csv' {
  const s = text.trimStart();
  if (s.startsWith('{') || s.startsWith('[')) {
    try {
      JSON.parse(text);
      return 'json';
    } catch {
      return 'jsonl';
    }
  }
  if (source.toLowerCase().endsWith('.csv') || (s.includes(',') && s.indexOf('\n') > 0 && s.split('\n')[0].split(',').length > 3)) return 'csv';
  return 'jsonl';
}

export async function readDataset(opts: DatasetOptions): Promise<{ jobs: JobInput[]; rows: number; format: string; bytes: number }> {
  const maxBytes = opts.maxBytes ?? 64 * MB;
  let text = '';
  let bytes = 0;

  if (/^https?:\/\//.test(opts.source)) {
    // Read with a hard byte ceiling rather than trusting Content-Length.
    const res = await fetch(opts.source, {
      headers: { 'user-agent': 'Sift/0.1 (dataset import)' },
      signal: AbortSignal.timeout(180_000),
    });
    if (!res.ok) throw new Error(`Dataset fetch failed: HTTP ${res.status}`);
    const reader = res.body?.getReader();
    if (!reader) {
      text = (await res.text()).slice(0, maxBytes);
      bytes = text.length;
    } else {
      const chunks: Uint8Array[] = [];
      while (bytes < maxBytes) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          bytes += value.byteLength;
        }
      }
      try {
        await reader.cancel();
      } catch {
        /* already closed */
      }
      text = Buffer.concat(chunks).toString('utf8');
      // Drop the last partial line so the parser never sees a truncated row.
      text = text.slice(0, Math.max(0, text.lastIndexOf('\n')));
    }
  } else {
    if (!existsSync(opts.source)) throw new Error(`No such file: ${opts.source}`);
    const chunks: Buffer[] = [];
    for await (const chunk of createReadStream(opts.source)) {
      chunks.push(chunk as Buffer);
      bytes += (chunk as Buffer).length;
      if (bytes >= maxBytes) break;
    }
    text = Buffer.concat(chunks).toString('utf8');
    text = text.slice(0, Math.max(0, text.lastIndexOf('\n')));
  }

  const format = detectFormat(text, opts.source);
  let rows: Row[] = [];
  if (format === 'json') {
    const parsed = JSON.parse(text);
    rows = Array.isArray(parsed) ? parsed : parsed.jobs || parsed.data || parsed.records || [];
  } else if (format === 'csv') {
    rows = parseCsv(text);
  } else {
    rows = text
      .split('\n')
      .filter((l) => l.trim().startsWith('{'))
      .map((l) => {
        try {
          return JSON.parse(l) as Row;
        } catch {
          return null;
        }
      })
      .filter(Boolean) as Row[];
  }

  const jobs: JobInput[] = [];
  for (const row of rows) {
    if (jobs.length >= opts.limit) break;
    const job = toJob(row, opts.source, opts.mapping);
    if (job) jobs.push(job);
  }
  return { jobs, rows: rows.length, format, bytes };
}
