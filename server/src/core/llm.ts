/**
 * Optional model calls. Sift is fully useful with no key at all — rules do the
 * filtering. Keys buy a second opinion and drafted prose. Both are explicit
 * actions, never background spend.
 *
 * Providers are a small ordered pool, not a single global key. If one key is
 * out of credit, rate-limited, revoked, or the endpoint is down, the next one
 * answers instead. Keys can be personal to an account or inherited from the
 * instance's legacy settings.
 */
import { randomUUID } from 'node:crypto';
import { getDb, setting, setSetting } from '../db.ts';
import { safeFetch } from './guard.ts';
import { softenDashes } from './text.ts';
import type { JobRow } from './upsert.ts';
import type { Profile, Verdict } from './rules.ts';

export type LlmProvider = { id: string; label: string; baseUrl: string; model: string; apiKey: string; enabled: boolean };
export type PublicLlmProvider = Omit<LlmProvider, 'apiKey'> & { hasKey: boolean };
export type LlmConfig = { id: string; label: string; baseUrl: string; apiKey: string; model: string };
export type LlmResult = { text: string; provider: LlmConfig };

const MAX_PROVIDERS = 6;
const COOLDOWNS = 'llm_cooldowns';

type StoredProvider = Partial<LlmProvider> & { hasKey?: boolean };

function keyFor(userId?: number | null) {
  return userId && userId > 0 ? `llm_providers:${userId}` : 'llm_providers';
}

function asProviders(raw: unknown): StoredProvider[] {
  if (Array.isArray(raw)) return raw as StoredProvider[];
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as StoredProvider[]) : [];
  } catch {
    return [];
  }
}

function sanitizeBaseUrl(value: unknown): string {
  const url = String(value || '').trim().replace(/\/$/, '');
  if (!/^https?:\/\/[^\s]+$/i.test(url)) return '';
  return url.slice(0, 300);
}

/** Stored list for this account, or the instance's legacy single key. */
function storedProviders(userId?: number | null): LlmProvider[] {
  const own = setting(keyFor(userId));
  if (own !== null) {
    return asProviders(own)
      .map((p, index) => ({
        id: String(p.id || `p_${index}`).slice(0, 60),
        label: String(p.label || p.model || `Provider ${index + 1}`).slice(0, 60),
        baseUrl: sanitizeBaseUrl(p.baseUrl),
        model: String(p.model || '').trim().slice(0, 120),
        apiKey: String(p.apiKey || '').trim().slice(0, 500),
        enabled: p.enabled !== false,
      }))
      .filter((p) => p.baseUrl && p.model);
  }

  // Before the pool existed there was one key in Settings. Keep it working.
  const legacyKey = setting('llm_api_key') || process.env.LLM_API_KEY || '';
  if (!legacyKey) return [];
  return [
    {
      id: 'instance',
      label: 'Instance key',
      baseUrl: sanitizeBaseUrl(setting('llm_base_url') || process.env.LLM_BASE_URL || 'https://api.openai.com/v1'),
      model: (setting('llm_model') || process.env.LLM_MODEL || 'gpt-4o-mini').slice(0, 120),
      apiKey: legacyKey,
      enabled: true,
    },
  ];
}

export function llmProviders(userId?: number | null): LlmProvider[] {
  return storedProviders(userId).filter((p) => p.enabled && p.apiKey);
}

export function publicProviders(userId: number): PublicLlmProvider[] {
  return storedProviders(userId).map(({ apiKey, ...rest }) => ({ ...rest, hasKey: !!apiKey }));
}

/** Store a personal pool. Empty API keys preserve the key already saved under
 * that id, because the browser never receives secrets back. */
export function saveProviders(userId: number, input: unknown): PublicLlmProvider[] {
  if (!Array.isArray(input)) throw new Error('Providers must be a list');
  const hasOwnPool = setting(keyFor(userId)) !== null;
  const current = storedProviders(userId);
  const seen = new Set<string>();
  const next: LlmProvider[] = [];
  for (const item of input.slice(0, MAX_PROVIDERS) as StoredProvider[]) {
    const id = String(item.id || `p_${randomUUID().slice(0, 8)}`).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 60) || `p_${randomUUID().slice(0, 8)}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const baseUrl = sanitizeBaseUrl(item.baseUrl);
    const model = String(item.model || '').trim().slice(0, 120);
    const label = String(item.label || model || 'Model').trim().slice(0, 60);
    const typed = String(item.apiKey || '').trim().slice(0, 500);
    // Never copy the instance's inherited key into a personal pool: the base
    // URL is user-controlled, so that would let a member exfiltrate it.
    if (!hasOwnPool && id === 'instance') continue;
    const existing = hasOwnPool ? current.find((p) => p.id === id) : undefined;
    const apiKey = typed || existing?.apiKey || '';
    if (!baseUrl || !model) continue;
    next.push({ id, label: label || model, baseUrl, model, apiKey, enabled: item.enabled !== false });
  }
  setSetting(keyFor(userId), JSON.stringify(next));
  return publicProviders(userId);
}

export function providerLabel(userId?: number | null): string | null {
  const providers = llmProviders(userId);
  if (!providers.length) return null;
  const last = setting(`llm_active_provider:${userId || 0}`);
  return providers.find((p) => p.id === last)?.label || providers[0].label;
}

export function llmConfig(userId?: number | null): LlmConfig | null {
  const providers = llmProviders(userId);
  if (!providers.length) return null;
  const last = setting(`llm_active_provider:${userId || 0}`);
  const first = providers.find((p) => p.id === last) || providers[0];
  return { id: first.id, label: first.label, baseUrl: first.baseUrl, apiKey: first.apiKey, model: first.model };
}

export function llmEnabled(userId?: number | null): boolean {
  return llmProviders(userId).length > 0;
}

function cooldowns(): Record<string, number> {
  try {
    const value = JSON.parse(setting(COOLDOWNS) || '{}');
    return value && typeof value === 'object' ? value : {};
  } catch {
    return {};
  }
}

const cooldownKey = (userId: number | null | undefined, id: string) => `${userId || 0}:${id}`;

function setCooldown(userId: number | null | undefined, id: string, ms: number) {
  const next = cooldowns();
  next[cooldownKey(userId, id)] = Date.now() + ms;
  setSetting(COOLDOWNS, JSON.stringify(next));
}

function clearCooldown(userId: number | null | undefined, id: string) {
  const next = cooldowns();
  const key = cooldownKey(userId, id);
  if (!(key in next)) return;
  delete next[key];
  setSetting(COOLDOWNS, JSON.stringify(next));
}

function availableProviders(userId?: number | null): LlmProvider[] {
  const now = Date.now();
  const cooling = cooldowns();
  return llmProviders(userId).filter((p) => !(cooling[cooldownKey(userId, p.id)] > now));
}

type ModelError = Error & { status?: number; retryable?: boolean };
type ChatOpts = { json?: boolean; maxTokens?: number; userId?: number | null; providerId?: string };

function modelError(message: string, status?: number): ModelError {
  const error = new Error(message) as ModelError;
  error.status = status;
  return error;
}

/** A provider's JSON error body is not a sentence. Keep the human part, drop
 * the envelope, stack traces and any accidental key material. */
function tidyProviderError(raw: unknown): string {
  let text = String(raw || '').trim();
  try {
    const parsed = JSON.parse(text);
    text = String(parsed?.error?.message || parsed?.error || parsed?.message || text);
  } catch {
    /* plain text is already fine */
  }
  return text
    .replace(/\s+/g, ' ')
    .replace(/\bsk-[A-Za-z0-9*_-]{6,}/g, 'sk-…')
    .slice(0, 220)
    .trim();
}

/** Should this failure be answered by the next provider rather than shown? */
function isFailover(error: ModelError): boolean {
  if (error.status == null) return true; // DNS, refused, timeout
  if ([401, 402, 403, 408, 409, 425, 429, 500, 502, 503, 504].includes(error.status)) return true;
  // Some compatible endpoints return 400 for exhausted credit.
  return /quota|credit|billing|rate.?limit|token(s)? (left|remaining)|insufficient|payment/i.test(error.message);
}

function cooldownFor(error: ModelError): number {
  if (error.status === 401 || error.status === 402 || error.status === 403) return 60 * 60_000;
  if (error.status === 429) return 5 * 60_000;
  if (error.status === 408) return 60_000;
  return 2 * 60_000;
}

/**
 * The model address is typed by a person. The owner's own pool, and admins, may
 * point at this machine (Ollama); a member may only reach public hosts.
 */
function mayUsePrivate(userId?: number | null): boolean {
  if (!userId || userId <= 0 || setting(keyFor(userId)) === null) return true;
  const row = getDb().prepare('SELECT role FROM users WHERE id = ?').get(userId) as { role?: string } | undefined;
  return row?.role === 'admin';
}

async function callProvider(
  provider: LlmProvider,
  messages: Array<{ role: string; content: string }>,
  opts: { json?: boolean; maxTokens?: number; userId?: number | null } = {}
): Promise<string> {
  let res: Response;
  try {
    res = await safeFetch(`${provider.baseUrl}/chat/completions`, {
      allowPrivate: mayUsePrivate(opts.userId),
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${provider.apiKey}` },
      body: JSON.stringify({
        model: provider.model,
        messages,
        temperature: 0.2,
        max_tokens: opts.maxTokens ?? 1200,
        ...(opts.json ? { response_format: { type: 'json_object' } } : {}),
      }),
      timeout: 45_000,
    });
  } catch (error: any) {
    throw modelError(`${provider.label} could not be reached: ${error?.message || 'network error'}`);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw modelError(`${provider.label} could not answer (${res.status}): ${tidyProviderError(text)}`, res.status);
  }
  const data = await res.json().catch(() => null);
  const content = String(data?.choices?.[0]?.message?.content || '').trim();
  if (!content) throw modelError(`${provider.label} returned an empty answer`, 502);
  // Model prose loves the em dash; everything a person reads from here goes
  // out with plain punctuation instead.
  return softenDashes(content);
}

/** Try each connected provider in order. A quota/auth/network failure moves on
 * to the next; a malformed prompt fails immediately instead of burning keys. */
export async function chat(
  messages: Array<{ role: string; content: string }>,
  opts: ChatOpts = {}
): Promise<LlmResult> {
  const all = llmProviders(opts.userId);
  if (!all.length) throw new Error('No model key configured. Add one in Settings, or keep using rules-only scoring.');
  const pool = opts.providerId ? all.filter((p) => p.id === opts.providerId) : availableProviders(opts.userId);
  const usable = pool.length ? pool : all; // never dead-end on stale cooldowns
  const failures: string[] = [];
  for (const provider of usable) {
    try {
      const text = await callProvider(provider, messages, opts);
      clearCooldown(opts.userId, provider.id);
      setSetting(`llm_active_provider:${opts.userId || 0}`, provider.id);
      return { text, provider: { id: provider.id, label: provider.label, baseUrl: provider.baseUrl, apiKey: provider.apiKey, model: provider.model } };
    } catch (error: any) {
      const failure = error as ModelError;
      if (!isFailover(failure)) throw failure;
      failures.push(failure.message);
      setCooldown(opts.userId, provider.id, cooldownFor(failure));
    }
  }
  throw modelError(`Every connected model failed. ${failures.join(' · ').slice(0, 520)}`);
}

export async function deepScore(job: JobRow, profile: Profile, rules: Verdict, userId?: number) {
  const prompt = `You are a pragmatic hiring assessor. Score how well this candidate fits this job.

CANDIDATE
Headline: ${profile.headline || '(not given)'}
Targets: ${profile.titles.join(', ') || '(not given)'}
Skills: ${profile.skills.join(', ') || '(not given)'}
Years: ${profile.years}
Seniority: ${profile.seniority}
Languages: ${profile.languages.map((l) => `${l.lang} ${l.level}`).join(', ')}
Wants sponsorship: ${profile.needs_sponsorship ? 'yes' : 'no'}
CV excerpt: ${(profile.cv_text || '').slice(0, 2500)}

RULES PRE-SCORE: ${rules.score}/100. Failed gates: ${rules.gates.filter((g) => g.status === 'fail').map((g) => g.detail).join('; ') || 'none'}

JOB
Title: ${job.title}
Company: ${job.company}
Location: ${job.location} (remote: ${job.remote ? 'yes' : 'no'})
Description: ${job.description.slice(0, 6000)}

Return JSON only:
{"score": 0-100, "verdict": "one sentence a human would say out loud", "reasons": ["3-5 short bullets"], "gaps": ["1-3 things that would cost them the role"], "questions": ["1-3 questions to ask before applying"]}
Never invent experience the candidate does not have.`;

  const result = await chat([{ role: 'user', content: prompt }], { json: true, maxTokens: 900, userId });
  const parsed = JSON.parse(result.text);
  return {
    score: Math.max(0, Math.min(100, Number(parsed.score) || 0)),
    verdict: String(parsed.verdict || ''),
    reasons: Array.isArray(parsed.reasons) ? parsed.reasons.map(String).slice(0, 6) : [],
    gaps: Array.isArray(parsed.gaps) ? parsed.gaps.map(String).slice(0, 4) : [],
    questions: Array.isArray(parsed.questions) ? parsed.questions.map(String).slice(0, 4) : [],
    model: result.provider.model,
    provider: result.provider.label,
  };
}

export async function draftLetter(job: JobRow, profile: Profile, tone = 'direct', userId?: number) {
  const prompt = `Write a short cover letter. Four paragraphs maximum, no clichés, no "I am excited to apply".
Tone: ${tone}. Use only facts present in the CV below. If a fact is missing, leave it out rather than inventing it.

CANDIDATE CV:
${(profile.cv_text || '').slice(0, 7000)}

JOB: ${job.title} at ${job.company} (${job.location})
${job.description.slice(0, 4500)}

Address it to the hiring team. Mention at most one concrete achievement with a number if the CV has one. End with one specific question about the role. Output only the letter text.`;
  const result = await chat([{ role: 'user', content: prompt }], { maxTokens: 900, userId });
  return result.text;
}

/** A short, evidence-led profile paragraph for the top of the tailored CV. */
export async function draftCvSummary(job: JobRow, profile: Profile, userId?: number): Promise<string> {
  const prompt = `Write a 2-3 sentence profile for a tailored CV. First person implied, no "I am excited".
Use only facts present in the CV. Tie the candidate's actual experience to the posting's most important requirement.
No adjectives the CV cannot support. Output plain text only.

CV:
${(profile.cv_text || '').slice(0, 7000)}

POSTING: ${job.title} at ${job.company}
${job.description.slice(0, 4500)}`;
  const result = await chat([{ role: 'user', content: prompt }], { maxTokens: 260, userId });
  return result.text.replace(/^["']|["']$/g, '').trim().slice(0, 1200);
}

/** The email that carries the packet, written from the same CV facts. */
export async function draftApplicationEmailAi(
  job: JobRow,
  profile: Profile,
  opts: { name?: string; userId?: number } = {}
): Promise<{ subject: string; greeting: string; body: string; words: number }> {
  const name = (opts.name || '').trim();
  const prompt = `Write the short email that carries a job application. Three short paragraphs. No clichés, no "I am excited to apply", no invented experience.
Use only facts in the CV. Mention the role, one concrete piece of evidence, and one honest gap if the posting asks for something absent. Sign with the candidate's name.

CANDIDATE: ${name || 'the candidate'}
CV:
${(profile.cv_text || '').slice(0, 6000)}

JOB: ${job.title} at ${job.company} (${job.location})
${job.description.slice(0, 4000)}

Return JSON only: {"subject":"...","greeting":"Dear ...","body":"..."}`;
  const result = await chat([{ role: 'user', content: prompt }], { json: true, maxTokens: 500, userId: opts.userId });
  const parsed = JSON.parse(result.text);
  const body = String(parsed.body || '').trim();
  return {
    subject: String(parsed.subject || `Application: ${job.title}`).slice(0, 180),
    greeting: String(parsed.greeting || `Dear ${job.company} hiring team,`).slice(0, 180),
    body,
    words: body.split(/\s+/).filter(Boolean).length,
  };
}

export async function summarizeJob(job: JobRow, userId?: number) {
  const prompt = `Summarise this job posting for a busy applicant. 3 bullets: what the company does, what the person will own, the single biggest requirement. Plain language, no marketing.
Return JSON only: {"company":"...","owns":["..."],"must_have":"..."}

${job.title} at ${job.company}
${job.description.slice(0, 5000)}`;
  const result = await chat([{ role: 'user', content: prompt }], { json: true, maxTokens: 400, userId });
  return JSON.parse(result.text);
}

/** One tiny call per provider: proves the key, base URL and model name. */
export async function testModel(userId?: number, providerId?: string): Promise<{ model: string; reply: string; provider: string; results?: Array<{ id: string; label: string; model: string; ok: boolean; error?: string; reply?: string }> }> {
  const providers = llmProviders(userId);
  if (!providers.length) throw new Error('No model key set');
  const selected = providerId ? providers.filter((p) => p.id === providerId) : providers;
  if (!selected.length) throw new Error('Provider not found');
  const results: Array<{ id: string; label: string; model: string; ok: boolean; error?: string; reply?: string }> = [];
  for (const provider of selected) {
    try {
      const reply = (await callProvider(provider, [{ role: 'user', content: 'Reply with exactly one word: ready' }], { maxTokens: 12, userId })).trim().slice(0, 80);
      clearCooldown(userId, provider.id);
      setSetting(`llm_active_provider:${userId || 0}`, provider.id);
      results.push({ id: provider.id, label: provider.label, model: provider.model, ok: true, reply });
    } catch (error: any) {
      results.push({ id: provider.id, label: provider.label, model: provider.model, ok: false, error: error?.message || 'No answer' });
      if (error?.status) setCooldown(userId, provider.id, cooldownFor(error));
    }
  }
  const first = results.find((r) => r.ok);
  if (first) return { model: first.model, reply: first.reply || '', provider: first.label, results };
  const detail = results.map((r) => r.error).filter(Boolean).join(' · ');
  throw new Error(detail || 'The model did not answer');
}
