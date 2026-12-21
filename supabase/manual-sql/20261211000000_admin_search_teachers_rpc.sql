-- Admin > Teachers list: one RPC that returns a page of teachers plus an exact
-- total, searching by teacher name OR school name, with state / status / risk
-- filters. It replaces the two-request approach in lib/adminTeachers.ts
-- (school-id lookup capped at 500 schools, then a PostgREST query).
--
-- Schema-only: creates one function. No rows are inserted, updated or deleted.
-- Apply this BEFORE deploying the application change (the new Teachers list has
-- no fallback and fails with a 500 until this function exists). Safe to re-run
-- (create or replace; revoke/grant are idempotent).
--
-- Rollback: the previous application build does not call this function, so the
-- normal rollback is to redeploy that build and leave the function in place
-- (it is unused and executable by service_role only). Only if the function
-- itself must be removed, and only after no deployed build calls it:
--   drop function if exists public.admin_search_teachers(text, text, smallint, text, integer, integer);
-- Never use CASCADE. Re-creating the function resets its grants: repeat the
-- revoke/grant statements at the bottom of this file.
--
-- Semantics (all approved 2026-12-11 unless noted):
--   * LEFT JOIN schools: teachers whose school_id is NULL or points at a
--     missing school are included, with "schools": null. A state filter
--     excludes them (they have no state).
--   * Search is a literal, case-insensitive "contains" match on teachers.name
--     OR schools.school_name. %, _ and \ are escaped; * is an ordinary
--     character. No cap on matching schools.
--   * A teacher matching by both name and school is returned once.
--   * Exact total. Order: teachers.name, then id (NULL names last). Page is
--     clamped to [1, last page]; the response reports the page actually
--     returned ("page") and the page asked for ("requestedPage").
--   * NULL argument = no filter. p_status: 1 active, 0 inactive. p_state and
--     p_risk are exact, case-sensitive matches (same as the current code).
--   * Page size is clamped to 1..100 (default 10). Search term is trimmed and
--     cut at 100 characters here as a backstop; the application normalises
--     (control characters, whitespace) and enforces its own minimum length.
--
-- Security:
--   * SECURITY INVOKER, STABLE, search_path = '' and every object schema-
--     qualified. Executable by service_role only (the admin API route uses the
--     service-role client and runs requireAdmin() first).
--   * Dynamic SQL: only the fixed text fragments below are concatenated. Every
--     user-supplied value (pattern, state, status, risk, size, offset, ids) is
--     passed with USING and never appears in the SQL text.
--   * Positional parameters used by the dynamic statements:
--       $1 pattern  $2 state  $3 status  $4 risk  $5 page size  $6 offset
--       $7 matching teacher ids (page query, search path only)
--     Keep these in step if a filter is ever added; supabase/tests must cover it.
--
-- Performance notes (sandbox only, see the preparation document):
--   * EXECUTE (not static SQL) avoids PL/pgSQL switching to a generic plan
--     after five calls in a session, which made the earlier version 2-5x slower.
--   * The search is evaluated once; the page query then reads those ids.
--   * Companion indexes (separate migrations): teachers (name, id) and a
--     trigram index on schools.school_name. A trigram index on teachers.name
--     is deliberately NOT part of this change (deferred), so the teacher-name
--     half of a search is still a sequential scan (about 60 ms on 94k rows).

create or replace function public.admin_search_teachers(
  p_q         text     default null,
  p_state     text     default null,
  p_status    smallint default null,
  p_risk      text     default null,
  p_page      integer  default 1,
  p_page_size integer  default 10
) returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $fn$
declare
  v_term    text := nullif(pg_catalog.btrim(pg_catalog.left(pg_catalog.btrim(p_q), 100)), '');
  v_pattern text;
  v_size    integer := least(greatest(coalesce(p_page_size, 10), 1), 100);
  v_total   bigint;
  v_pages   integer;
  v_page    integer;
  v_offset  bigint;
  v_rows    jsonb;
  v_ids     bigint[];
  v_search  text := '';
  v_cond    text := '';
  v_join    text := '';
begin
  if v_term is not null then
    -- literal contains-match: escape the LIKE metacharacters \ % _
    v_pattern := '%'
      || pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(v_term, '\', '\\'), '%', '\%'), '_', '\_')
      || '%';
    v_search := $q$ and t.id in (select t0.id from public.teachers t0 where t0.name ilike $1 escape '\' union select t1.id from public.teachers t1 where t1.school_id in (select s1.id from public.schools s1 where s1.school_name ilike $1 escape '\'))$q$;
  end if;
  if p_state  is not null then v_cond := v_cond || ' and s.state = $2';  end if;
  if p_status is not null then v_cond := v_cond || ' and t.status = $3'; end if;
  if p_risk   is not null then v_cond := v_cond || ' and t.risk = $4';   end if;
  if p_state  is not null then v_join := ' left join public.schools s on s.id = t.school_id'; end if;

  if v_pattern is not null then
    -- evaluate the (expensive) search once; reuse the id set for count and page
    execute $q$select coalesce(pg_catalog.array_agg(t.id), '{}'::pg_catalog.int8[]) from public.teachers t$q$
        || v_join || ' where true' || v_search || v_cond
      into v_ids using v_pattern, p_state, p_status, p_risk;
    v_total := coalesce(pg_catalog.cardinality(v_ids), 0);
  else
    execute 'select pg_catalog.count(*) from public.teachers t' || v_join || ' where true' || v_cond
      into v_total using v_pattern, p_state, p_status, p_risk;
  end if;

  v_pages  := pg_catalog.ceil(v_total::numeric / v_size)::integer;
  v_page   := least(greatest(coalesce(p_page, 1), 1), greatest(v_pages, 1));
  v_offset := (v_page - 1)::bigint * v_size;

  execute $q$select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
           'id', x.id, 'name', x.name, 'status', x.status, 'risk', x.risk,
           'total_reports', x.total_reports, 'school_id', x.school_id,
           'schools', case when x.s_id is null then null else pg_catalog.jsonb_build_object(
                'id', x.s_id, 'school_name', x.school_name, 'city', x.city, 'state', x.state) end)
         order by x.name asc, x.id asc), '[]'::jsonb)
    from (select t.id, t.name, t.status, t.risk, t.total_reports, t.school_id,
                 s.id as s_id, s.school_name, s.city, s.state
          from public.teachers t left join public.schools s on s.id = t.school_id
          where true$q$
        || case when v_pattern is not null then ' and t.id = any($7)' else v_cond end
        || $q$
          order by t.name asc, t.id asc limit $5 offset $6) x$q$
    into v_rows using v_pattern, p_state, p_status, p_risk, v_size, v_offset, v_ids;

  return pg_catalog.jsonb_build_object(
    'teachers', v_rows,
    'pagination', pg_catalog.jsonb_build_object(
      'page', v_page, 'pageSize', v_size, 'total', v_total, 'totalPages', v_pages,
      'requestedPage', p_page));
end
$fn$;

comment on function public.admin_search_teachers(text, text, smallint, text, integer, integer) is
  'Admin teacher list: search teacher or school name (literal, case-insensitive), state/status/risk filters, exact total, page clamped. service_role only.';

revoke all on function public.admin_search_teachers(text, text, smallint, text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.admin_search_teachers(text, text, smallint, text, integer, integer)
  to service_role;
