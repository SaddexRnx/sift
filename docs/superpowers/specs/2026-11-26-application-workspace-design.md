# Sift Application Workspace — Design

**Status:** Approved for implementation  
**Date:** 2026-11-26

## Intent

Make Sift a useful end-to-end application workspace, not only a feed and scoring tool. For a selected job, the user should be able to prepare and verify job-specific documents and saved answers, record the application, track follow-ups and interview rounds, and learn from outcomes they actually report.

## What exists today

- SQLite stores the shared jobs corpus and private user data.
- `profiles` holds the source CV text and parsed CV facts; facts are re-derived from source text on save.
- `kits` stores one cover letter per user/job. Existing tailoring is CV-grounded but does not export a PDF.
- `answers` stores reusable user answers.
- `user_jobs.state` tracks a single current state. `events` records state transitions, but not document versions, interview rounds, notes, or reminders.
- Pipeline shows state columns and a letter Outbox. Insights groups current state counts by source, role, and score.
- Runtime target is local-first Node + SQLite, no server runtime dependencies, optional LLM, and a human-controlled final submission.

## Approaches considered

1. **Sift-generated, editable application packet (chosen):** preserve the original CV, build a job-specific ATS-friendly CV from source facts and user-approved edits, render it as PDF, and review it alongside the letter and answers. Extend the existing pipeline with application history, interview rounds, and reminders. Best fit for a complete workflow while keeping claims reviewable and not relying on fragile PDF editing.
2. **Edit the uploaded PDF in place:** rejected because arbitrary PDFs do not reflow reliably; edits can break layout and accessibility, and it does not fit the existing extracted-text-only code.
3. **Letter/answer pack without a tailored CV PDF:** a safe smaller step, but does not meet the explicit request to rewrite and tailor CVs.

## Goals

- Create a tailored CV PDF per job using a clean, selectable-text, ATS-readable Sift template; keep the uploaded/source CV unchanged.
- Let users review and edit proposed summary, experience bullets, and skills before producing the final PDF.
- Make the source of each reused or rewritten claim inspectable. Never silently add an unsupported qualification, metric, employer, date, credential, or skill.
- Keep rules-only/local preparation functional without an LLM key; if configured, model rewriting is explicit and opt-in, with source references, preview/diff, and user approval. The model never submits an application.
- Present the CV, cover letter, saved answers, and application-page link together as one per-job packet.
- Track application status changes, dated notes, interview rounds (date, type, notes, outcome), and user-set follow-up reminders.
- Provide statistics grounded in user-recorded applications and events, with small-sample warnings and clear denominators.
- Keep per-user records private on shared instances and preserve history for undo/audit where practical.

## Non-goals / anti-goals

- No auto-submit, background browser control, or form filling in this phase. The user remains responsible for the final application submission.
- No editing/replacing the original CV, inventing facts, or presenting model-generated content as verified.
- No scraping prohibited job-board sites or bypassing their controls.
- No recurring cloud service, hosted data dependency, or mandatory LLM spend.
- No attempt to claim reliable OCR or preserve the uploaded PDF's original visual layout.
- Avoid a sprawling generic CRM. Interview/follow-up features should directly support application preparation and learning.

## Proposed experience

### Per-job application workspace

Open a job from Feed or Pipeline to its application workspace. Show fit and job details, then a packet with clear preparation states:

1. **Tailored CV:** generate from the user's source profile and reviewed edits; display section-level changes and evidence links back to CV lines; allow edits; preview; export a selectable-text PDF. Versions are per user/job, named and timestamped. A later source-CV update must not silently mutate an already approved version.
2. **Cover letter:** reuse existing local draft/model path, show source evidence, allow edits, save version, preview/copy/download. Do not overwrite user edits when regenerating; explicitly create a new draft/version.
3. **Application answers:** show reusable answer memory and allow job-specific responses. Keep copied/saved answers user-controlled and source/history clear.
4. **Review checkpoint:** mark packet documents/answers as reviewed; provide a clear application-page link. User opens the employer page and submits independently. User can record “Applied” (date defaults to now but is editable) after submission.

A packet is not “ready” merely because text was generated. Document and answer review states are explicit. Empty/unavailable facts remain blank or flagged for the user; no invented placeholders.

### Application timeline and follow-up

Replace reliance on a lone current state with an append-only per-user/job activity history for state transitions, notes, follow-up reminders, interview rounds, and outcomes. Preserve `user_jobs.state` as the current-state projection for existing feed/pipeline queries. On existing applications, synthesize initial state history from current state and timestamps where possible without claiming unavailable detail.

Pipeline should offer both a clear stage overview and a focused application detail/timeline. A reminder is a local date/time record shown in Sift; no email/push service is required. Interview entries support multiple rounds, type/date, notes, and outcome. Rejection/offer/withdrawal are distinct outcomes; existing `rejected` remains supported.

### Statistics

Add application-specific Insights based on explicit `applied` events, reply/interview/offer/rejection outcomes, and timestamps. Show counts, reply/interview/offer rates, median response time where samples permit, stage conversion, and breakdowns by source/role/fit band and optionally packet version/status. Exclude saved-only jobs from application denominators. Use zero-safe math, label definitions, avoid causal claims, and show “small sample” warnings. Do not display illustrative/demo values in product.

## Data and privacy constraints

- Continue using SQLite and built-in Node capabilities where possible. New generated PDFs and version data stay beneath the configured local data directory, keyed by user and job; never expose filesystem paths or another user's data through routes.
- Store packet metadata and structured CV edits/version snapshots in SQLite; store binary PDF artifacts on disk or regenerate deterministically from the saved snapshot. Builder chooses storage after verifying atomic writes, backups, and cleanup behavior.
- Make routes consistently require an authenticated user and scope every lookup/write by user id plus job id. Validate sizes and IDs. Avoid placing full CV or document text in event payloads/logs.
- Any model-generated changes must retain provenance at field/bullet level, and unsupported claims must be rejected or shown as unverified, not labeled as fact.

## Implementation boundaries

- Extend existing `kits`, `answers`, `user_jobs`, and `events` thoughtfully; add migrations/tables only for structured document versions, timeline entries/interviews/reminders when current schema cannot model them without fragile JSON. Use additive, restart-safe SQLite migrations.
- Render a self-contained, selectable-text CV print view from the immutable saved snapshot and use the browser's native print-to-PDF flow. This avoids a server runtime PDF dependency; the saved structured snapshot, not a client-only blob, is the source of truth. Verify pagination and extracted text from the resulting PDF with the existing parser.
- Integrate workspace UI with existing `JobDetail`, `Pipeline`, `Profile`, and `Insights` rather than adding a disconnected parallel app. Preserve the existing warm monochrome/brass theme, keyboard/accessibility patterns, and reduced-motion behavior.
- Keep compatibility with existing API consumers and current pipeline states during rollout.

## Acceptance criteria

1. A user can generate a job-specific CV PDF without changing the original CV; output is readable, selectable text, paginates cleanly, and its saved version can be reproduced/downloaded.
2. Before approval, the user can inspect each changed section and its source evidence, edit or remove it, and see missing/unsupported job requirements called out without fabricated claims.
3. A user can review/edit/save a cover letter and answers in the same packet; regenerating a draft never silently destroys user edits.
4. The final application action is an external application-page link plus explicit user-recorded submission; no automatic submission occurs.
5. State changes, dated notes, multiple interview rounds, outcomes, and reminders are recorded and displayed in chronological order; current-stage views remain consistent.
6. Insights use explicit application/outcome events, state denominators plainly, handle empty/small samples, and agree with timeline data.
7. Tests cover PDF generation/extraction, evidence and version integrity, authorization isolation, migrations, status/event transitions, reminders/interviews, and statistics; frontend typecheck/build and existing tests remain green.

## Calls left to the builder

- Use browser-native print-to-PDF from a self-contained print view unless implementation testing demonstrates a blocker; do not add a server runtime dependency without revisiting the design.
- Decide exact additive schema and migration strategy after reviewing existing migration conventions; store immutable structured snapshots and regenerate the print view from those snapshots rather than treating PDF bytes as the source of truth.
- Decide first-release ordering within this cohesive workflow, prioritizing the job packet and PDF export before advanced analytics.
- Specify concrete statistical minimum-sample thresholds and local reminder timezone handling; expose definitions in the UI.
