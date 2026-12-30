# Milestone 2: School Year History, Rollover and Duplicate Schools

**Read-only investigation, 2026-12-28.** Code at commit `7639d82`. Nothing in the application or database was changed. Nothing is to be implemented until this is reviewed and approved.

## Read this first

| # | Finding | Why it matters |
|---|---|---|
| 1 | Production has **128,866 teachers**, not about 23,000. 23,037 were created before 2026-11-17; 105,829 since. | "Teachers must be kept unchanged" needs the client to confirm which set is meant. The design below handles either. |
| 2 | Production has **3 reports**, not 16. They are ids 46–48, test reports created on 2026-12-28 (2 approved and published, 1 rejected). | The 16 test reviews named in the requirements are no longer there. This investigation did not remove them. Ids 34–45 were already absent earlier on 2026-12-28. Please find out what happened and whether a backup holds them. |
| 3 | School 77653 and teacher 116147 publicly show those test reviews, including AI summaries. | Clean up under a separate approval, ideally before launch. |
| 4 | 131,305 schools say school year **2025-2026** and 24 say 2026-2027, although the calendar year is 2026-2027. | The starting "current school year" must be decided, not copied from this field. |
| 5 | Three things would break or misattribute data if years were simply bolted on: the report form auto-creates teachers, access to a teacher's reviews follows the teacher's *current* school, and ratings are lifetime running totals. | These drive the design. |

## Verification status

| Verified how | What |
|---|---|
| Code and migrations at HEAD | Workflows, queries, access rules, delete paths |
| Live, GET requests only (2026-12-28) | Tables, columns, types, primary and foreign keys, function names, row counts, duplicate counts |
| Earlier read-only catalog check (2026-11-16), not re-run | `reports.school_id` and `teachers.school_id` are NO ACTION; `school_access_requests` cascades |
| **Not verified** | Current indexes, unique and check constraints, delete rules, triggers, RLS policies, bodies of `get_unique_school_count*`, backup / point-in-time recovery plan, API statement timeout |

No tests were run. Appendix A has a read-only query that closes most of the unverified items.

---

## 1. Existing architecture and database structure

Next.js 16 on Vercel, Supabase Postgres, NextAuth. API routes use the service-role key, so **each route enforces its own permissions**; RLS does not protect them. Roles: `admin`, `guest_teacher`. Two crons: event reminders (hourly) and report publishing (daily).

| Table | Rows | Relevant fields | Links |
|---|---|---|---|
| `schools` | 131,329 | identity and address, `school_year` (text), lifetime counters (`total_reports`, `*_yes/no/maybe`, sentiment counts, `high_risk_reports`), `rating_sum`, `rating_review_count`, `rating_avg` (generated), `calculated_risk`, `ai_summary`, `teacher_count` (stale, unused) | — |
| `teachers` | 128,866 (26 inactive) | `name`, `school_id`, `status` 1/0, location, lifetime counters, `rating_*`, `risk`, `ai_summary` | `school_id` → schools |
| `reports` | 3 | `school_id`, `teacher_id`, name copies, `date_of_assignment` (**text**), 10 ratings, `status`, `published_at`, `rating_aggregated_at`, `feedback_only`, `job_id` | `school_id` → schools, `user_id` → users; **`teacher_id` has no FK** |
| `users` | 16 | `role` | — |
| `school_access_requests` | 4 | `user_id`, `school_id`, `status` | FKs to both |
| `school_monthly_stats` | 1 | `school_id`, `month` (publication month) | no FK |
| `calendar_event` | 42 | `school_id`, `teacher_id`, dates | no FKs |
| `exported_reports` | 0 | export filters | no FKs |

No table holds school history, teacher history or school years. Database functions in use: `apply_report_aggregates`, `record_rating_aggregation_failure`, `admin_search_teachers`, `get_unique_school_count`, `get_unique_school_count_by_date` (the last two are not in the repository), plus account functions.

## 2. Existing School Year implementation

`schools.school_year` is a free-text label. The "current year" is computed from the clock (August–July) in `lib/schoolYear.ts`; it is not stored anywhere.

It is used by:
- Add School and Edit School (required field)
- `POST /api/school/create` and `/api/school/edit/[id]`
- the Excel school import and `scripts/import-schools-from-folder.mjs`
- Admin Schools list card and admin School detail header
- **Browse Schools "School Year" filter** (`browse-schools?year=`, `lib/browseList.ts`)
- `supabase/tests/admin_search_teachers.sql`

It says nothing about which year a report belongs to. Removing it later means replacing all of the above, the public filter included.

## 3. Existing teacher–school relationships

- One `teachers.school_id` per teacher. No history.
- Admin edit (`lib/adminTeachers.ts`) **refuses** to move a teacher who has reports or calendar events. A teacher without them is moved by overwriting `school_id`. So there is no transfer feature today.
- Inactive is `status = 0`.
- Reports store `school_id` and `teacher_id` independently, so an old report already keeps its original school.
- Teachers are created by six paths: report submission (typed name), `POST /api/teachers` (admin or guest teacher, used by Calendar), admin Teachers create, bulk add, CSV/Excel import, import script.
- Two delete paths. `/api/admin/teachers/[id]` refuses when reports or events exist. `/api/teachers/[id]` hard-deletes with **no check** and can orphan reports.
- No two teachers at the same school share a normalised name today (checked). No database constraint enforces that.

## 4. Existing report and rating data flow

| Stage | Today | School-year gap |
|---|---|---|
| Submit (`/api/submit-report`) | Validates ratings, school and teacher exist. Creates a teacher for an unknown typed name. | The date is **not validated on the server** (only the date picker blocks future dates). Teacher is **not checked to belong to the school**. |
| Date of Assignment | Stored as text `YYYY-MM-DD` | Must decide the year, so it must become a validated input |
| Approve / cron publish | Sets `published_at`, then calls `apply_report_aggregates` | No year involved |
| Aggregate (SQL, atomic, counts once) | Adds to lifetime totals on `teachers` and `schools`, plus monthly stats | A late report for last year would change this year's numbers |
| AI summaries | Last 10 published reports by `created_at`; refreshed at totals 2, 5, 8… | Would mix years; one summary per school / teacher |
| Public and admin pages | Some numbers from stored columns, some counted live from `reports` | Both need the year |
| My Reports | All own reports | Needs a year label |
| CSV export | `select *`; unknown columns are appended automatically | A new `school_year_id` would appear as a raw number unless handled |

**Current rating rules (to be kept exactly):** each review's Teacher and School Rating is the mean of its five answers. The aggregate is exact sum ÷ count, truncated to two decimals for display. Risk uses the exact average: ≥4 Low, ≥3 Medium, else High. Would Return counts Yes = 100, Maybe = 50, No = 0 in the stored percentage, and the profile pages show Yes / No / Maybe shares. Only approved, published, version-2, non-feedback-only reports count.

---

## 5. Proposed school-year architecture

One identity per school and per teacher. History is added beside them.

| New object | Content | Rules |
|---|---|---|
| `school_years` | `label`, `start_date`, `end_date`, `is_current` | Exactly one current; no overlapping dates |
| `teacher_school_years` | `teacher_id`, `school_id`, `school_year_id`, `started_at`, `ended_at`, who did it | One open row per teacher per year |
| `school_year_stats` | per (`school_id`, `school_year_id`): the same counters, rating sum and count, risk, AI summary | Row exists only when there is activity |
| `teacher_year_stats` | per (`teacher_id`, `school_year_id`): same | Same. Per-school breakdown inside a year is computed from `reports` |
| `school_year_rollovers` | from year, to year, admin, timestamp, counts, duration | One rollover per target year |
| `reports.school_year_id` | set by a database trigger from `date_of_assignment` at insert | Never recalculated at approval |

**Key choice: keep the existing columns on `schools` and `teachers` as a cache of the current year.** Browse sorting and filtering, admin lists and High Risk Teachers keep working with no joins. The year tables are the source of truth. The aggregate function writes to the report's year, and updates the cache only if that year is current.

**Schools need no per-year copies.** A school with no stats row for a year has a clean record. Copying 131,329 rows every year would add nothing.

**Teachers do get one membership row per year** (about 129,000 a year). This is what answers "who worked where, when", including a year with no reviews.

`teachers.school_id` stays as "current school", so existing screens keep working.

Alternative considered: no cache, every page joins the year tables. It is cleaner in theory, but rewrites every list and sort query, and sorting 131,329 schools by a joined value needs new database functions everywhere.

## 6. Proposed rollover workflow

1. Admin opens **School Years**, creates the next year, chooses it.
2. **Preview** (read-only function): schools, teachers (active and inactive), pending reports, reports already dated in the new year, warnings.
3. Admin confirms by typing the year label.
4. One database function, one transaction:
   1. take an exclusive advisory lock;
   2. check the "from" year is still current and the target was never rolled over;
   3. copy every open membership into the new year (`INSERT … SELECT`);
   4. reset cached counters on the schools and teachers that have any, then load values already recorded for the new year;
   5. move `is_current`;
   6. write the rollover record with counts.
5. Show the completion summary.

**Atomicity.** A single function call is a single transaction. An error, timeout or lost connection before commit leaves nothing changed. If the connection drops at the moment of commit, the rollover record shows whether it happened. Running it twice is rejected by the check in step 2.

**Concurrency.** Approval, publishing, transfer and teacher creation take the same lock in shared mode first. They wait during the rollover and then see the new year. Taking it first also prevents deadlocks with the row locks the aggregate function already uses. New reports can still be submitted; their year comes from the date.

**Duration.** Expected to be short (about 129,000 inserted rows; only rows with data are reset), but **not measured**. It must be timed on a copy. If it can exceed the API statement timeout, it has to run by another route. A timeout would still change nothing.

**Recovery.**
- Before each rollover: a confirmed backup or recovery point.
- A tested "revert rollover" function, allowed only while the new year has no approved reports or transfers.
- After that, correct forward. Restoring a backup would lose later work.
- No step deletes history.

## 7. Proposed teacher transfer workflow

1. Admin picks **Transfer** on a teacher, chooses the school, sees a preview.
2. One function: close the open membership, open one at the new school, update `teachers.school_id` and location. Same-name teacher at the destination stops the transfer.
3. Old reviews are untouched and keep their `school_id` and year. New reviews go to the new school.
4. Editing the school field directly is removed, so there is no way to overwrite without history.
5. A separate **Correct a mistake** action may be wanted for wrong entries that never really happened (client decision).

Report access on the teacher page must be checked **per review's school**, not the teacher's current school. Without this, a transfer moves old School A reviews under School B's permissions.

## 8. Historical review and rating behaviour

- Year = the year whose dates contain `date_of_assignment`. May 2027 → 2026-2027, even if submitted in August 2027.
- It counts in that year's stats only, once (existing `rating_aggregated_at` marker), and leaves current numbers alone.
- Its AI summary refreshes that year's summary, using only that year's reports. The refresh schedule uses that year's total.
- Submitting for a previous year:
  - the teacher list comes from that school's membership **for that year**;
  - typing a name **does not create a teacher** or a membership;
  - an unmatched name stays unlinked, is hidden publicly, and an admin links it at approval.
- Dates with no defined school year, and future dates, are rejected by the server.
- **History before launch does not exist.** Memberships start with the initial year; earlier teacher–school history cannot be reconstructed.
- The initial year is backfilled with one membership per teacher. The test reports keep `school_year_id` empty, so they stay out of year history.

## 9. Guest teacher access

| Visitor | Current year | Previous years |
|---|---|---|
| Not signed in | Yes, as today | No; the server ignores any year parameter |
| Guest teacher | Yes | Yes; review text still subject to per-school revocation |
| Admin | Yes | Yes |

Enforcement must be in the API routes. Hiding the selector is not enough. Today `/api/view-school/[id]` and `/api/view-teacher/[id]` do not look at the session, so they need that check added. Revocation currently blocks review content but not summary numbers; the same rule is proposed for history.

Where the selector goes: public School and Teacher profiles; admin School and Teacher detail; admin Reports (filter); Browse Schools and Browse Teachers for signed-in users (client to confirm). My Reports shows a year label. Default is always the current year. There is no admin Teacher detail page today, so it is new.

---

## 10. Duplicate schools: investigation and recommendation

**Current state**

| Path | State |
|---|---|
| Delete Schools page (`/api/admin/schools/list`) | Listing selects `imported_at` / `import_batch_id`, which do not exist, so the page cannot load schools. The delete `POST` itself would still work. |
| Delete by file (`delete-by-csv`) | `.csv` can never match its own headers. `.xlsx` works, and deletes **every** school matching name, street, state, ZIP, including the copy you meant to keep. |
| Delete by import batch | Cannot work (missing column). |
| Duplicate detection | Import only: exact name query, then name/state/ZIP/street comparison. Case variants of a name get through. |
| Merge | None |

**What deletion would do**

| Dependency | Effect today |
|---|---|
| Teachers, reports | Foreign key blocks the delete (the whole batch fails with a generic message) |
| Access requests | Silently deleted |
| Monthly stats, calendar events, export records | Left pointing at nothing |

**Current duplicate counts**

| Match | Groups | Schools | Groups with teachers on 2+ copies |
|---|---|---|---|
| name + state + ZIP | 39 | 79 | 0 |
| name + street + state + ZIP | 19 | 38 | 0 |
| street + state + ZIP, names may differ | 7,742 | 17,858 | 6 |

No member of the first two sets has any teacher. The third set is mostly different schools sharing a building and must not be treated as duplicates automatically.

**Recommendation, in two steps**
1. **Safe delete** (covers all 39 exact groups today): a review screen showing each copy's dependencies; delete only a school with zero teachers, memberships, reports, stats, access rows and calendar events; re-checked inside one database function; audit record kept. New year tables use `ON DELETE RESTRICT`. Retire the three unsafe paths.
2. **Merge, only if the client needs it:** mark the duplicate `merged_into_school_id` and redirect to the survivor. Past reviews and memberships are never repointed. Current teachers move by transfer. A teacher-name clash stops the merge for the admin. Access follows the stricter of the two. Reversible.

**Client decisions needed:** what counts as a duplicate; delete-only or also merge; which copy survives; whether the survivor's page shows the duplicate's history; how access conflicts resolve.

---

## 11. Required database changes

All additive until the final step.
1. Tables in section 5, with indexes: `teacher_school_years (school_id, school_year_id)` and `(teacher_id)`; stats primary keys; `reports (school_id, school_year_id)` and `(teacher_id, school_year_id)`.
2. `reports.school_year_id` plus the trigger that sets it.
3. Trigger on `teachers` insert to create the current membership (covers all six creation paths).
4. Revised `apply_report_aggregates`.
5. Functions: rollover preview, rollover, revert, transfer, safe delete.
6. Foreign key `reports.teacher_id` → teachers, added without validating old rows first.
7. Historical browse functions (only past years need them).
8. **Last, separately approved:** drop `schools.school_year`.

## 12. Required application changes

- **New:** School Years page (list, create, rollover preview and summary) and sidebar entry; transfer dialog; admin Teacher detail; duplicate review.
- **Year-aware:** view-school and view-teacher routes and their reports routes; admin school detail route; report submission and form; approve/publish/summary code; admin Reports filter; CSV export; My Reports.
- **Dashboard and High Risk Teachers:** current year by default. Whether they need a selector is a client decision. "This month / this week" figures stay calendar based.
- **Access:** per-review school check on the teacher reports route.
- **Retire:** School Year field in forms, import and script; the public year filter becomes the year selector; `/api/teachers/[id]` hard delete.

## Feature summary

| Feature | Existing implementation | Required changes | Database impact | Application impact | Risk |
|---|---|---|---|---|---|
| School year management | Computed text label | Stored years, one current | New table | New admin page | Low |
| Rollover | None | Preview, atomic function, log, revert | Functions, log table | New admin flow | **High** |
| School history | Lifetime totals | Stats per school per year | New table, aggregate rewrite | Profiles, admin detail | **High** |
| Teacher history | Single `school_id` | Membership per year | New table (~129k rows/year) | Teacher pages | Medium |
| Transfer | Blocked or overwrite | Transfer function | Membership writes | New dialog | Medium |
| Historical reviews | No year | Year from assignment date | New column, trigger | Form, teacher picker, server validation | **High** |
| Guest history access | Per-school revocation | Year and per-review checks | None | Public APIs | **High** (exposure) |
| Duplicate schools | Unsafe delete, partly broken | Safe delete, optional merge | Function, optional column | Review screen | **High** |
| Remove old field | Forms, lists, public filter | Replace then drop | Column drop | Several screens | Low, do last |

## 13. Performance and scalability

- Rollover is set-based SQL. No school or teacher list is loaded into the application.
- Membership grows about 129,000 rows a year, which is small for Postgres with the indexes above.
- Stats tables grow only with activity.
- Current-year lists keep today's queries.
- Past-year browse joins year rows in a database function with server-side paging.
- Existing limits to watch: browse name search builds an unbounded ID list (`.in(...)`); `data-export/teachers` and `cities` load without paging (capped by the API, so results are silently incomplete); exact counts on every page get slower as data grows.
- Time a rollover and past-year browse on a full-size copy before release.

## 14. Regression risks

| Area | Risk | Guard |
|---|---|---|
| Submission | Stricter date and teacher checks reject valid input; previous-year reports create current teachers | Server tests; no auto-create for past years |
| Aggregation | Double counting or wrong year | Keep the single marker; SQL tests |
| AI summaries | Years mixed; late report overwrites current text | Filter and store by year |
| Feedback-only | Leaking into history | Same exclusions in every new query |
| Risk and ratings | Rule drift | Reuse the same SQL expressions; golden-value tests |
| Browse, High Risk, Dashboard | Cache differs from year tables | Reconciliation query after every release and rollover |
| CSV | Raw ID column appears | Add an explicit "School Year" column |
| Access | History visible to signed-out users | Server-side tests per route and role |
| Deployment | Old code writing during migration | Additive migrations first; rollover disabled until code is live |

**Outside this milestone but noticed:** `data-export/schools`, `teachers` and `cities` have no authentication (names and locations only); `/api/test-openai` should be reviewed.

**Environment:** local and Preview use **production** credentials. A separate rehearsal database is a prerequisite for this milestone, especially for rollover, transfer and delete testing.

## 15. Client decisions

### Understood and ready to design
- Admin creates future years and picks the current one.
- Rollover: preview, confirm, atomic, summary, timestamp.
- All teachers carry forward, inactive included.
- Identities are preserved and history is never deleted.
- A review's year comes from the assignment date; past-year reviews are allowed.
- Manual transfers keep the old association.
- Guest teachers see history; signed-out visitors see the current year only.
- Existing data is kept; the old field is removed only after testing.

### Needs clarification

| # | Question | Recommendation |
|---|---|---|
| 1 | Which year is current at launch? | 2026-2027 |
| 2 | Year boundaries, and the earliest year accepted for past reviews? | 1 Aug – 31 Jul; earliest = launch year |
| 3 | Are all 128,866 teachers genuine? | Confirm before backfill |
| 4 | Where are the 16 test reviews, and may the current 3 and their totals be removed? | Separate approved cleanup |
| 5 | Can the current year be changed without a rollover? | Only at initial setup |
| 6 | Between 1 August and the rollover, a new-year assignment counts in the upcoming year and is not on current pages. Acceptable? | Yes; require the upcoming year to exist |
| 7 | Mid-year transfer: does the teacher's yearly rating combine both schools? | Yes, with a per-school breakdown |
| 8 | Who is offered when a past-year review names a teacher with no recorded membership? | Unlinked name, admin links it |
| 9 | Year selector on Browse pages, Dashboard, High Risk? | Browse yes; Dashboard and High Risk current year only |
| 10 | Do revoked guest teachers still see a school's historical numbers? | Same rule as current year |
| 11 | Duplicate schools (section 10) | Safe delete first |
| 12 | Are wrong-entry corrections needed separately from transfers? | Yes, admin only, logged |

## 16. Recommended implementation sequence

1. Answers to questions 1–6; rehearsal database; run Appendix A.
2. Years, memberships, backfill, triggers (additive, no visible change).
3. `reports.school_year_id`, server date validation, year-aware aggregation and summaries.
4. Year-aware pages, selector and access rules.
5. Transfers.
6. Rollover, preview and revert. Full rehearsal on a copy.
7. Safe duplicate deletion (independent; can move earlier).
8. Remove the old School Year field.
9. Merge, if approved.

## 17. Testing strategy

- **SQL tests on the rehearsal copy:** year boundaries (31 Jul / 1 Aug), late report, double aggregation, rating golden values, one-current-year constraint.
- **Rollover:** forced failure at each step leaves zero change; run twice; concurrent approval, transfer and teacher creation; counts match preview; inactive carried; timing at full size; revert.
- **Transfer:** old reviews stay; access follows the review's school; name clash.
- **Access:** every new or changed route as signed-out, guest, revoked guest, admin.
- **Delete:** each dependency type blocks it.
- **Regression:** existing `node --test` suite and `supabase/tests`; CSV columns; before/after snapshot of counts and ratings.
- **Release:** row counts of schools and teachers unchanged; cache reconciles with year tables.

## 18. Complexity and phases

Overall complexity: **high**. Developer effort, rough, assuming the recommendations above:

| Phase | Hours |
|---|---|
| Rehearsal environment and decisions | 8–12 |
| Schema, backfill, triggers | 20–28 |
| Year-aware reports, aggregation, summaries | 28–40 |
| Pages, selector, access, CSV | 36–50 |
| Transfers | 12–18 |
| Rollover and revert | 24–34 |
| Safe duplicate delete | 14–20 |
| Full testing, release, old-field removal | 20–28 |
| **Total** | **162–230** |
| Merge (optional) | +20–32 |

---

## Appendix A: read-only catalog query

Run in the Supabase SQL editor. It only reads system catalogs.

```sql
select 'index' as kind, tablename as tbl, indexname as name, indexdef as def
  from pg_indexes where schemaname = 'public'
union all
select 'constraint', conrelid::regclass::text, conname, pg_get_constraintdef(oid)
  from pg_constraint where connamespace = 'public'::regnamespace
union all
select 'trigger', tgrelid::regclass::text, tgname, pg_get_triggerdef(oid)
  from pg_trigger where not tgisinternal
union all
select 'policy', tablename, policyname, coalesce(qual, '')
  from pg_policies where schemaname = 'public'
union all
select 'function', '', proname, pg_get_functiondef(oid)
  from pg_proc where pronamespace = 'public'::regnamespace and proname like 'get_unique_school_count%'
union all
select 'timeout', rolname, 'config', array_to_string(rolconfig, ', ')
  from pg_roles where rolname in ('authenticator', 'service_role')
order by 1, 2, 3;
```
