# Milestone 2, Phase 5: rollover and year views (requirement 3.1.2)

Local code only. No migration has been applied and nothing has run against a real database.

## Who sees which year
- Signed out (and any role other than admin / guest teacher): current year only. Enforced in
  `lib/schoolYearView.ts`, which the school, teacher and review endpoints all use.
- Guest teachers and admins: any configured year, or "All years".
- Public lists (Browse Schools / Teachers) and the home page's recent reviews: current year.
- AI summaries: unchanged. The stored (all-years) summary is still what the lists show.

## Rollover
School Years page -> Rollover: only the year straight after the current one. Preview, type the
year, confirm that a backup exists (the app records your word for it; it does not check), confirm.
Initial set-up asks for the same backup confirmation.
`rollover_school_year()` runs in one transaction: it records every teacher with a school
(inactive included) for the new year, switches the current year and writes
`school_year_rollovers`. It refuses when the current year or the counts differ from what was
previewed. Refusal codes: GTV01-GTV05.
The preview also counts new-year reviews that name a teacher but are not linked.
There is no undo: see `milestone-2-recovery-design.md`.

## Mistakes
- A year added by mistake: School Years -> Remove (only a non-current year with no records).
- A school entered by mistake: teacher page -> Correct a wrong school
  (`correct_teacher_school()`, codes GTC00-GTC08; a copy of the removed record is kept in
  `teacher_school_corrections`). Refused when reviews, calendar events or another year depend
  on that school, so a mistake already carried through a rollover cannot be corrected this way.
- A real move: edit the teacher. The old school stays in the history.

## Current-year figures (once set up)
Admin Schools, Admin Teachers and High Risk Teachers (the dashboard card shares it) show the
current year. Dashboard totals stay all-time. `/api/schools` is admin only.

## Transfers
Allowed for teachers with reviews once school years are set up (before that, still refused).

## Reviews dated in an upcoming year
A teacher at that school now is linked (chosen, or typed and unambiguous). Two teachers of that
name: nobody is linked or created. A typed teacher who is new is created, which also puts them in
the current year.

## Still closed
`SETUP_PREREQUISITES` in `lib/schoolYearReadiness.ts` are all `false`, and
`SCHOOL_YEAR_SETUP_ENABLED` is unset. Both set-up and rollover are refused until, after review
and testing, the three flags are set to `true` and the variable to `true`.

## Deploy order
1. Apply `20261229000000_school_year_foundation.sql` (rehearse on a copy first).
2. Deploy the code.
3. Test, open the gate, run set-up (it adds the previous year too).

## Not verified
Real PostgreSQL / Supabase (including two rollovers at the same moment, timing on the real
school and teacher counts, and the two list views' speed), real API requests, browser.
