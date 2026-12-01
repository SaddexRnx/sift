import type { JobInput } from '../core/upsert.ts';

export type Company = {
  id?: number;
  name: string;
  ats: string;
  token: string;
  careers_url?: string | null;
  country?: string | null;
};

export type ProviderCtx = {
  company?: Company;
  limit: number;
  /** Detail fetches are the expensive half; keep them bounded. */
  detailCap?: number;
};

export type Provider = {
  id: string;
  label: string;
  group: 'ats' | 'feed' | 'dataset';
  /** true → fetches one company's board; false → fetches a public feed. */
  needsToken: boolean;
  /** Milliseconds between requests to this provider's hosts. */
  minGapMs?: number;
  /** Environment variables this provider needs; skipped (not failed) without them. */
  env?: string[];
  note?: string;
  /** Retired upstream: kept in the registry so the row still explains itself. */
  disabled?: boolean;
  fetch(ctx: ProviderCtx): Promise<JobInput[]>;
};

export function job(partial: JobInput): JobInput {
  return partial;
}
