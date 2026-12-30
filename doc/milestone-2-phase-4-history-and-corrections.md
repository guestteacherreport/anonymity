# Milestone 2, Phase 4: school year view, link correction

Not applied, not deployed, not tested in a browser or on a real database. Setup and rollover remain blocked.

## AI summaries

No access restrictions on school or teacher AI summaries: both are shown as before (client scope).

## School profile by year

After setup the public school page shows the current year, with a selector for other years and "All years" (the previous lifetime view). Figures and the review list follow the selection. A year with no activity shows zeros and no rating. Before setup the page is as before. No record is deleted or overwritten by this.

Year figures are as public as the lifetime figures are today. Review text keeps the per-school access rules.

## Correcting an admin's teacher link

Admin > Reports > **Teacher link**: history, then remove the link or move it to another teacher. A reason is required.

- Audit rows record the action, original and new teacher, who, when, evidence or reason, and whether an employment record existed. The service role can only read them.
- The previous teacher's figures are reduced by exactly that review.
- If the review was published, the previous teacher's AI summary and that year's summary are removed (the old text is kept in the audit row). The lifetime one is regenerated; if that fails it stays empty. The year one returns at its next scheduled refresh.
- Only admin links can be corrected. A teacher matched when the review was submitted cannot be changed here.

This replaces the Phase 3 "there is no unlink" note.

## Open decisions

1. Should signed-out visitors be limited to the current year? The investigation proposed it; not done, since lifetime figures are public anyway.
2. Should Browse Schools and the admin school page also show the current year? Only the public school page does.

## To verify

- **PostgreSQL:** apply on an isolated copy; two admins correcting at once; correction during rating approval.
- **API:** `correct_report_teacher_link` through PostgREST; the year parameter before and after setup.
- **Browser:** year selector, Teacher link dialog.
- **Concurrency:** a summary that finishes generating after a correction is now discarded (`save_teacher_summary`). Verify with two real sessions.
