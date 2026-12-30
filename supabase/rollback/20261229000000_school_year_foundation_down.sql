-- Rollback for 20261229000000_school_year_foundation.sql.
--
-- NOT APPLIED. Only for backing out a migration that nothing has used yet.
-- SAFETY GUARD: it refuses (changing nothing) as soon as anything has been
-- stored: a school year, a teacher-school record, the set-up or rollover
-- record, statistics, or a report's school year. After that, fix forward (or
-- restore a backup). It never removes reports, teachers or schools.
--
-- Deploy the previous application code first. Run in a quiet window.

begin;

set local lock_timeout = '10s';

do $$
declare
  found text[] := '{}';
  n bigint;
begin
  if to_regclass('public.school_years') is null then
    raise exception 'Nothing to roll back: the school-year migration is not installed.';
  end if;

  -- Stop writers first (reports before teachers, as everywhere), so nothing can
  -- be added between this check and the drops.
  lock table public.reports, public.teachers in access exclusive mode;

  select count(*) into n from public.school_years;
  if n > 0 then found := found || format('%s school year(s)', n); end if;
  select count(*) into n from public.teacher_school_years;
  if n > 0 then found := found || format('%s teacher-school record(s)', n); end if;
  select count(*) into n from public.school_year_rollovers;
  if n > 0 then found := found || format('%s set-up or rollover record(s)', n); end if;
  select (select count(*) from public.school_year_stats) + (select count(*) from public.teacher_year_stats) into n;
  if n > 0 then found := found || format('%s yearly statistics row(s)', n); end if;
  if to_regclass('public.report_teacher_link_events') is not null then
    select count(*) into n from public.report_teacher_link_events;
    if n > 0 then found := found || format('%s teacher link record(s)', n); end if;
  end if;
  if to_regclass('public.teacher_school_corrections') is not null then
    select count(*) into n from public.teacher_school_corrections;
    if n > 0 then found := found || format('%s school correction record(s)', n); end if;
  end if;
  select count(*) into n from public.reports where school_year_id is not null;
  if n > 0 then found := found || format('%s report(s) with a school year', n); end if;

  if array_length(found, 1) > 0 then
    raise exception 'Rollback refused, nothing was changed. It would destroy: %.', array_to_string(found, ', ');
  end if;
end $$;

drop function if exists public.correct_teacher_school(bigint, bigint, bigint, bigint, text);
drop table if exists public.teacher_school_corrections;
drop function if exists public.admin_search_teachers_current_year(text, text, smallint, text, integer, integer);
drop view if exists public.schools_current_year;
drop view if exists public.schools_by_year;
drop view if exists public.teachers_by_year;
drop view if exists public.teachers_current_year;
drop function if exists public.preview_school_year_rollover(integer);
drop function if exists public.rollover_school_year(integer, integer, bigint, bigint, bigint);

drop trigger if exists reports_refresh_year_stats on public.reports;
drop trigger if exists reports_set_school_year on public.reports;
drop trigger if exists reports_lock_school_year on public.reports;
drop trigger if exists teachers_lock_school_year on public.teachers;
drop trigger if exists teachers_track_school_insert on public.teachers;
drop trigger if exists teachers_track_school_update on public.teachers;
drop trigger if exists teachers_release_empty_history on public.teachers;

drop function if exists public.reports_refresh_year_stats();
drop function if exists public.refresh_school_year_stats(bigint, bigint);
drop function if exists public.refresh_teacher_year_stats(bigint, bigint);
drop function if exists public.correct_report_teacher_link(bigint, bigint, bigint, bigint, text);
drop function if exists public.link_report_teacher(bigint, bigint, bigint, text);
drop function if exists public.save_teacher_summary(bigint, bigint, text, bigint);
drop function if exists public.teacher_add_report(bigint, smallint, numeric);
drop function if exists public.teacher_remove_report(bigint, smallint, numeric);
drop function if exists public.reports_set_school_year();
drop function if exists public.teachers_track_school();
drop function if exists public.teachers_release_empty_history();
drop function if exists public.initialize_school_years(integer, bigint);
drop function if exists public.preview_school_year_setup(integer);
drop function if exists public.add_school_year(integer, bigint, bigint);
drop function if exists public.preview_add_school_year(integer);
drop function if exists public.parse_assignment_date(text);
drop function if exists public.schools_blocking_delete(bigint[]);

drop index if exists public.reports_school_year_idx;
drop index if exists public.reports_teacher_year_idx;
alter table public.reports drop column if exists school_year_id;

drop table if exists public.report_teacher_link_events;
drop table if exists public.school_year_rollovers;
drop table if exists public.teacher_year_stats;
drop table if exists public.school_year_stats;
drop table if exists public.teacher_school_years;
drop table if exists public.school_years;

-- Their triggers went with the table and the drops above.
drop function if exists public.school_years_lock();
drop function if exists public.school_year_shared_lock();

commit;
