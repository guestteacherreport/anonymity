-- Index teachers by (name, id) so the admin Teachers list can read a page in
-- the order it displays (ORDER BY name, id) instead of sorting every teacher
-- row on each request: unfiltered, status-only and state-only paging.
-- Sandbox (isolated PostgreSQL 17, 93,634 masked teachers; median of 15 calls
-- of admin_search_teachers): unfiltered first page 75 ms -> 4.4 ms, status-only
-- 64 ms -> 7.0 ms. These are sandbox figures, not production guarantees.
-- Does NOT help a name search (leading-wildcard ILIKE); the search path reads
-- a page from a precomputed id set instead.
--
-- Schema-only: no rows are inserted, updated or deleted.
--
-- CONCURRENTLY builds the index without blocking writes to teachers, but it
-- cannot run inside a transaction block. Run this file on its own, as a
-- single statement (no BEGIN/COMMIT). If a concurrent build fails it can
-- leave an INVALID index behind; drop it and re-run:
--   drop index concurrently if exists public.teachers_name_id_idx;
--
-- Rollback (safe, the application does not depend on the index):
--   drop index concurrently if exists public.teachers_name_id_idx;
--
-- Verify afterwards (REQUIRED: a failed concurrent build leaves an INVALID index,
-- and `if not exists` would silently skip it on a re-run, leaving it unused):
--   select i.indexrelid::regclass, i.indisvalid, pg_size_pretty(pg_relation_size(i.indexrelid))
--   from pg_index i where i.indexrelid = 'public.teachers_name_id_idx'::regclass;
-- indisvalid must be true. If it is false: drop index concurrently if exists
-- public.teachers_name_id_idx; then run this file again.
--   analyze public.teachers;

create index concurrently if not exists teachers_name_id_idx
  on public.teachers (name, id);
