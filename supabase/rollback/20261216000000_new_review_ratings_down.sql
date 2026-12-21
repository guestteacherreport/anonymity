-- Rollback for 20261216000000_new_review_ratings.sql.
--
-- NOT APPLIED. SAFETY GUARD: this script ABORTS (changing nothing) if any
-- version-2 report exists, including private feedback-only ones, because the
-- ten answers in those rows would be destroyed and nothing else holds them.
-- There is deliberately no override flag; if you ever need to discard new-format
-- reports, decide that separately and edit this file knowingly.
--
-- WARNING: this permanently destroys every version-2 rating answer, the
-- aggregation markers/attempt counters and the teacher/school rating totals.
-- Only run it BEFORE any new-format report exists. The legacy columns, legacy
-- counters (total_reports, avg_rating, ...) and all version-1 reports are not
-- touched, but counters that the new function already advanced (total_reports,
-- teacher_yes, ...) are NOT reversed.
--
-- ONCE ANY VERSION-2 REPORT EXISTS THE GUARD BELOW REFUSES TO RUN. From then on
-- the only supported recovery is a forward fix (a new migration/deploy); do not
-- try to roll the schema back.
--
-- ORDER OF OPERATIONS: deploy the previous application code FIRST. The legacy
-- publishers (lib/incrementSchoolAnalytics.ts, lib/updateTeacherAnalytics.ts)
-- select rating_review_count, and the browse pages use display_avg_rating, so
-- dropping these columns while the new code is live breaks publishing and
-- browsing. Then run this script, then verify.
--
-- LOCK ORDER: this script locks public.reports FIRST (the LOCK TABLE below,
-- before the version-2 guard), then alters public.teachers, then public.schools,
-- then alters public.reports again (which needs ACCESS EXCLUSIVE). This is NOT
-- the migration's order (teachers, schools, reports); it follows the order used
-- by apply_report_aggregates (report, then teacher, then school). The ALTER
-- TABLE locks are held until COMMIT. The lock_timeout makes a busy table fail
-- the script (55P03) with nothing changed, so it can simply be run again.

begin;

set local lock_timeout = '10s';

-- Freeze public.reports BEFORE the guard looks at it. SHARE ROW EXCLUSIVE
-- conflicts with the ROW EXCLUSIVE lock every INSERT, UPDATE and DELETE takes,
-- so from here until COMMIT nobody can add a version-2 report or change an
-- existing one (those statements wait, then run against the rolled-back table).
-- Plain reads keep working. LOCK first waits for writers already in flight to
-- finish, so the guard below sees every committed version-2 report; if that
-- takes longer than lock_timeout the script fails (55P03) and changes nothing.
lock table public.reports in share row exclusive mode;

do $guard$
declare
  v_count bigint;
begin
  -- If the migration was never applied there is nothing to protect.
  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'reports' and column_name = 'rating_version'
  ) then
    execute 'select count(*) from public.reports where rating_version = 2' into v_count;
    if v_count > 0 then
      raise exception
        'Rollback refused: % version-2 report(s) exist and their ratings would be destroyed.', v_count
        using errcode = 'GTR05';
    end if;
  end if;
end
$guard$;

drop function if exists public.apply_report_aggregates(bigint, date);
drop function if exists public.record_rating_aggregation_failure(bigint);

alter table public.teachers
  drop column if exists display_avg_rating,
  drop column if exists rating_avg,
  drop column if exists rating_review_count,
  drop column if exists rating_sum;

alter table public.schools
  drop column if exists display_avg_rating,
  drop column if exists rating_avg,
  drop column if exists rating_review_count,
  drop column if exists rating_sum;

alter table public.reports
  drop constraint if exists reports_rating_version_check,
  drop constraint if exists reports_rating_values_check,
  drop constraint if exists reports_rating_version_answers_check,
  drop constraint if exists reports_rating_marker_feedback_only_check,
  drop constraint if exists reports_rating_marker_version_check,
  drop constraint if exists reports_rating_attempts_check;

alter table public.reports
  drop column if exists rating_teacher_average,
  drop column if exists rating_school_average,
  drop column if exists rating_version,
  drop column if exists rating_classroom_behavior,
  drop column if exists rating_lesson_preparedness,
  drop column if exists rating_classroom_management,
  drop column if exists rating_classroom_tidiness,
  drop column if exists rating_student_engagement,
  drop column if exists rating_staff_friendliness,
  drop column if exists rating_school_cleanliness,
  drop column if exists rating_support_level,
  drop column if exists rating_school_leadership,
  drop column if exists rating_welcoming_school_environment,
  drop column if exists rating_aggregated_at,
  drop column if exists rating_aggregation_attempts,
  drop column if exists rating_aggregation_last_attempt_at;

commit;
