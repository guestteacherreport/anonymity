-- Feature 2.3: New Review Questions and Ratings.
--
-- NOT APPLIED. Review this file and the rollback before running anything.
-- Apply in a quiet window.
--
-- LOCKING: every ALTER TABLE below takes an ACCESS EXCLUSIVE lock on its table.
-- That blocks reads as well as writes (for example the browse pages). All of
-- these locks are held until COMMIT, not only while each statement runs, so
-- public.teachers stays locked for the whole script. Adding the stored
-- generated columns may rewrite the entire table (public.teachers ~105k rows,
-- public.schools ~131k rows, and public.reports, which also gets stored
-- generated columns); the rewrite is physical and no row values change. The
-- tables are altered in the order teachers, schools, reports, so the lock on
-- public.reports (the table the application writes to) is taken last, but it
-- is also held until COMMIT. A statement that has to wait for a lock makes
-- other sessions queue behind it until it gets the lock or lock_timeout fires.
--
-- Existing report rows are never updated, deleted or backfilled. Version 1
-- (legacy five-question) reports keep their five legacy columns untouched; new
-- reports are version 2 and use ten rating_* columns.
--
-- If a table is busy the lock_timeout below makes the statement fail (55P03)
-- instead of queueing behind other sessions; the transaction then rolls back
-- completely and the script can simply be run again.
--
-- Applied through the Supabase SQL Editor this is NOT recorded in the
-- migration history table.

begin;

set local lock_timeout = '10s';

-- ---------------------------------------------------------------------------
-- 1. teachers and schools: new-format rating totals
-- ---------------------------------------------------------------------------
-- avg_rating and total_reports keep their legacy meaning. avg_rating is written
-- only by the legacy publishers and only represents legacy reports; the legacy
-- publishers weight it by (total_reports - rating_review_count), so version-2
-- reports never dilute it.
--
--   rating_sum / rating_review_count  exact running sum and count of version-2
--                                     votes (Teacher Rating for teachers, School
--                                     Rating for schools)
--   rating_avg                        that mean TRUNCATED (never rounded) to two
--                                     decimals, for display only; NULL until the
--                                     first version-2 report. 3.996 shows 3.99.
--                                     div() is exact integer division, so the
--                                     truncation has no floating point or
--                                     rounding step. Risk never reads this column:
--                                     it is decided on the exact average (below).
--   display_avg_rating                rating_avg when there is one, otherwise the
--                                     legacy avg_rating (used to sort and filter
--                                     the browse pages)
--
-- A generated column cannot reference another generated column, so
-- display_avg_rating repeats the rating_avg expression.

alter table public.teachers
  add column if not exists rating_review_count bigint not null default 0,
  add column if not exists rating_sum numeric not null default 0;

alter table public.teachers
  add column if not exists rating_avg numeric
    generated always as (
      case when rating_review_count > 0
           then trunc(div(rating_sum * 100, rating_review_count) / 100, 2)
      end
    ) stored,
  add column if not exists display_avg_rating numeric
    generated always as (
      case when rating_review_count > 0
           then trunc(div(rating_sum * 100, rating_review_count) / 100, 2)
           else avg_rating::numeric
      end
    ) stored;

alter table public.schools
  add column if not exists rating_review_count integer not null default 0,
  add column if not exists rating_sum numeric not null default 0;

alter table public.schools
  add column if not exists rating_avg numeric
    generated always as (
      case when rating_review_count > 0
           then trunc(div(rating_sum * 100, rating_review_count) / 100, 2)
      end
    ) stored,
  add column if not exists display_avg_rating numeric
    generated always as (
      case when rating_review_count > 0
           then trunc(div(rating_sum * 100, rating_review_count) / 100, 2)
           else avg_rating::numeric
      end
    ) stored;

-- ---------------------------------------------------------------------------
-- 2. reports
-- ---------------------------------------------------------------------------

alter table public.reports
  add column if not exists rating_version smallint not null default 1,

  add column if not exists rating_classroom_behavior smallint,
  add column if not exists rating_lesson_preparedness smallint,
  add column if not exists rating_classroom_management smallint,
  add column if not exists rating_classroom_tidiness smallint,
  add column if not exists rating_student_engagement smallint,

  add column if not exists rating_staff_friendliness smallint,
  add column if not exists rating_school_cleanliness smallint,
  add column if not exists rating_support_level smallint,
  add column if not exists rating_school_leadership smallint,
  add column if not exists rating_welcoming_school_environment smallint,

  add column if not exists rating_aggregated_at timestamptz,
  add column if not exists rating_aggregation_attempts smallint not null default 0,
  add column if not exists rating_aggregation_last_attempt_at timestamptz;

-- Teacher Rating / School Rating: exact mean of the five answers of the group
-- (null unless all five are present). Generated, so they can never drift.
alter table public.reports
  add column if not exists rating_teacher_average numeric
    generated always as (
      case
        when rating_classroom_behavior is not null
         and rating_lesson_preparedness is not null
         and rating_classroom_management is not null
         and rating_classroom_tidiness is not null
         and rating_student_engagement is not null
        then (rating_classroom_behavior::numeric
            + rating_lesson_preparedness::numeric
            + rating_classroom_management::numeric
            + rating_classroom_tidiness::numeric
            + rating_student_engagement::numeric) / 5
      end
    ) stored,
  add column if not exists rating_school_average numeric
    generated always as (
      case
        when rating_staff_friendliness is not null
         and rating_school_cleanliness is not null
         and rating_support_level is not null
         and rating_school_leadership is not null
         and rating_welcoming_school_environment is not null
        then (rating_staff_friendliness::numeric
            + rating_school_cleanliness::numeric
            + rating_support_level::numeric
            + rating_school_leadership::numeric
            + rating_welcoming_school_environment::numeric) / 5
      end
    ) stored;

alter table public.reports
  add constraint reports_rating_version_check
    check (rating_version in (1, 2)),
  add constraint reports_rating_values_check
    check (
      (rating_classroom_behavior is null or rating_classroom_behavior between 1 and 5)
      and (rating_lesson_preparedness is null or rating_lesson_preparedness between 1 and 5)
      and (rating_classroom_management is null or rating_classroom_management between 1 and 5)
      and (rating_classroom_tidiness is null or rating_classroom_tidiness between 1 and 5)
      and (rating_student_engagement is null or rating_student_engagement between 1 and 5)
      and (rating_staff_friendliness is null or rating_staff_friendliness between 1 and 5)
      and (rating_school_cleanliness is null or rating_school_cleanliness between 1 and 5)
      and (rating_support_level is null or rating_support_level between 1 and 5)
      and (rating_school_leadership is null or rating_school_leadership between 1 and 5)
      and (rating_welcoming_school_environment is null or rating_welcoming_school_environment between 1 and 5)
    ),
  -- Version 2 needs all ten answers; version 1 must have none of them.
  add constraint reports_rating_version_answers_check
    check (
      (rating_version = 2
        and rating_classroom_behavior is not null
        and rating_lesson_preparedness is not null
        and rating_classroom_management is not null
        and rating_classroom_tidiness is not null
        and rating_student_engagement is not null
        and rating_staff_friendliness is not null
        and rating_school_cleanliness is not null
        and rating_support_level is not null
        and rating_school_leadership is not null
        and rating_welcoming_school_environment is not null)
      or
      (rating_version = 1
        and rating_classroom_behavior is null
        and rating_lesson_preparedness is null
        and rating_classroom_management is null
        and rating_classroom_tidiness is null
        and rating_student_engagement is null
        and rating_staff_friendliness is null
        and rating_school_cleanliness is null
        and rating_support_level is null
        and rating_school_leadership is null
        and rating_welcoming_school_environment is null)
    ),
  add constraint reports_rating_marker_feedback_only_check
    check (not feedback_only or rating_aggregated_at is null),
  add constraint reports_rating_marker_version_check
    check (rating_aggregated_at is null or rating_version = 2),
  add constraint reports_rating_attempts_check
    check (rating_aggregation_attempts >= 0);

-- ---------------------------------------------------------------------------
-- 3. apply_report_aggregates: atomic, idempotent counting of one report
-- ---------------------------------------------------------------------------
-- Lock order: report -> teacher -> school. Never sets published_at. Writes
-- nothing (and returns applied:false) unless ALL of these hold: rating_version
-- = 2, status = 2, published_at is set, feedback_only = false and the report
-- has not been counted yet. Does not write avg_rating, schools.sentiment or
-- ai_summary. Writes teachers.risk / schools.calculated_risk from the EXACT
-- (unrounded, untruncated) version-2 average, decided by cross-multiplication
-- (sum >= 4 * count) so no division is involved; the legacy publishers leave those two fields
-- alone once rating_review_count > 0.

create or replace function public.apply_report_aggregates(
  p_report_id bigint,
  p_month date
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  r public.reports%rowtype;
  t public.teachers%rowtype;
  s public.schools%rowtype;
  v_now timestamptz := now();
  v_teacher_found boolean := false;
  v_teacher_vote numeric;
  v_school_vote numeric;
  v_return_school_score numeric;
  v_return_teacher_score numeric;
  v_new_sum numeric;
  v_new_count bigint;
  v_new_total bigint;
  v_new_high bigint;
  v_teacher_total bigint := null;
  v_school_total bigint;
  v_risk text;
begin
  select * into r from public.reports where id = p_report_id for update;
  if not found then
    raise exception 'Report % not found', p_report_id using errcode = 'GTR02';
  end if;

  if r.rating_version is distinct from 2
     or r.status is distinct from 2
     or r.published_at is null
     or r.feedback_only is distinct from false
     or r.rating_aggregated_at is not null then
    return jsonb_build_object('applied', false);
  end if;

  if r.school_id is null then
    raise exception 'Report % has no school', p_report_id using errcode = 'GTR01';
  end if;

  v_teacher_vote := r.rating_teacher_average;
  v_school_vote := r.rating_school_average;
  if v_teacher_vote is null or v_school_vote is null then
    raise exception 'Report % has incomplete ratings', p_report_id using errcode = 'GTR03';
  end if;

  v_return_school_score := case r.return_to_school when 1 then 100 when 3 then 50 else 0 end;
  v_return_teacher_score := case r.return_to_teacher when 1 then 100 when 3 then 50 else 0 end;

  -- ---- teacher (skipped, never blocking, when the teacher row is missing) ----
  if r.teacher_id is not null then
    select * into t from public.teachers where id = r.teacher_id for update;
    v_teacher_found := found;
  end if;

  if v_teacher_found then
    v_new_total := coalesce(t.total_reports, 0) + 1;
    v_new_high := coalesce(t.high_risk_reports, 0) + case when r.return_to_teacher = 2 then 1 else 0 end;
    -- Risk is decided on the EXACT average, not the truncated display value:
    -- new_sum / new_count >= 4 is written as new_sum >= 4 * new_count so there is
    -- no division (and no rounding) at all. 3.999 is Medium although it shows 3.99.
    v_new_sum := t.rating_sum + v_teacher_vote;
    v_new_count := t.rating_review_count + 1;
    v_risk := case when v_new_sum >= 4 * v_new_count then 'Low'
                   when v_new_sum >= 3 * v_new_count then 'Medium'
                   else 'High' end;

    update public.teachers set
      total_reports = v_new_total,
      high_risk_reports = v_new_high,
      high_risk_percentage = (v_new_high::numeric / v_new_total) * 100,
      return_to_teacher_percentage =
        (coalesce(t.return_to_teacher_percentage, 0) * coalesce(t.total_reports, 0)
          + v_return_teacher_score) / v_new_total,
      teacher_yes = coalesce(t.teacher_yes, 0) + case when r.return_to_teacher = 1 then 1 else 0 end,
      teacher_no = coalesce(t.teacher_no, 0) + case when r.return_to_teacher = 2 then 1 else 0 end,
      teacher_maybe = coalesce(t.teacher_maybe, 0) + case when r.return_to_teacher = 3 then 1 else 0 end,
      rating_sum = t.rating_sum + v_teacher_vote,
      rating_review_count = t.rating_review_count + 1,
      risk = v_risk
    where id = t.id;

    v_teacher_total := v_new_total;
  end if;

  -- ---- school ----
  select * into s from public.schools where id = r.school_id for update;
  if not found then
    raise exception 'School % not found', r.school_id using errcode = 'GTR04';
  end if;

  v_new_total := coalesce(s.total_reports, 0) + 1;
  -- Exact average, same rule as the teacher block above.
  v_new_sum := s.rating_sum + v_school_vote;
  v_new_count := s.rating_review_count + 1;
  v_risk := case when v_new_sum >= 4 * v_new_count then 'Low'
                 when v_new_sum >= 3 * v_new_count then 'Medium'
                 else 'High' end;

  update public.schools set
    total_reports = v_new_total,
    total_reviews = coalesce(s.total_reviews, 0) + 1,
    return_to_school_percentage =
      round((coalesce(s.return_to_school_percentage, 0) * coalesce(s.total_reports, 0)
        + v_return_school_score) / v_new_total, 2),
    school_yes = coalesce(s.school_yes, 0) + case when r.return_to_school = 1 then 1 else 0 end,
    school_no = coalesce(s.school_no, 0) + case when r.return_to_school = 2 then 1 else 0 end,
    school_maybe = coalesce(s.school_maybe, 0) + case when r.return_to_school = 3 then 1 else 0 end,
    teacher_yes = coalesce(s.teacher_yes, 0) + case when r.return_to_teacher = 1 then 1 else 0 end,
    teacher_no = coalesce(s.teacher_no, 0) + case when r.return_to_teacher = 2 then 1 else 0 end,
    teacher_maybe = coalesce(s.teacher_maybe, 0) + case when r.return_to_teacher = 3 then 1 else 0 end,
    positive_reports = coalesce(s.positive_reports, 0) + case when r."AI_sentiment" = 'Positive' then 1 else 0 end,
    neutral_reports = coalesce(s.neutral_reports, 0) + case when r."AI_sentiment" = 'Neutral' then 1 else 0 end,
    negative_reports = coalesce(s.negative_reports, 0) + case when r."AI_sentiment" = 'Negative' then 1 else 0 end,
    high_risk_reports = coalesce(s.high_risk_reports, 0) + case when r."AI_riskLevel" = 'High' then 1 else 0 end,
    rating_sum = s.rating_sum + v_school_vote,
    rating_review_count = s.rating_review_count + 1,
    calculated_risk = v_risk
  where id = s.id;

  v_school_total := v_new_total;

  -- ---- monthly stats ----
  insert into public.school_monthly_stats (
    school_id, month, total_reports,
    school_yes, school_no, school_maybe,
    teacher_yes, teacher_no, teacher_maybe
  ) values (
    r.school_id, p_month, 1,
    case when r.return_to_school = 1 then 1 else 0 end,
    case when r.return_to_school = 2 then 1 else 0 end,
    case when r.return_to_school = 3 then 1 else 0 end,
    case when r.return_to_teacher = 1 then 1 else 0 end,
    case when r.return_to_teacher = 2 then 1 else 0 end,
    case when r.return_to_teacher = 3 then 1 else 0 end
  )
  on conflict (school_id, month) do update set
    total_reports = coalesce(public.school_monthly_stats.total_reports, 0) + 1,
    school_yes = coalesce(public.school_monthly_stats.school_yes, 0) + excluded.school_yes,
    school_no = coalesce(public.school_monthly_stats.school_no, 0) + excluded.school_no,
    school_maybe = coalesce(public.school_monthly_stats.school_maybe, 0) + excluded.school_maybe,
    teacher_yes = coalesce(public.school_monthly_stats.teacher_yes, 0) + excluded.teacher_yes,
    teacher_no = coalesce(public.school_monthly_stats.teacher_no, 0) + excluded.teacher_no,
    teacher_maybe = coalesce(public.school_monthly_stats.teacher_maybe, 0) + excluded.teacher_maybe;

  -- ---- marker, in the same transaction ----
  update public.reports set rating_aggregated_at = v_now where id = r.id;

  return jsonb_build_object(
    'applied', true,
    'school_total_reports', v_school_total,
    'teacher_total_reports', v_teacher_total,
    'teacher_counted', v_teacher_found
  );
end;
$fn$;

-- ---------------------------------------------------------------------------
-- 4. record_rating_aggregation_failure: bounded-retry bookkeeping
-- ---------------------------------------------------------------------------
-- Writes ONLY the two tracking columns, and only for a report that is still
-- genuinely waiting to be counted. Returns the new attempt count, or NULL when
-- no report matched.

create or replace function public.record_rating_aggregation_failure(
  p_report_id bigint
) returns smallint
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_attempts smallint;
begin
  update public.reports set
    -- capped so the smallint column can never overflow
    rating_aggregation_attempts = least(rating_aggregation_attempts + 1, 32767)::smallint,
    rating_aggregation_last_attempt_at = now()
  where id = p_report_id
    and rating_version = 2
    and rating_aggregated_at is null
    and feedback_only = false
    and status = 2
    and published_at is not null
    and school_id is not null
  returning rating_aggregation_attempts into v_attempts;

  return v_attempts;
end;
$fn$;

-- ---------------------------------------------------------------------------
-- 5. grants: service_role only
-- ---------------------------------------------------------------------------

revoke all on function public.apply_report_aggregates(bigint, date) from public;
revoke all on function public.apply_report_aggregates(bigint, date) from anon;
revoke all on function public.apply_report_aggregates(bigint, date) from authenticated;
grant execute on function public.apply_report_aggregates(bigint, date) to service_role;

revoke all on function public.record_rating_aggregation_failure(bigint) from public;
revoke all on function public.record_rating_aggregation_failure(bigint) from anon;
revoke all on function public.record_rating_aggregation_failure(bigint) from authenticated;
grant execute on function public.record_rating_aggregation_failure(bigint) to service_role;

commit;
