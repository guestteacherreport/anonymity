# Milestone 2: School Years admin and foundation rules

Code and migration in the repository only. **Nothing has been applied to any database, committed or deployed.** Data model: `milestone-2-phase-1-data-model.md`.

## Release order

1. Run the pre-apply checks (below) and rehearse the migration on a copy of the database.
2. Apply the migration in a quiet window (it locks `reports` briefly), then deploy the code. Code without the migration shows "not available yet" on the page, and submission skips the school-year rules.
3. Initial setup stays blocked until yearly statistics, past-year screens and rollover are released.

## The setup gate

`lib/schoolYearReadiness.ts`. Setup opens only when **both** are true: every entry in `SETUP_PREREQUISITES` is `true` (changed in the commit that ships the feature), and the server has `SCHOOL_YEAR_SETUP_ENABLED=true`. The API refuses otherwise; the page only displays the answer. Preview stays available.

The gate is in the application. Someone with SQL access can still call `initialize_school_years()` directly.

## Rules after setup

| Case | Result |
|---|---|
| Date in the current year, not in the future | Accepted. A typed new name creates a teacher |
| Date in another configured year, not in the future | Accepted. Never creates a teacher |
| Date in a year that isn't configured, past or future | Refused; nothing saved |
| Future date, or invalid or missing date | Refused; nothing saved |
| Selected teacher recorded at that school in that year | Linked |
| Current year, teacher is at the school now | Linked |
| Other year, teacher is at the school now but not recorded then | Accepted with the name only; not linked |
| Selected teacher unrelated to the school | Refused (also before setup) |
| Typed name matching one teacher recorded there that year | Linked to that teacher |

The database also refuses a report with no configured year once setup has run.

**Consequence to know:** setup records memberships for the current year only. Late reviews for earlier years are therefore stored with the teacher's name but not linked to a teacher record, and do not count in teacher ratings. They still count for the school.

## Adding a year

Preview (`/api/admin/school-years/preview`), type the year to confirm, add. The database recounts under a lock and refuses if the number changed. Only reports with no year are assigned; an assignment is never overwritten. Before setup, adding a year writes to no report. `school_years.reports_assigned_count` records how many were assigned.

## Teacher review access

A review is readable according to the school it was written for, not where the teacher works now. Admins read all; guest teachers read all schools except those they were revoked from.

Not changed: a teacher's public counts, rating and AI summary cover all of that teacher's reports across schools.

## Deletion

- A teacher with reports or calendar events cannot be deleted (both admin routes; the database also refuses reports).
- A school with teachers, reports or history cannot be deleted. Bulk, CSV and import-batch deletes delete nothing and name up to ten blocked schools.

## Rollback

Allowed only while nothing has been stored: no year, membership, setup record, statistics or report year. Otherwise it refuses and says why. After that, fix forward or restore a backup.

## Lock order

The `reports` table, then the advisory lock `gtr:school_year`, then rows. Setup and adding a year take `reports` in `EXCLUSIVE` mode, which lets reads continue and holds back report writes and rating aggregation until they commit. Deadlocks cannot be reproduced in the test engine (one connection): rehearse approval and submission during setup on a real copy.

One case remains: deleting a school that has teachers while setup runs can deadlock. One side is aborted; nothing is left half-done.

## Rollover: design for Phase 4 (not built)

The current year must only change through one database function, in one transaction:

1. Lock `reports` (`EXCLUSIVE`), then the advisory lock.
2. Require a configured year starting one year after the current one, not already in `school_year_rollovers`.
3. Insert a membership in it for every teacher with a school, inactive included. Keep all earlier rows.
4. Clear `is_current` on the old year, then set it on the new one.
5. Record it in `school_year_rollovers` with counts and the admin.

It needs a read-only preview, a typed confirmation and a recount. Because `schools` and `teachers` hold lifetime totals, current-year screens must read `school_year_stats` and `teacher_year_stats` before a rollover is allowed.

Until it exists, after 31 July the stored current year is out of date: newer dates are refused unless the year is added, accepted ones create no teacher, and teachers added by an admin are still recorded in the old year.

## Correcting a wrong teacher-school record: assessment (not built)

The admin screen already refuses to move a teacher who has reports or events. For a teacher with none, a move is recorded as a transfer, so a data-entry mistake becomes history and blocks deleting the wrong school.

Smallest safe version: an explicit admin-only "correct school" action, allowed only when the teacher has no reports or events, which removes the mistaken current-year row and records who, when, from, to and why. Correcting a school on existing reports is a separate decision. Suggested for the transfer phase.

## Pre-apply checks (read-only, for whoever has database access)

```sql
-- Teacher and school disagree on existing reports.
select r.id, r.school_id, r.teacher_id, t.school_id as teacher_school
  from reports r join teachers t on t.id = r.teacher_id
 where t.school_id is distinct from r.school_id;

-- Reports pointing at a teacher that no longer exists.
select id, teacher_id from reports r
 where teacher_id is not null and not exists (select 1 from teachers t where t.id = r.teacher_id);

-- Triggers on the tables the migration touches.
select event_object_table, trigger_name, event_manipulation from information_schema.triggers
 where event_object_table in ('reports', 'teachers', 'schools');
```

Also run the investigation document's Appendix A query. Confirm after applying: the API's statement and lock timeouts, that setup finishes within them, and that the typed-name lookup (`teacher_school_years` joined to `teachers`) works through the API.

## Decisions for the client

1. Decided: name only, not linked; an admin can link later (see the Phase 3 note).
2. Should setup be refused while some existing reports can't be assigned (bad or unconfigured dates)? Today they stay without a year.
3. Decided: yes, they follow the teacher across schools and years.
4. Limit the first current year to the calendar year (±1)? Any year from 2000 is accepted.
5. Delete a year added by mistake? (No button today.)
6. Are all teacher records genuine? Setup records every teacher with a school.
7. Approve the "correct school" action.

## Verification

- Database tests run on PGlite (in memory, stand-in schema). At 131,329 schools and 128,866 teachers with no reports: preview 41 ms, setup 2.9 s (`GTR_SCALE_TESTS=1`). Production will differ.
- Not verified: the real database, two sessions at once, anything in a browser.
