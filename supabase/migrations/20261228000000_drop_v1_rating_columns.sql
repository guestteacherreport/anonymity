-- Drops the columns left over from the retired five-question rating form.
--
-- Already applied to production on 2026-12-28 (run by hand in the Supabase SQL
-- editor). Safe to run again: columns that are already gone are skipped.
--
-- Deploy the code that no longer reads or writes these columns (commit 4f512ca)
-- BEFORE running this anywhere else. Older code fails once they are gone, and
-- the 20261216000000 rollback script no longer runs as written. Dropping a
-- column deletes its data.

begin;

alter table public.reports
  drop column if exists classroom_behavior,
  drop column if exists lesson_preparedness,
  drop column if exists staff_friendliness,
  drop column if exists school_cleanliness,
  drop column if exists support_level,
  drop column if exists "AI_teacherStrength",
  drop column if exists "AI_teacherIssues",
  drop column if exists "AI_schoolStrength",
  drop column if exists "AI_schoolIssues";

-- display_avg_rating is generated from avg_rating, so it goes first.
alter table public.teachers
  drop column if exists display_avg_rating,
  drop column if exists avg_rating;

alter table public.schools
  drop column if exists display_avg_rating,
  drop column if exists avg_rating;

commit;
