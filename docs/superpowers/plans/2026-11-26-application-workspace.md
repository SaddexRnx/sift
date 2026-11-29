# Application Workspace Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a supervised per-job application workspace in Sift for evidence-backed tailored CV PDFs, cover letters and answers, application/interview/follow-up history, and trustworthy outcome insights.

**Architecture:** Keep source CV and private application data in the existing SQLite-backed user profile. Add immutable, versioned per-job packet snapshots and an append-only activity timeline. Generate print-ready CV HTML in the browser and let the browser's native print-to-PDF save it, avoiding a server runtime PDF dependency; integrate packet review into JobDetail/Pipeline and event-based analytics into Insights.

**Tech Stack:** Existing Node 22+ `node:sqlite` server, TypeScript/React/Vite web app, browser print CSS, built-in `node:test`; no new server runtime dependency.

**Spec:** `docs/superpowers/specs/2026-11-26-application-workspace-design.md`

## Global Constraints

- Continue using local-first SQLite and built-in Node capabilities; no server runtime dependency.
- Keep uploaded/source CV unchanged and preserve immutable, per-job approved versions.
- No silent unsupported CV claims; show provenance for generated/reordered content and require human review.
- Rules-only preparation works without a model key; model rewriting remains explicit and opt-in.
- No automated form filling or application submission; final submission is the user's action.
- Scope all private data by authenticated `user_id`, and avoid full CV/document text in logs or event payloads.
- Preserve existing API consumers and `user_jobs.state` current-state projection.
- Keep existing black/white theme, keyboard accessibility, and reduced-motion behavior.

## Review Focus

- A source CV with no recognized headings, unusual formatting, or Unicode names: preserve every source line and avoid dropping content. Test in Task 2.
- HTML-significant or script-like text in CV/job fields: escape it in preview/print output. Test in Task 3.
- Repeated draft/regenerate after user edits: do not overwrite or mutate prior snapshots. Test in Task 1/2.
- Cross-user document/timeline IDs and malformed dates or oversized bodies: reject without disclosing records. Test in Task 1/4.
- Empty, small, or contradictory outcome histories: zero-safe rates and explicitly labeled denominators; test in Task 6.

---

## File Map

- Modify `server/src/db.ts`: additive tables/indexes for packet versions and activity, with repeat-safe migration.
- Create `server/src/core/application.ts`: packet version and activity validation/helpers that can be tested without HTTP.
- Modify `server/src/app.ts`: authenticated APIs for packet documents and activity; keep current state projection/API compatibility.
- Modify `server/src/tests.ts`: SQLite/API-adjacent core regression coverage for versioning, authorization-relevant helpers, event shapes and analytics.
- Create `web/src/core/cvDocument.ts`: pure helpers to create safe print HTML from an approved immutable CV snapshot.
- Create `web/src/components/ApplicationPacket.tsx`: per-job documents/answers/review/export actions.
- Modify `web/src/pages/JobDetail.tsx`, `web/src/components/TailorPanel.tsx`, `web/src/pages/Pipeline.tsx`, and `web/src/pages/Insights.tsx`: compose packet and workflow, timeline actions and event-based insights.
- Modify `web/src/styles.css`: responsive packet/timeline presentation and print-only CV styles.
- Add no package dependencies unless the native print approach proves infeasible; if changed, stop and revise this plan before adding a PDF package.

## Task 1: Packet snapshots and additive data model

**Files:** `server/src/db.ts`, `server/src/core/application.ts`, `server/src/tests.ts`

**Interfaces:**
- Produces `savePacketVersion(db, { userId, jobId, kind, content, status }) -> { id, version, status, createdAt }` and `getPacketVersions(db, userId, jobId) -> PacketVersion[]`.
- Produces `appendApplicationActivity(db, { userId, jobId, type, occurredAt, payload }) -> ActivityRow`; allowed types are `applied`, `state`, `note`, `interview`, `reminder`, `outcome`.
- Packet kinds are `tailored_cv`, `cover_letter`, and `application_answers`; statuses are `draft`, `reviewed`, and `used`.

- [ ] **Step 1: Add failing tests for per-user/job version isolation and immutable version numbering.** Assert first saved version is 1, saving a changed snapshot creates version 2, and the prior content remains byte-for-byte unchanged; another user/job cannot retrieve it.
- [ ] **Step 2: Run `cd sift && npm test`; confirm the new tests fail before implementation.**
- [ ] **Step 3: Add repeat-safe SQLite tables and indexes for `application_documents` and `application_activity`.** `application_documents` stores user/job, kind, monotonically increasing version, JSON/text snapshot, status, and timestamps; unique `(user_id, job_id, kind, version)`. Activity stores user/job, type, ISO occurrence time, bounded JSON payload, creation time; index `(user_id, job_id, occurred_at)`.
- [ ] **Step 4: Implement version and activity helpers in `server/src/core/application.ts`.** Validate allowed kind/status/type, positive IDs, bounded content and payload, and valid ISO timestamps; serialize writes transactionally. Preserve previous versions, never update an existing version's content.
- [ ] **Step 5: Re-run `cd sift && npm test`; confirm the isolation, append-only and invalid-input tests pass.**

## Task 2: Evidence-backed tailored CV and packet APIs

**Files:** `server/src/core/application.ts`, `server/src/app.ts`, `server/src/tests.ts`

**Interfaces:**
- `POST /api/jobs/:id/application-documents/:kind/draft` returns a new draft snapshot and provenance metadata.
- `GET /api/jobs/:id/application-documents` returns only the authenticated user's versions and review state.
- `PUT /api/jobs/:id/application-documents/:kind` saves an explicit new version; `POST .../:kind/review` marks that exact version reviewed; `POST .../:kind/used` records the version used for an application.
- `GET /api/jobs/:id/application-answers` returns saved answer memory plus job-specific packet answers. `PUT /api/jobs/:id/application-answers` saves job-specific answers as a version.
- Existing `/api/jobs/:id/kit` endpoints remain compatible; the new packet APIs become the versioned path for new UI flows.

- [ ] **Step 1: Write failing tests for CV draft provenance and version safety.** Given a profile/job, assert source CV lines are represented unchanged, selected evidence references valid original line numbers, unsupported posting skills are not inserted as experience, and a second draft preserves the first approved snapshot.
- [ ] **Step 2: Run `cd sift && npm test`; confirm the tests fail.**
- [ ] **Step 3: Implement deterministic tailoring in `server/src/core/application.ts`.** Split source CV into heading-led sections where confidently recognized; preserve all text and order in a verbatim fallback section when headings are unknown. Rank/select relevant evidence using existing `postingSkills` and `cv_facts` line quotes. Store original text, section content, source line references, job ID, source-CV hash, and draft time in each snapshot. Never auto-insert a posting requirement as a user fact. Cover letter drafting can call existing `draftLocalLetter`; a model rewrite requires an explicit request, the configured-provider check, and a fresh version.
- [ ] **Step 4: Add authenticated, user/job-scoped packet and answer routes in `server/src/app.ts`.** Verify the job exists; reject foreign version IDs, invalid kind/status, malformed JSON, and content over 120 KB. Mark review/used via append-only status transitions or a new immutable version as appropriate; never mutate snapshot content.
- [ ] **Step 5: Extend tests for unauthenticated access, cross-user version access, invalid job IDs, oversized content, and explicit regeneration behavior.**
- [ ] **Step 6: Run `cd sift && npm test`; confirm all old and new server tests pass.**

## Task 3: Print-ready CV/PDF export

**Files:** `web/src/core/cvDocument.ts`, `web/src/components/ApplicationPacket.tsx`, `web/src/styles.css`, `server/src/tests.ts` or a focused web core test file

**Interfaces:**
- `buildCvPrintHtml(snapshot: TailoredCvSnapshot) -> string` returns a self-contained, escaped HTML document with semantic CV sections and print CSS.
- `ApplicationPacket` opens a print preview for a specific saved snapshot; “Save as PDF” invokes `window.print()` only after the user selects a reviewed version.

- [ ] **Step 1: Add failing tests for escaping, Unicode preservation, deterministic output, and fallback-section text preservation.** Test strings containing `<script>`, `&`, non-Latin names, and long CV sections.
- [ ] **Step 2: Run the focused test and confirm it fails before implementation.**
- [ ] **Step 3: Implement `buildCvPrintHtml` as a pure function.** Escape all text nodes, include no user-controlled HTML, use browser/system sans-serif fonts, semantic headings/lists, page-break-safe sections, repeated print headers/footers where supported, and hide app controls in `@media print`. Keep selectable text; no rasterization or remote assets.
- [ ] **Step 4: Add print preview and explicit Save as PDF action in `ApplicationPacket.tsx`.** The action is disabled until a version is reviewed; label clearly that the browser's print dialog will save to PDF. Opening print must not change approval state or mark the document used.
- [ ] **Step 5: Run unit tests, `cd sift/web && npx tsc --noEmit && npx vite build`; verify clean outputs.**
- [ ] **Step 6: Browser-check one 1-page and one multi-page fixture in dark/light app themes and print preview; confirm no controls in print and all text selectable.**

## Task 4: Application packet UI and explicit apply recording

**Files:** `web/src/components/ApplicationPacket.tsx`, `web/src/pages/JobDetail.tsx`, `web/src/components/TailorPanel.tsx`, `web/src/api.ts`, `web/src/styles.css`, `server/src/app.ts`, `server/src/tests.ts`

**Interfaces:**
- The packet presents tailored CV versions, existing cover-letter functionality, job-specific answer memory, evidence, review state, and external application link.
- `POST /api/jobs/:id/application-activity` with `{ type: 'applied', occurredAt, payload: { documentVersionIds } }` records user-reported submission and projects `user_jobs.state='applied'`.

- [ ] **Step 1: Add a failing route test that explicit applied activity updates current state and records selected version IDs without changing existing versions.**
- [ ] **Step 2: Implement the applied-event route; reject if document IDs belong to a different user/job or are not reviewed.** An external application page is linked separately; this route is called only when the user confirms they submitted.
- [ ] **Step 3: Build packet UI using existing JobDetail/TailorPanel data and API patterns.** Include editable text with Save as new version, section-level source evidence, unresolved requirements, explicit “Mark reviewed,” copy/edit answers, draft version history, and `target=_blank` employer link. Avoid destructive regen; confirm before generating a new version if unsaved edits exist.
- [ ] **Step 4: Add “I applied” confirmation with editable date and selected document versions; do not infer application from opening or copying.** On confirmation, write activity and refresh Pipeline/Insights.
- [ ] **Step 5: Test frontend typecheck/build and exercise draft → edit → review → PDF print → explicit applied recording in a browser.** Confirm original profile CV remains unchanged.

## Task 5: Timeline, interviews, outcomes, and reminders

**Files:** `server/src/core/application.ts`, `server/src/app.ts`, `server/src/tests.ts`, `web/src/pages/Pipeline.tsx`, `web/src/pages/JobDetail.tsx`, `web/src/components/ApplicationPacket.tsx`, `web/src/styles.css`

**Interfaces:**
- `GET /api/jobs/:id/application-activity` returns chronological user/job activity and reminder state.
- `POST /api/jobs/:id/application-activity` accepts `state`, `note`, `interview`, `reminder`, or `outcome` with bounded type-specific payloads.
- `POST /api/jobs/:id/application-reminders/:activityId/done` marks a reminder complete without deleting its history.

- [ ] **Step 1: Add failing tests for chronological activity, multiple interview rounds, reminder completion, current-state projection, timezone/invalid-date rejection, and user/job isolation.**
- [ ] **Step 2: Implement timeline routes and projection.** Keep `user_jobs.state` synchronized for supported stage/outcome changes and emit existing `events` rows for compatibility; never store full CV/letter content in the activity payload. Store reminder datetimes as UTC ISO instants plus the user's entered timezone for display.
- [ ] **Step 3: Add timeline UI to JobDetail/Pipeline with dated notes, interview rounds (date/type/notes/outcome), follow-up reminders, completion state, and distinct offer/rejection/withdrawal outcomes.** Existing state columns remain usable.
- [ ] **Step 4: Add a local “due/upcoming” reminders panel to Pipeline; no email, push, or background scheduler.** Handle empty states and dates consistently in the user’s local timezone.
- [ ] **Step 5: Run `cd sift && npm test` plus web typecheck/build; browser-check adding two interview rounds, completing a reminder, and viewing the same history after reload.**

## Task 6: Event-based application statistics

**Files:** `server/src/app.ts`, `server/src/tests.ts`, `web/src/pages/Insights.tsx`

**Interfaces:**
- Extend `/api/insights` with `applications`, `replies`, `interviews`, `offers`, `rejections`, `replyRate`, `medianReplyDays`, stage conversion, and grouped breakdowns. Every rate includes numerator/denominator and a `smallSample` flag (`denominator < 5`).
- Existing source/role/score statistics remain available during transition; application-specific metrics use explicit applied/outcome activity, not current state alone.

- [ ] **Step 1: Add failing aggregation tests for no applications, exactly one application, repeated state changes, duplicate timeline events, mixed outcomes, and missing timestamps.** Rates must be zero-safe; unique applications count once; the denominator includes only explicitly applied jobs; reply means a recorded recruiter reply or an interview/offer event.
- [ ] **Step 2: Implement event-backed aggregation in a pure helper or parameterized SQL and test it against event fixtures.** Compute median response duration only when both applied and first reply timestamps exist; label the cohort and omit unavailable values rather than guessing.
- [ ] **Step 3: Update Insights UI with clear definitions, denominators, sample warnings, and no causal language.** Keep existing provider-health reporting separate from application outcomes.
- [ ] **Step 4: Run server tests, web typecheck/build, and compare UI totals with a seeded timeline fixture.**

## Task 7: Migration, integration, and full verification

**Files:** `server/src/db.ts`, `server/src/tests.ts`, `web/src/pages/Feed.tsx` only if needed for navigation continuity, `README.md`

- [ ] **Step 1: Add migration regression coverage using a pre-feature SQLite schema and verify migration twice is safe.** Existing profiles, kits, answers, user_jobs, and events remain readable after upgrade.
- [ ] **Step 2: Verify the complete flow on a disposable test account:** save job → draft tailored CV/letter/answers → inspect evidence → edit/save version 2 → review → print to PDF → record applied → log interview and follow-up → record outcome → verify Insights counts.
- [ ] **Step 3: Run `cd sift && npm test`, `cd sift/web && npx tsc --noEmit`, and `cd sift/web && npx vite build`; fix regressions and rerun all three.**
- [ ] **Step 4: Verify browser console, mobile layout, light/dark themes, keyboard-only packet review, reduced motion, PDF output text extraction, cross-user isolation, and absence of automatic submission.**
- [ ] **Step 5: Update README with packet behavior, PDF save flow, local reminder semantics, and data/privacy boundaries.**

## Self-review / spec coverage

- Goals and non-goals: Tasks 2–5, especially explicit review and no auto-submit.
- CV evidence/provenance and immutable versions: Tasks 1–3.
- Cover letter and job-specific answers: Tasks 2 and 4; preserves current kit API.
- Human-controlled application recording: Task 4.
- Timeline, interview rounds, outcomes, reminders: Task 5.
- Event-based, small-sample-safe statistics: Task 6.
- SQLite migration, auth/privacy, compatibility, tests and docs: Tasks 1, 2, 5, 7.
- Accessibility/responsive/theme/reduced motion: Tasks 3, 4, 5, 7.

Implementation order is intentionally sequential at subsystem boundaries; packet persistence/interfaces land before UI, and the event model lands before analytics. There are no newly authorized implementations or dependencies in this plan itself.
