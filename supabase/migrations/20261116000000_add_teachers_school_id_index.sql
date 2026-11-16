-- Index teachers by school so per-school lookups use an index instead of a
-- full table scan: the live teacher counts on the admin Schools list
-- (/api/schools, teachers(count)), the school detail Teachers tab, and other
-- queries filtering teachers by school_id.
--
-- Schema-only: no rows are inserted, updated or deleted.
--
-- CONCURRENTLY builds the index without blocking writes to teachers, but it
-- cannot run inside a transaction block. Run this file on its own, as a
-- single statement (no BEGIN/COMMIT). If a concurrent build fails it can
-- leave an INVALID index behind; drop it and re-run:
--   drop index concurrently if exists public.teachers_school_id_idx;
--
-- Verify afterwards:
--   select indexname, indexdef from pg_indexes
--   where schemaname = 'public' and tablename = 'teachers'
--     and indexname = 'teachers_school_id_idx';

create index concurrently if not exists teachers_school_id_idx
  on public.teachers (school_id);
