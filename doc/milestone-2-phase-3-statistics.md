# Milestone 2, Phase 3: yearly statistics, teacher history, unlinked reviews

Not applied, not deployed, not tested in a browser or on a real database. Setup and rollover remain blocked.

## Decisions applied

- **Late reviews without evidence:** saved under their school and year with the typed name and no teacher record. They count for the school, never for a teacher. An admin can link them later.
- **Teacher history follows the teacher:** the teacher's counts, rating and AI summary combine verified reviews from all schools and years. A school shows only its own.

## Rules for counts, ratings and summaries

A review is used only if it is approved, published, in the new format and not feedback-only; for a teacher it must also be linked. AI summaries now follow this too: legacy (V1) text is no longer sent to them. Stored summaries are not regenerated.

## What is stored

- `schools` / `teachers` columns: totals across all years, as before.
- `school_year_stats` / `teacher_year_stats`: one row per year with activity, recalculated by a trigger on `reports`. Setup fills them for ratings already counted.
- Yearly AI summaries: same schedule (2, 5, 8 ...) on the year's total. Failures are logged only; the retry button does not cover them. No screen shows yearly data yet.

## Linking a review

Admin > Reports > **Link teacher** (reviews with a typed name and no teacher; not feedback-only). If the teacher has no record at that school in that year, the admin must describe the evidence. Every action is kept in an audit trail. No employment record is created and the typed name is kept. Correction: see the Phase 4 note.

## Deploy order

The changes are appended to `20261229000000_school_year_foundation.sql` (and its rollback). Code deployed before the migration: linking answers "not available", yearly summaries do nothing, and the V1 summary filter takes effect at once.

## Still open

1. Teacher AI summaries: no access restriction (client scope).
2. School lifetime figures stay all-years. The investigation proposed showing the current year instead; not done.
3. Unlinked names still show on the school page, as plain text.
4. `SETUP_PREREQUISITES["Yearly statistics"]` stays `false` until this phase is reviewed.

## To verify

- **PostgreSQL:** apply on an isolated copy; concurrent approval and linking; setup time with many counted reports (the trigger recalculates once per counted report).
- **API:** `link_report_teacher` through PostgREST (errors and the "not installed" code); teacher search used by the dialog.
- **Browser:** the Link teacher dialog; the school page with an unlinked review.
