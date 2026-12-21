-- Database tests for 20261216000000_new_review_ratings.sql.
--
-- DO NOT RUN AGAINST PRODUCTION OR PREVIEW (they share the production
-- database). Run only against an isolated copy of the schema after applying the
-- migration, e.g.
--   psql "$ISOLATED_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/review_ratings.sql
-- Everything runs in one transaction that is rolled back at the end. Each check
-- raises (and aborts) on failure and prints NOTICE 'PASS ...' on success.
-- If users/schools/teachers/reports have extra NOT NULL columns in your copy,
-- add them to the inserts below.
--
-- This file has never been executed. Report any failure before trusting it.

begin;

-- ---------------------------------------------------------------------------
-- Helpers (pg_temp: vanish with the session)
-- ---------------------------------------------------------------------------

create function pg_temp.chk(p_ok boolean, p_msg text) returns void
language plpgsql as $$
begin
  if p_ok is not true then raise exception 'FAIL %', p_msg; end if;
end $$;

create function pg_temp.mk_school(p_name text) returns bigint
language plpgsql as $$
declare v bigint;
begin
  insert into public.schools (school_name, avg_rating, total_reports, total_reviews,
      return_to_school_percentage, school_yes, school_no, school_maybe,
      teacher_yes, teacher_no, teacher_maybe,
      positive_reports, neutral_reports, negative_reports, high_risk_reports)
    values (p_name, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0)
    returning id into v;
  return v;
end $$;

create function pg_temp.mk_teacher(p_name text, p_school bigint) returns bigint
language plpgsql as $$
declare v bigint;
begin
  insert into public.teachers (name, school_id, status, avg_rating, total_reports, high_risk_reports,
      high_risk_percentage, return_to_teacher_percentage, teacher_yes, teacher_no, teacher_maybe)
    values (p_name, p_school, 2, 0, 0, 0, 0, 0, 0, 0, 0)
    returning id into v;
  return v;
end $$;

-- A version-2 report. p_vals = the ten answers in this order: Classroom
-- Behavior, Lesson Preparedness, Classroom Management, Classroom Tidiness,
-- Student Engagement, Staff Friendliness, School Cleanliness, Support Level,
-- School Leadership, Welcoming School Environment.
create function pg_temp.mk_v2(p_user bigint, p_school bigint, p_teacher bigint, p_vals int[],
    p_status int, p_published timestamptz, p_rs int, p_rt int, p_sent text, p_risk text) returns bigint
language plpgsql as $$
declare v bigint;
begin
  insert into public.reports (user_id, job_id, school_id, teacher_id, school_name, status, published_at,
      rating_version, return_to_school, return_to_teacher, "AI_sentiment", "AI_riskLevel",
      rating_classroom_behavior, rating_lesson_preparedness, rating_classroom_management,
      rating_classroom_tidiness, rating_student_engagement, rating_staff_friendliness,
      rating_school_cleanliness, rating_support_level, rating_school_leadership,
      rating_welcoming_school_environment)
    values (p_user, 'RR-' || substr(md5(random()::text), 1, 12), p_school, p_teacher, 'RR School', p_status, p_published,
      2, p_rs, p_rt, p_sent, p_risk,
      p_vals[1], p_vals[2], p_vals[3], p_vals[4], p_vals[5], p_vals[6], p_vals[7], p_vals[8], p_vals[9], p_vals[10])
    returning id into v;
  return v;
end $$;

-- A version-1 (legacy) published report.
create function pg_temp.mk_v1(p_user bigint, p_school bigint, p_teacher bigint, p_status int,
    p_published timestamptz, p_cb int, p_lp int, p_sf int, p_sc int, p_sl int) returns bigint
language plpgsql as $$
declare v bigint;
begin
  insert into public.reports (user_id, job_id, school_id, teacher_id, school_name, status, published_at,
      classroom_behavior, lesson_preparedness, staff_friendliness, school_cleanliness, support_level)
    values (p_user, 'RR-' || substr(md5(random()::text), 1, 12), p_school, p_teacher, 'RR School', p_status, p_published,
      p_cb, p_lp, p_sf, p_sc, p_sl)
    returning id into v;
  return v;
end $$;

do $$
declare
  v_user bigint;
  v_school bigint;
  v_school_b bigint;
  v_school_c bigint;
  v_teacher bigint;
  v_h1 bigint; v_h2 bigint; v_h3 bigint;
  v_n1 bigint; v_n2 bigint;
  v_r bigint;
  v_res jsonb;
  v_month date := date '2026-12-01';
  v_fb bigint;
  i int;
  cases int[] := array[[4,4,4,4,4],[4,4,4,4,3],[3,3,3,3,3],[3,3,3,3,2]];
  expected text[] := array['Low','Medium','Medium','High'];
  sch bigint; tch bigint;
  fn text;
begin
  insert into public.users (email, full_name, role)
    values ('rr-test@example.invalid', 'RR Guest', 'guest_teacher') returning id into v_user;

  -- School A with legacy figures that the new function must leave alone
  -- (avg_rating, sentiment) or advance exactly (counters).
  insert into public.schools (school_name, avg_rating, sentiment, calculated_risk, total_reports, total_reviews,
      return_to_school_percentage, school_yes, school_no, school_maybe, teacher_yes, teacher_no, teacher_maybe,
      positive_reports, neutral_reports, negative_reports, high_risk_reports)
    values ('RR School A', 4.5, 'Neutral', 'Low', 2, 2, 50, 1, 1, 0, 0, 0, 0, 1, 0, 1, 0)
    returning id into v_school;
  insert into public.teachers (name, school_id, status, avg_rating, risk, total_reports, high_risk_reports,
      high_risk_percentage, return_to_teacher_percentage, teacher_yes, teacher_no, teacher_maybe)
    values ('RR Teacher', v_school, 2, 4, 'N/A', 2, 0, 0, 0, 0, 0, 0)
    returning id into v_teacher;

  -- Two historical (v1) approved + published reports (the five legacy answers).
  -- Lesson Preparedness 0 = unanswered on the old form. These rows are never
  -- read by the new function.
  v_h1 := pg_temp.mk_v1(v_user, v_school, v_teacher, 2, now() - interval '2 days', 4, 4, 4, 4, 4);
  v_h2 := pg_temp.mk_v1(v_user, v_school, v_teacher, 2, now() - interval '1 day', 4, 0, 4, 4, 4);

  -- -------------------------------------------------------------------------
  -- Defaults and constraints
  -- -------------------------------------------------------------------------
  perform pg_temp.chk((select rating_version = 1 and rating_classroom_management is null
                         and rating_aggregated_at is null and rating_aggregation_attempts = 0
                         and rating_teacher_average is null and rating_school_average is null
                         from public.reports where id = v_h1), 'legacy defaults');
  raise notice 'PASS legacy reports default to version 1 with no new answers';

  -- A v1 report with only the legacy five answers is still valid (it was inserted above).
  begin
    insert into public.reports (user_id, job_id, school_id, school_name, rating_version, rating_support_level)
      values (v_user, 'RR-C3', v_school, 'RR School', 1, 3);
    raise exception 'FAIL v1 with a new-format answer accepted';
  exception when check_violation then raise notice 'PASS v1 report with a new answer rejected'; end;

  begin
    insert into public.reports (user_id, job_id, school_id, school_name, rating_version)
      values (v_user, 'RR-C1', v_school, 'RR School', 2);
    raise exception 'FAIL v2 without answers accepted';
  exception when check_violation then raise notice 'PASS v2 without answers rejected'; end;

  begin
    perform pg_temp.mk_v2(v_user, v_school, null, array[6,5,5,5,5,5,5,5,5,5], 1, null, 1, 1, null, null);
    raise exception 'FAIL rating 6 accepted';
  exception when check_violation then raise notice 'PASS rating above 5 rejected'; end;
  begin
    perform pg_temp.mk_v2(v_user, v_school, null, array[0,5,5,5,5,5,5,5,5,5], 1, null, 1, 1, null, null);
    raise exception 'FAIL rating 0 accepted';
  exception when check_violation then raise notice 'PASS rating 0 rejected'; end;
  begin
    insert into public.reports (user_id, job_id, school_id, school_name, rating_version)
      values (v_user, 'RR-C5', v_school, 'RR School', 3);
    raise exception 'FAIL rating_version 3 accepted';
  exception when check_violation then raise notice 'PASS unknown rating_version rejected'; end;
  begin
    update public.reports set rating_aggregation_attempts = -1 where id = v_h1;
    raise exception 'FAIL negative attempts accepted';
  exception when check_violation then raise notice 'PASS negative attempts rejected'; end;

  -- Invalid marker combinations.
  begin
    update public.reports set rating_aggregated_at = now() where id = v_h1;
    raise exception 'FAIL marker on a v1 report accepted';
  exception when check_violation then raise notice 'PASS marker on a version-1 report rejected'; end;

  insert into public.reports (user_id, job_id, school_id, school_name, feedback_only, rating_version,
      rating_classroom_behavior, rating_lesson_preparedness, rating_classroom_management,
      rating_classroom_tidiness, rating_student_engagement, rating_staff_friendliness,
      rating_school_cleanliness, rating_support_level, rating_school_leadership,
      rating_welcoming_school_environment)
    values (v_user, null, v_school, 'RR School', true, 2, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3)
    returning id into v_fb;
  begin
    update public.reports set rating_aggregated_at = now() where id = v_fb;
    raise exception 'FAIL marker on a feedback-only report accepted';
  exception when check_violation then raise notice 'PASS marker on a feedback-only report rejected'; end;

  -- -------------------------------------------------------------------------
  -- First application: generated averages, exact counters, truncated average
  -- -------------------------------------------------------------------------
  -- Teacher answers 5,4,3,4,4 (mean 4.0); School answers 3,3,3,3,3 (mean 3.0).
  v_n1 := pg_temp.mk_v2(v_user, v_school, v_teacher, array[5,4,3,4,4,3,3,3,3,3], 2, now(), 1, 1, 'Positive', 'Low');
  perform pg_temp.chk((select rating_teacher_average = 4 and rating_school_average = 3
                         from public.reports where id = v_n1), 'generated averages');
  perform pg_temp.chk((select classroom_behavior is null and lesson_preparedness is null and staff_friendliness is null
                         and school_cleanliness is null and support_level is null
                         from public.reports where id = v_n1), 'legacy five stay null for v2');
  raise notice 'PASS generated averages and null legacy columns';

  v_res := public.apply_report_aggregates(v_n1, v_month);
  perform pg_temp.chk((v_res->>'applied')::boolean, 'first apply applied');
  perform pg_temp.chk((v_res->>'school_total_reports')::int = 3 and (v_res->>'teacher_total_reports')::int = 3, 'returned totals');

  -- Legacy fallback before anything is counted: display_avg_rating = legacy avg_rating.
  -- (The counted figures below are the exact running sum and count of NEW votes.)
  -- Teacher: new vote 4 => count 1, sum 4, rating_avg 4.00; legacy avg_rating untouched.
  perform pg_temp.chk((select rating_review_count = 1 and rating_sum = 4
                         and rating_avg = 4.00 and display_avg_rating = 4.00
                         and total_reports = 3 and teacher_yes = 1 and teacher_no = 0 and teacher_maybe = 0
                         and high_risk_reports = 0 and high_risk_percentage = 0
                         and abs(return_to_teacher_percentage - 100.0/3) < 0.0001
                         and avg_rating = 4 and risk = 'Low'
                         from public.teachers where id = v_teacher), 'teacher figures after first report');
  -- School: new vote 3 => count 1, sum 3, rating_avg 3.00 (Medium). Legacy avg_rating and sentiment untouched.
  perform pg_temp.chk((select rating_review_count = 1 and rating_sum = 3
                         and rating_avg = 3.00 and display_avg_rating = 3.00
                         and total_reports = 3 and total_reviews = 3
                         and return_to_school_percentage = 66.67
                         and school_yes = 2 and school_no = 1 and school_maybe = 0
                         and teacher_yes = 1 and teacher_no = 0 and teacher_maybe = 0
                         and positive_reports = 2 and neutral_reports = 0 and negative_reports = 1
                         and high_risk_reports = 0
                         and avg_rating = 4.5 and sentiment = 'Neutral' and calculated_risk = 'Medium'
                         from public.schools where id = v_school), 'school figures after first report');
  perform pg_temp.chk((select total_reports = 1 and school_yes = 1 and teacher_yes = 1 and school_no = 0
                         from public.school_monthly_stats where school_id = v_school and month = v_month), 'monthly stats first');
  perform pg_temp.chk((select rating_aggregated_at is not null from public.reports where id = v_n1), 'marker set');
  perform pg_temp.chk((select classroom_behavior = 4 and rating_aggregated_at is null and status = 2
                         from public.reports where id = v_h1), 'existing report unchanged');
  raise notice 'PASS first application: new totals, counters, percentages, legacy avg_rating and sentiment untouched';

  -- Idempotent.
  v_res := public.apply_report_aggregates(v_n1, v_month);
  perform pg_temp.chk((v_res->>'applied')::boolean is false, 'second apply is a no-op');
  perform pg_temp.chk((select total_reports = 3 from public.schools where id = v_school), 'no double count');
  raise notice 'PASS apply is idempotent';

  -- -------------------------------------------------------------------------
  -- A later v1 row and a second v2 report: new totals only count v2 votes
  -- -------------------------------------------------------------------------
  v_h3 := pg_temp.mk_v1(v_user, v_school, v_teacher, 2, now() + interval '1 second', 1, 1, 1, 1, 1);

  -- Second v2 report: Teacher 2,2,2,2,2 (2.0); School 4,4,4,4,4 (4.0); "No" / "No", Negative, High.
  v_n2 := pg_temp.mk_v2(v_user, v_school, v_teacher, array[2,2,2,2,2,4,4,4,4,4], 2, now(), 2, 2, 'Negative', 'High');
  v_res := public.apply_report_aggregates(v_n2, v_month);
  perform pg_temp.chk((v_res->>'applied')::boolean, 'second report applied');
  perform pg_temp.chk((select rating_review_count = 2 and rating_sum = 6 and rating_avg = 3.00 and display_avg_rating = 3.00
                         and total_reports = 4 and teacher_no = 1 and high_risk_reports = 1 and high_risk_percentage = 25
                         and abs(return_to_teacher_percentage - 25) < 0.0001 and risk = 'Medium' and avg_rating = 4
                         from public.teachers where id = v_teacher), 'teacher figures after second report');
  perform pg_temp.chk((select rating_review_count = 2 and rating_sum = 7 and rating_avg = 3.50 and display_avg_rating = 3.50
                         and total_reports = 4 and total_reviews = 4 and return_to_school_percentage = 50.00
                         and school_no = 2 and teacher_no = 1 and negative_reports = 2 and positive_reports = 2
                         and high_risk_reports = 1 and avg_rating = 4.5 and sentiment = 'Neutral'
                         and calculated_risk = 'Medium'
                         from public.schools where id = v_school), 'school figures after second report');
  perform pg_temp.chk((select total_reports = 2 and school_yes = 1 and school_no = 1 and teacher_yes = 1 and teacher_no = 1
                         from public.school_monthly_stats where school_id = v_school and month = v_month), 'monthly stats second');
  raise notice 'PASS second report: only version-2 votes feed the new rating; legacy avg_rating untouched';

  -- Fresh school with legacy rows only: the new rating is empty and display_avg_rating
  -- falls back to the legacy avg_rating; no teacher on the report.
  v_school_c := pg_temp.mk_school('RR School C');
  update public.schools set avg_rating = 4.5 where id = v_school_c;
  perform pg_temp.mk_v1(v_user, v_school_c, null, 2, now() - interval '1 day', 5, 5, 5, 3, 4);
  perform pg_temp.chk((select rating_avg is null and display_avg_rating = 4.5 and rating_review_count = 0
                         from public.schools where id = v_school_c), 'legacy fallback before any new review');
  v_r := pg_temp.mk_v2(v_user, v_school_c, null, array[3,3,3,3,3,5,5,5,5,5], 2, now(), 1, 1, 'Positive', 'Low');
  v_res := public.apply_report_aggregates(v_r, v_month);
  perform pg_temp.chk((v_res->>'applied')::boolean and (v_res->>'teacher_total_reports') is null
                      and (v_res->>'teacher_counted')::boolean is false, 'null teacher applied, teacher block skipped');
  perform pg_temp.chk((select rating_review_count = 1 and rating_sum = 5 and rating_avg = 5.00
                         and display_avg_rating = 5.00 and avg_rating = 4.5 and calculated_risk = 'Low'
                         from public.schools where id = v_school_c), 'new rating replaces the fallback; legacy avg_rating kept');
  raise notice 'PASS legacy fallback, then new rating; null teacher handled';

  -- -------------------------------------------------------------------------
  -- Guards
  -- -------------------------------------------------------------------------
  v_school_b := pg_temp.mk_school('RR School B');

  v_r := pg_temp.mk_v2(v_user, v_school_b, null, array[3,3,3,3,3,3,3,3,3,3], 2, null, 1, 1, null, null);   -- unpublished
  perform pg_temp.chk((public.apply_report_aggregates(v_r, v_month)->>'applied')::boolean is false, 'unpublished not counted');
  v_r := pg_temp.mk_v2(v_user, v_school_b, null, array[3,3,3,3,3,3,3,3,3,3], 3, now(), 1, 1, null, null);  -- rejected
  perform pg_temp.chk((public.apply_report_aggregates(v_r, v_month)->>'applied')::boolean is false, 'rejected not counted');
  v_r := pg_temp.mk_v2(v_user, v_school_b, null, array[3,3,3,3,3,3,3,3,3,3], 1, now(), 1, 1, null, null);  -- pending
  perform pg_temp.chk((public.apply_report_aggregates(v_r, v_month)->>'applied')::boolean is false, 'pending not counted');
  perform pg_temp.chk((public.apply_report_aggregates(v_h3, v_month)->>'applied')::boolean is false, 'version 1 not counted');
  perform pg_temp.chk((public.apply_report_aggregates(v_fb, v_month)->>'applied')::boolean is false, 'feedback-only not counted');
  perform pg_temp.chk((select total_reports = 0 and rating_review_count = 0 and rating_avg is null
                         from public.schools where id = v_school_b), 'guards wrote nothing');
  raise notice 'PASS unpublished, rejected, pending, version-1 and feedback-only reports are not counted';

  -- Null school raises (set explicitly to NULL first).
  v_r := pg_temp.mk_v2(v_user, v_school_b, null, array[3,3,3,3,3,3,3,3,3,3], 2, now(), 1, 1, null, null);
  update public.reports set school_id = null where id = v_r;
  begin
    perform public.apply_report_aggregates(v_r, v_month);
    raise exception 'FAIL null school accepted';
  exception when sqlstate 'GTR01' then raise notice 'PASS null school raises'; end;
  perform pg_temp.chk((select rating_aggregated_at is null from public.reports where id = v_r), 'null-school report not marked');
  -- ...and the failure recorder ignores it.
  perform pg_temp.chk(public.record_rating_aggregation_failure(v_r) is null, 'null-school failure not recorded');
  raise notice 'PASS null-school report is neither counted nor recorded';

  -- Missing teacher row: the school is still counted, the teacher block skipped.
  v_r := pg_temp.mk_v2(v_user, v_school_b, 999999999, array[3,3,3,3,3,3,3,3,3,3], 2, now(), 1, 1, null, null);
  v_res := public.apply_report_aggregates(v_r, v_month);
  perform pg_temp.chk((v_res->>'applied')::boolean and (v_res->>'teacher_counted')::boolean is false, 'missing teacher applied');
  perform pg_temp.chk((select total_reports = 1 and rating_review_count = 1 from public.schools where id = v_school_b), 'school counted');
  raise notice 'PASS missing teacher skips only the teacher block';

  -- -------------------------------------------------------------------------
  -- Risk boundaries (exact, inclusive): 4.0 Low, 3.8 Medium, 3.0 Medium, 2.8 High
  -- -------------------------------------------------------------------------
  for i in 1 .. 4 loop
    sch := pg_temp.mk_school('RR Risk School ' || i);
    tch := pg_temp.mk_teacher('RR Risk Teacher ' || i, sch);
    v_r := pg_temp.mk_v2(v_user, sch, tch,
      array[cases[i][1],cases[i][2],cases[i][3],cases[i][4],cases[i][5],cases[i][1],cases[i][2],cases[i][3],cases[i][4],cases[i][5]],
      2, now(), 1, 1, null, null);
    perform public.apply_report_aggregates(v_r, v_month);
    perform pg_temp.chk((select calculated_risk = expected[i] from public.schools where id = sch), 'school risk case ' || i);
    perform pg_temp.chk((select risk = expected[i] from public.teachers where id = tch), 'teacher risk case ' || i);
  end loop;
  raise notice 'PASS risk boundaries at 3.00 and 4.00 (and just below)';

  -- -------------------------------------------------------------------------
  -- Display is TRUNCATED to two decimals; risk uses the EXACT average
  -- -------------------------------------------------------------------------
  -- Running totals are seeded directly on a school and a teacher, then one vote of
  -- 4.0 is applied to both (Teacher and School answers are all 4), so the new
  -- exact average is (sum + 4) / (count + 1):
  --   4.126 -> shows 4.12, Low        3.999 -> shows 3.99, Medium
  --   4.000 -> shows 4.00, Low        3.996 -> shows 3.99, Medium
  --   3.995 -> shows 3.99, Medium     3.000 -> shows 3.00, Medium
  --   2.999 -> shows 2.99, High       2.995 -> shows 2.99, High
  for i in 1 .. 8 loop
    sch := pg_temp.mk_school('RR Truncation School ' || i);
    tch := pg_temp.mk_teacher('RR Truncation Teacher ' || i, sch);
    update public.schools set
      rating_sum = (array[4122, 796, 3995, 3992, 795, 596, 2995, 595])[i],
      rating_review_count = (array[999, 199, 999, 999, 199, 199, 999, 199])[i]
      where id = sch;
    update public.teachers set
      rating_sum = (array[4122, 796, 3995, 3992, 795, 596, 2995, 595])[i],
      rating_review_count = (array[999, 199, 999, 999, 199, 199, 999, 199])[i]
      where id = tch;
    v_r := pg_temp.mk_v2(v_user, sch, tch, array[4,4,4,4,4,4,4,4,4,4], 2, now(), 1, 1, null, null);
    perform public.apply_report_aggregates(v_r, v_month);
    perform pg_temp.chk((select rating_avg = (array[4.12, 4.00, 3.99, 3.99, 3.99, 3.00, 2.99, 2.99])[i]
                           and display_avg_rating = rating_avg
                           and calculated_risk = (array['Low','Low','Medium','Medium','Medium','Medium','High','High'])[i]
                           from public.schools where id = sch), 'school truncation case ' || i);
    perform pg_temp.chk((select rating_avg = (array[4.12, 4.00, 3.99, 3.99, 3.99, 3.00, 2.99, 2.99])[i]
                           and display_avg_rating = rating_avg
                           and risk = (array['Low','Low','Medium','Medium','Medium','Medium','High','High'])[i]
                           from public.teachers where id = tch), 'teacher truncation case ' || i);
  end loop;
  raise notice 'PASS display truncates (3.995 -> 3.99, 2.995 -> 2.99, 3.996 -> 3.99) and risk uses the exact average (4.000 Low, 3.999 Medium, 3.000 Medium, 2.999 High)';

  -- -------------------------------------------------------------------------
  -- Failure recording touches only the two tracking columns
  -- -------------------------------------------------------------------------
  v_r := pg_temp.mk_v2(v_user, v_school_b, null, array[3,3,3,3,3,3,3,3,3,3], 2, now(), 1, 1, null, null);
  perform pg_temp.chk(public.record_rating_aggregation_failure(v_r) = 1, 'first failure');
  perform pg_temp.chk(public.record_rating_aggregation_failure(v_r) = 2, 'second failure');
  perform pg_temp.chk((select rating_aggregation_attempts = 2 and rating_aggregation_last_attempt_at is not null
                         and rating_aggregated_at is null and status = 2 and published_at is not null
                         from public.reports where id = v_r), 'only tracking columns changed');
  perform public.apply_report_aggregates(v_r, v_month);
  perform pg_temp.chk(public.record_rating_aggregation_failure(v_r) is null, 'aggregated report not recorded');

  -- The attempt counter stops at the smallint maximum instead of overflowing.
  v_r := pg_temp.mk_v2(v_user, v_school_b, null, array[3,3,3,3,3,3,3,3,3,3], 2, now(), 1, 1, null, null);
  update public.reports set rating_aggregation_attempts = 32767 where id = v_r;
  perform pg_temp.chk(public.record_rating_aggregation_failure(v_r) = 32767, 'attempt counter capped at 32767');
  perform pg_temp.chk(public.record_rating_aggregation_failure(v_n1) is null, 'already-counted report not recorded');
  perform pg_temp.chk(public.record_rating_aggregation_failure(v_h3) is null, 'version-1 report not recorded');
  perform pg_temp.chk(public.record_rating_aggregation_failure(v_fb) is null, 'feedback-only report not recorded');
  v_r := pg_temp.mk_v2(v_user, v_school_b, null, array[3,3,3,3,3,3,3,3,3,3], 3, now(), 1, 1, null, null);
  perform pg_temp.chk(public.record_rating_aggregation_failure(v_r) is null, 'rejected report not recorded');
  v_r := pg_temp.mk_v2(v_user, v_school_b, null, array[3,3,3,3,3,3,3,3,3,3], 2, null, 1, 1, null, null);
  perform pg_temp.chk(public.record_rating_aggregation_failure(v_r) is null, 'unpublished report not recorded');
  raise notice 'PASS failure recording';

  -- -------------------------------------------------------------------------
  -- Function security (catalog) and grants
  -- -------------------------------------------------------------------------
  foreach fn in array array['public.apply_report_aggregates(bigint,date)', 'public.record_rating_aggregation_failure(bigint)'] loop
    perform pg_temp.chk((select prosecdef from pg_proc where oid = fn::regprocedure), fn || ' is security definer');
    perform pg_temp.chk((select coalesce(proconfig, '{}') @> array['search_path=""'] from pg_proc where oid = fn::regprocedure),
                        fn || ' has an empty search_path');
    -- grantee 0 = PUBLIC; a null proacl means the default ACL, which includes PUBLIC.
    perform pg_temp.chk(not exists (select 1 from pg_proc p,
                          aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                          where p.oid = fn::regprocedure and a.grantee = 0 and a.privilege_type = 'EXECUTE'),
                        fn || ' is executable by PUBLIC');
    perform pg_temp.chk(not has_function_privilege('anon', fn::regprocedure, 'execute'), fn || ' executable by anon');
    perform pg_temp.chk(not has_function_privilege('authenticated', fn::regprocedure, 'execute'), fn || ' executable by authenticated');
    perform pg_temp.chk(has_function_privilege('service_role', fn::regprocedure, 'execute'), fn || ' not executable by service_role');
  end loop;
  raise notice 'PASS function security and grants';
end $$;

rollback;
