# Milestone 2, Phase 1: school-year data model

Code and migration in the repository only. **Nothing has been applied to any database, committed or deployed.** Background: `milestone-2-school-year-investigation.md`. Updated after the independent review; the current rules, rollback and release order are in `milestone-2-phase-2-school-years-admin.md`.

## What exists now

| Piece | File |
|---|---|
| Migration (additive) | `supabase/migrations/20261229000000_school_year_foundation.sql` |
| Guarded rollback | `supabase/rollback/20261229000000_school_year_foundation_down.sql` |
| Data access and validation | `lib/schoolYearRecords.ts` |
| Tests | `tests/school-year-records.test.mjs`, `tests/school-years-db.test.mjs` |

### Model

| Object | Meaning |
|---|---|
| `school_years` | One row per year, 1 August to 31 July; label and dates generated from the start year; at most one current |
| `teacher_school_years` | Teacher at school in a year. One open row per teacher per year; a transfer closes one and opens another |
| `school_year_stats`, `teacher_year_stats` | Yearly ratings, counters and AI summary. **No row means a clean record.** Nothing writes these yet |
| `school_year_rollovers` | Set-up and rollover history with counts |
| `reports.school_year_id` | Set by the database from the Date of Assignment |

Schools get no row per year until they have activity. Every school still has a record for every year: an absent row reads as zero. If the client needs physical rows for all 131,329 schools, that is one extra insert in the rollover.

## How existing records are preserved

- Running the migration adds tables, one nullable column, indexes, functions and triggers. It updates and deletes no row.
- `schools.school_year` stays until the new feature is live and verified.
- School and teacher ids are untouched; history points at them.
- Set-up fills `reports.school_year_id` from the Date of Assignment (configured years only, test reports included). Adding a year after set-up does the same for that year, only after an admin confirms the count.
- Apart from that column, set-up only inserts. A test compares schools, teachers and reports before and after.

## How the first current year is established

The migration creates **no** year. Until set-up runs, the new triggers do nothing and the app behaves as before.

Set-up is one call, `initialize_school_years(<start year>, <admin id>)`, through `initializeSchoolYears()` in the data layer. In one transaction it creates the year, makes it current, assigns existing reports to their years, records a membership for every teacher with a school (inactive included) and logs the counts. A second call is refused. The year is an argument because it is a client decision.

After that the current year changes only through rollover (not built yet).

## Release order and effect on existing flows

See the Phase 2 document. Still open for later phases: yearly statistics and filtered AI summaries (Phase 3); past-year teacher list, year selector and CSV School Year column (Phase 4); transfer and correction actions.

## Verification

- Database tests ran on PGlite (PostgreSQL 19, in memory) against a minimal stand-in schema (`tests/helpers/school-year-base-schema.sql`), with the earlier report migrations applied first.
- **Not verified:** the real database and its Postgres version, its full constraints and triggers, two sessions running at once (PGlite has one connection), migration duration at full size, any browser behaviour.

Run the database tests (PGlite is not a project dependency):

```
npm install --prefix <scratch folder> @electric-sql/pglite
PGLITE_DIR=<scratch folder> node --experimental-strip-types --test tests/school-year*.test.mjs
```

## Decisions and next steps

See the Phase 2 document.
