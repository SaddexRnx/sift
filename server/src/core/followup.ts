/**
 * Follow-ups, scheduled from facts.
 *
 * Silence after an application is the normal case, and the difference between
 * a process that continues and one that dies is usually one polite message at
 * the right moment. The cadence below is deliberately small — two nudges and a
 * thank-you — because a third unprompted email reads as pressure, not interest.
 */
import { getDb } from '../db.ts';
import { companyName } from './evidence.ts';

export type FollowUpStep = 'first_nudge' | 'second_nudge' | 'final_note' | 'thank_you';

export type FollowUp = {
  jobId: number;
  title: string;
  company: string;
  state: string;
  appliedAt: string;
  daysSince: number;
  step: FollowUpStep;
  label: string;
  dueAt: string;
  dueInDays: number;
  overdue: boolean;
  channel: 'email' | 'linkedin';
  suggestion: string;
};

const DAY = 86_400_000;

const STEPS: Array<{ step: FollowUpStep; afterDays: number; label: string; suggestion: string }> = [
  {
    step: 'first_nudge',
    afterDays: 7,
    label: 'One week: confirm it arrived',
    suggestion: 'Two short paragraphs: confirm the application arrived, restate the single strongest line of evidence, and stop. No attachment, no apology.',
  },
  {
    step: 'second_nudge',
    afterDays: 14,
    label: 'Two weeks: add something new',
    suggestion: 'Follow up only with new information, like a shipped project, a relevant piece of work. "Just checking in" gives the reader nothing to answer.',
  },
  {
    step: 'final_note',
    afterDays: 30,
    label: 'One month: close the loop',
    suggestion: 'A final short note, then mark it closed if nothing comes back. The effort is worth more on a live posting than on a silent one.',
  },
  {
    step: 'thank_you',
    afterDays: 2,
    label: 'After the interview: thank you',
    suggestion: 'Within a day: thank them, name one thing you learned, and add one thing you would have said with more time. Two paragraphs, no more.',
  },
];

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

/**
 * The next honest action for every application in play. A step counts as
 * handled when a note or reply was recorded after it fell due; nothing is
 * guessed from silence.
 */
export function followUpsFor(userId: number, now: Date = new Date()): FollowUp[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT j.id, j.title, j.company, j.remote, uj.state, uj.updated_at,
              (SELECT MIN(a.occurred_at) FROM application_activity a
                 WHERE a.user_id = uj.user_id AND a.job_id = j.id AND a.type = 'applied') AS applied_at,
              (SELECT MAX(a.occurred_at) FROM application_activity a
                 WHERE a.user_id = uj.user_id AND a.job_id = j.id AND a.type IN ('note','reply')) AS last_touch_at,
              (SELECT MAX(a.occurred_at) FROM application_activity a
                 WHERE a.user_id = uj.user_id AND a.job_id = j.id AND a.type = 'interview') AS interview_at
         FROM user_jobs uj JOIN jobs j ON j.id = uj.job_id
        WHERE uj.user_id = ? AND uj.state IN ('applied','interview','offer')`
    )
    .all(userId) as any[];

  return followUpsFromRows(rows, now);
}

/**
 * The cadence itself, over rows rather than a database — so the rule that
 * decides when a nudge is due can be tested without a file on disk.
 */
export function followUpsFromRows(rows: any[], now: Date = new Date()): FollowUp[] {
  const out: FollowUp[] = [];
  for (const row of rows) {
    const anchor = Date.parse(row.applied_at || row.updated_at || '');
    if (!Number.isFinite(anchor)) continue;
    const lastTouch = row.last_touch_at ? Date.parse(row.last_touch_at) : NaN;
    const interviewed = row.interview_at ? Date.parse(row.interview_at) : NaN;

    // The thank-you is the only step anchored to the interview, and it comes
    // before the month-later note in importance.
    const steps = STEPS.filter((s) => (s.step === 'thank_you' ? Number.isFinite(interviewed) && row.state === 'interview' : s.step !== 'thank_you'));
    const base = Number.isFinite(interviewed) && row.state === 'interview' ? interviewed : anchor;

    const pending = steps
      .map((step) => ({ step, due: (step.step === 'thank_you' ? base : anchor) + step.afterDays * DAY }))
      // A recorded note/reply after the due date means this step was handled.
      .filter(({ due }) => !(Number.isFinite(lastTouch) && lastTouch >= due));
    // After a long silence every nudge is overdue; the useful one is the most
    // recent, not the first the person already missed.
    const overdue = pending.filter(({ due }) => due <= now.getTime());
    const chosen = overdue.length ? overdue[overdue.length - 1] : pending[0];
    if (chosen) {
      const { step, due } = chosen;
      const daysSince = Math.floor((now.getTime() - anchor) / DAY);
      out.push({
        jobId: Number(row.id),
        title: String(row.title || ''),
        company: companyName(row as any) || String(row.company || ''),
        state: String(row.state || ''),
        appliedAt: iso(anchor),
        daysSince,
        step: step.step,
        label: step.label,
        dueAt: iso(due),
        dueInDays: Math.ceil((due - now.getTime()) / DAY),
        overdue: due <= now.getTime(),
        channel: 'email',
        suggestion: step.suggestion,
      });
      break; // one action at a time per application
    }
  }

  return out.sort((a, b) => Number(b.overdue) - Number(a.overdue) || Date.parse(a.dueAt) - Date.parse(b.dueAt));
}

export function dueFollowUps(userId: number, withinDays = 0, now: Date = new Date()): FollowUp[] {
  return followUpsFor(userId, now).filter((f) => f.dueInDays <= withinDays);
}
