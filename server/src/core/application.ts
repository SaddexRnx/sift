import { createHash } from 'node:crypto';
import { nowIso } from '../db.ts';
import type { Profile } from './rules.ts';
import type { JobRow } from './upsert.ts';
import { analyse, tailoredSummary } from './tailor.ts';

export type PacketKind = 'tailored_cv' | 'cover_letter' | 'application_answers' | 'application_email';
export type PacketStatus = 'draft' | 'reviewed' | 'used';
export type ActivityType = 'applied' | 'reply' | 'state' | 'note' | 'interview' | 'reminder' | 'reminder_done' | 'outcome';

export type PacketVersion = {
  id: number;
  user_id: number;
  job_id: number;
  kind: PacketKind;
  version: number;
  content: string;
  status: PacketStatus;
  created_at: string;
};

export type ActivityRow = {
  id: number;
  user_id: number;
  job_id: number;
  type: ActivityType;
  occurred_at: string;
  payload: string;
  created_at: string;
};

const PACKET_KINDS = new Set<PacketKind>(['tailored_cv', 'cover_letter', 'application_answers', 'application_email']);
const PACKET_STATUSES = new Set<PacketStatus>(['draft', 'reviewed', 'used']);
const ACTIVITY_TYPES = new Set<ActivityType>(['applied', 'reply', 'state', 'note', 'interview', 'reminder', 'reminder_done', 'outcome']);
const MAX_PACKET_CHARS = 120_000;
const MAX_PAYLOAD_CHARS = 4_000;

export type CvEvidence = { line: number; quote: string };
export type TailoredCvSnapshot = {
  schemaVersion: 1;
  sourceCvText: string;
  sourceCvHash: string;
  sourceUpdatedAt: string | null;
  job: { id: number; title: string; company: string; location: string };
  summary: string;
  evidence: CvEvidence[];
  requirementsNotEvidenced: string[];
  createdAt: string;
};

export function createTailoredCvSnapshot(profile: Profile, job: JobRow & { id?: number }): TailoredCvSnapshot {
  const sourceCvText = String(profile.cv_text || '').replace(/\r\n?/g, '\n');
  if (!sourceCvText.trim()) throw new Error('CV text is required');
  const analysis = analyse(profile, job);
  const sourceLines = sourceCvText.split('\n');
  const evidence = [...(profile.cv_facts?.metrics || []), ...analysis.matched]
    .map((entry) => ({ line: entry.line, quote: entry.quote }))
    .filter((entry) => Number.isInteger(entry.line) && entry.line > 0 && sourceLines[entry.line - 1]?.trim() === entry.quote.trim())
    .filter((entry, index, all) => all.findIndex((other) => other.line === entry.line && other.quote === entry.quote) === index)
    .slice(0, 12);
  const sourceUpdatedAt = (profile as any).updated_at || null;
  return {
    schemaVersion: 1,
    sourceCvText,
    sourceCvHash: createHash('sha256').update(sourceCvText).digest('hex'),
    sourceUpdatedAt,
    job: { id: Number((job as any).id || 0), title: job.title, company: job.company, location: job.location || '' },
    summary: tailoredSummary(profile, job),
    evidence,
    requirementsNotEvidenced: analysis.missing.slice(0, 20),
    createdAt: nowIso(),
  };
}

type Db = {
  prepare(sql: string): {
    get(...args: unknown[]): unknown;
    all(...args: unknown[]): unknown[];
    run(...args: unknown[]): { lastInsertRowid?: number | bigint };
  };
  exec(sql: string): void;
};

function positiveId(id: number, label: string) {
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error(`${label} must be a positive integer`);
}

export function isoDate(value: string) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value) || !Number.isFinite(Date.parse(value))) {
    throw new Error('Invalid ISO date');
  }
}

export function savePacketVersion(
  db: Db,
  input: { userId: number; jobId: number; kind: PacketKind; content: string; status: PacketStatus }
): Omit<PacketVersion, 'user_id' | 'job_id' | 'kind' | 'content'> & { content: string } {
  positiveId(input.userId, 'userId');
  positiveId(input.jobId, 'jobId');
  if (!PACKET_KINDS.has(input.kind)) throw new Error('Invalid packet kind');
  if (!PACKET_STATUSES.has(input.status)) throw new Error('Invalid packet status');
  if (typeof input.content !== 'string' || input.content.length > MAX_PACKET_CHARS) throw new Error('Invalid packet content');

  db.exec('BEGIN IMMEDIATE');
  try {
    const latest = db.prepare('SELECT COALESCE(MAX(version), 0) AS version FROM application_documents WHERE user_id = ? AND job_id = ? AND kind = ?').get(input.userId, input.jobId, input.kind) as any;
    const version = Number(latest?.version || 0) + 1;
    const createdAt = nowIso();
    const result = db.prepare('INSERT INTO application_documents (user_id, job_id, kind, version, content, status, created_at) VALUES (?,?,?,?,?,?,?)').run(
      input.userId, input.jobId, input.kind, version, input.content, input.status, createdAt
    );
    db.exec('COMMIT');
    return { id: Number(result.lastInsertRowid), version, status: input.status, created_at: createdAt, content: input.content };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function getPacketVersions(db: Db, userId: number, jobId: number): PacketVersion[] {
  positiveId(userId, 'userId');
  positiveId(jobId, 'jobId');
  return db.prepare('SELECT id, user_id, job_id, kind, version, content, status, created_at FROM application_documents WHERE user_id = ? AND job_id = ? ORDER BY kind, version').all(userId, jobId) as PacketVersion[];
}

export function updatePacketStatus(db: Db, userId: number, jobId: number, id: number, status: PacketStatus): PacketVersion | null {
  positiveId(userId, 'userId');
  positiveId(jobId, 'jobId');
  positiveId(id, 'id');
  if (!PACKET_STATUSES.has(status)) throw new Error('Invalid packet status');
  const current = db.prepare('SELECT * FROM application_documents WHERE user_id = ? AND job_id = ? AND id = ?').get(userId, jobId, id) as any;
  if (!current) return null;
  db.prepare('UPDATE application_documents SET status = ? WHERE user_id = ? AND job_id = ? AND id = ?').run(status, userId, jobId, id);
  return { ...current, status } as PacketVersion;
}

export function getApplicationActivity(db: Db, userId: number, jobId: number): ActivityRow[] {
  positiveId(userId, 'userId');
  positiveId(jobId, 'jobId');
  return db.prepare('SELECT id, user_id, job_id, type, occurred_at, payload, created_at FROM application_activity WHERE user_id = ? AND job_id = ? ORDER BY occurred_at, id').all(userId, jobId) as ActivityRow[];
}

export function applicationStats(db: Db, userId: number) {
  positiveId(userId, 'userId');
  const rows = db.prepare('SELECT job_id, type, occurred_at, payload FROM application_activity WHERE user_id = ? ORDER BY occurred_at, id').all(userId) as Array<{ job_id: number; type: ActivityType; occurred_at: string; payload: string }>;
  const projections = db.prepare(`SELECT job_id, state, updated_at FROM user_jobs WHERE user_id = ? AND state IN ('applied','interview','offer','rejected')`).all(userId) as Array<{ job_id: number; state: string; updated_at: string }>;
  const applied = new Map<number, number>();
  const legacyApplied = new Set<number>();
  const replies = new Map<number, number>();
  const interviewsByJob = new Set<number>();
  const offersByJob = new Set<number>();
  const rejectionsByJob = new Set<number>();
  for (const row of rows) {
    const payload = JSON.parse(row.payload || '{}');
    if (row.type === 'applied' && !applied.has(row.job_id)) applied.set(row.job_id, Date.parse(row.occurred_at));
    if (row.type === 'reply' && !replies.has(row.job_id)) replies.set(row.job_id, Date.parse(row.occurred_at));
    if (row.type === 'interview') {
      interviewsByJob.add(row.job_id);
      if (!replies.has(row.job_id)) replies.set(row.job_id, Date.parse(row.occurred_at));
    }
    if (row.type === 'outcome' && payload.outcome === 'offer') {
      offersByJob.add(row.job_id);
      if (!replies.has(row.job_id)) replies.set(row.job_id, Date.parse(row.occurred_at));
    }
    if (row.type === 'outcome' && payload.outcome === 'rejected') rejectionsByJob.add(row.job_id);
  }
  for (const row of projections) {
    if (!applied.has(row.job_id)) legacyApplied.add(row.job_id);
    if ((row.state === 'interview' || row.state === 'offer') && !replies.has(row.job_id)) replies.set(row.job_id, Date.parse(row.updated_at));
  }
  const responseDays = [...applied.entries()]
    .flatMap(([jobId, appliedAt]) => {
      const replyAt = replies.get(jobId);
      return replyAt != null && replyAt >= appliedAt ? [(replyAt - appliedAt) / 86_400_000] : [];
    })
    .sort((a, b) => a - b);
  const mid = Math.floor(responseDays.length / 2);
  const medianReplyDays = responseDays.length
    ? responseDays.length % 2 ? responseDays[mid] : (responseDays[mid - 1] + responseDays[mid]) / 2
    : null;
  const applicationIds = new Set([...applied.keys(), ...legacyApplied]);
  const applications = applicationIds.size;
  const replyCount = [...replies.keys()].filter((id) => applicationIds.has(id)).length;
  const denominator = applications;
  return {
    applications,
    replies: replyCount,
    interviews: interviewsByJob.size,
    offers: offersByJob.size,
    rejections: rejectionsByJob.size,
    replyRate: denominator ? Math.round((replyCount / denominator) * 100) : 0,
    replyRateNumerator: replyCount,
    replyRateDenominator: denominator,
    smallSample: denominator < 5,
    medianReplyDays,
  };
}

export function appendApplicationActivity(
  db: Db,
  input: { userId: number; jobId: number; type: ActivityType; occurredAt: string; payload: unknown }
): ActivityRow {
  positiveId(input.userId, 'userId');
  positiveId(input.jobId, 'jobId');
  if (!ACTIVITY_TYPES.has(input.type)) throw new Error('Invalid activity type');
  isoDate(input.occurredAt);
  let payload: string;
  try {
    payload = JSON.stringify(input.payload ?? {});
  } catch {
    throw new Error('Invalid activity payload');
  }
  if (payload.length > MAX_PAYLOAD_CHARS) throw new Error('Invalid activity payload: too large');
  const createdAt = nowIso();
  const result = db.prepare('INSERT INTO application_activity (user_id, job_id, type, occurred_at, payload, created_at) VALUES (?,?,?,?,?,?)').run(
    input.userId, input.jobId, input.type, new Date(input.occurredAt).toISOString(), payload, createdAt
  );
  return {
    id: Number(result.lastInsertRowid),
    user_id: input.userId,
    job_id: input.jobId,
    type: input.type,
    occurred_at: new Date(input.occurredAt).toISOString(),
    payload,
    created_at: createdAt,
  };
}
