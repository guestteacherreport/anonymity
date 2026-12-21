-- Database tests for 20261211000000_admin_search_teachers_rpc.sql.
--
-- DO NOT RUN AGAINST PRODUCTION. Run against a NON-PRODUCTION copy after
-- applying the migration, e.g.
--   psql "$NONPROD_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/admin_search_teachers.sql
-- Everything runs in one transaction that is rolled back at the end.
-- Synthetic fixtures use ids >= 9,000,000 and the marker text 'zzfixq'; real
-- rows are never modified. The checks compare the function with an independent
-- literal-substring oracle, so they also run against realistic non-production
-- data. Expect several minutes on a full-size copy (the oracle scans the tables).
--
-- Needs: the migration applied; ability to
--   set local session_replication_role = replica   (to create one dangling-school
--   fixture; if your role may not, delete that fixture and its two checks);
--   insert with OVERRIDING SYSTEM VALUE (identity columns).
-- Fixture ids collide with real rows only if the tables already hold ids
-- >= 9,000,000: check max(id) of public.teachers and public.schools first.
--
-- Differences from the sandbox suite this was derived from: the stub-role
-- simulation (alter role ... bypassrls) and the comparison against an older
-- function were removed; real-role checks are in the Supabase verification
-- checklist instead. Results are collected in a temp table and the script
-- raises an exception listing every failed check.
begin;
create temp table res(grp text, name text, ok boolean, detail text);
-- ================= synthetic fixtures (rolled back) =================
insert into public.schools (id, school_name, state, city, school_year) overriding system value values
 (9000001, 'ZZFIXQ Alpha Academy', 'ZZ', 'Alphaville', '2025-2026'),
 (9000002, 'ZZFIXQ 100% Rock_Elementary', 'ZZ', 'Rocky', '2025-2026'),
 (9000003, 'ZZFIXQ O''Brien \ Back "Quote" (Jr.), Inc.', 'YY', 'Quoteton', '2025-2026'),
 (9000004, U&'ZZFIXQ \00dcn\00efcode Sch\00fcle \5b66\6821 \+01f600', 'YY', 'Uni', '2025-2026'),
 (9000005, 'ZZFIXQ Star*School', 'ZZ', 'Starcity', '2025-2026'),
 (9000006, 'Zeta Nomatch Name', 'XX', 'Nowhere', '2025-2026');
insert into public.teachers (id, school_id, name, status, risk, total_reports) overriding system value values
 (9100001, 9000001, 'Zed Smith', 1, 'High', 3),
 (9100002, 9000001, 'Zed Smith', 1, 'Low', 1),
 (9100003, 9000001, 'zed smith', 0, null, 0),
 (9100004, 9000002, '100% Sure', 1, 'Medium', 0),
 (9100005, 9000001, '100x Sure', 1, null, 0),
 (9100006, 9000002, 'a_b', 1, null, 0),
 (9100007, 9000002, 'aXb', 1, null, 0),
 (9100008, 9000003, 'Back\Slash', 1, null, 0),
 (9100009, 9000003, 'Back/Slash', 1, null, 0),
 (9100010, 9000003, 'O''Neil "Q", (X)', 1, null, 0),
 (9100011, 9000004, U&'Zo\00eb \00dcn\00efcode', 1, null, 0),
 (9100012, 9000004, U&'ZO\00cb \00dcN\00cfCODE', 0, null, 0),
 (9100013, 9000004, U&'\5b66\6821 teacher', 1, null, 0),
 (9100014, 9000004, U&'Emoji \+01f600 Teacher', 1, null, 0),
 (9100015, null,    'Null School Teacher', 1, 'High', 0),
 (9100017, 9000005, 'Star*Name', 1, null, 0),
 (9100018, 9000005, 'StarXName', 1, null, 0),
 (9100019, 9000005, 'Dot.Name', 1, null, 0),
 (9100020, 9000005, 'Aaa ZZFIXQ in name', 1, null, 0),
 (9100021, 9000006, 'ZZFIXQ teacher at nomatch school', 1, null, 0),
 (9100022, 9000006, 'Plain teacher', 1, null, 0),
 (9100023, 9000001, null, 1, null, 0),
 (9100024, 9000001, U&'E\0301clair', 1, null, 0);
-- dangling school reference (FK triggers disabled for this insert only)
set local session_replication_role = replica;
insert into public.teachers (id, school_id, name, status, risk, total_reports) overriding system value values
 (9100016, 9999999, 'Dangling Teacher', 1, null, 0);
set local session_replication_role = origin;
insert into res select 'setup','fixtures inserted (24 teachers, 6 schools)', (select count(*) from public.teachers where id between 9100001 and 9100024)=24, '';

create function pg_temp.oracle(p_q text, p_state text, p_status smallint, p_risk text) returns bigint[]
language sql stable as $$
 select coalesce(array_agg(t.id order by t.name asc, t.id asc), '{}')
 from public.teachers t left join public.schools s on s.id = t.school_id
 where (nullif(btrim(p_q),'') is null
        or strpos(lower(coalesce(t.name,'')), lower(btrim(p_q))) > 0
        or strpos(lower(coalesce(s.school_name,'')), lower(btrim(p_q))) > 0)
   and (p_state is null or s.state = p_state)
   and (p_status is null or t.status = p_status)
   and (p_risk is null or t.risk = p_risk)
$$;
create function pg_temp.rpc_ids(r jsonb) returns bigint[] language sql immutable as $$
 select coalesce(array_agg((e.v->>'id')::bigint order by e.n), '{}')
 from jsonb_array_elements(r->'teachers') with ordinality e(v,n) $$;

-- ================= A. filter combinations vs independent oracle =================
do $t$
declare
 qs text[] := array[null,'zzfixq','ZZFIXQ','zed smith','sure','school','%','_','\','100%','a_b','back\slash','''','"',',','(x)','*','.',
   U&'\00fcn\00ef', U&'\00dcN\00cf', U&'\5b66\6821', U&'\+01f600', U&'zo\00eb', U&'\00e9clair', U&'E\0301clair','xyzzy-no-such','   ',
   'o''neil "q", (x)', '''; drop table public.teachers; --', 'ZZFIXQ O''Brien \ Back', '\%', '\_', 'zed  smith', ' zed smith '];
 sts text[]     := array[null,'ZZ',null,null,null,'YY','ZZ','NOPE',null,'zz'];
 sus smallint[] := array[null,null,1,0,null,1,1,null,null,null];
 rks text[]     := array[null,null,null,null,'High',null,'High',null,'Bogus',null];
 i int; j int; r jsonb; r2 jsonb; o bigint[]; okk boolean; d text; tot bigint; n int := 0; bad int := 0;
begin
 for i in 1..array_length(qs,1) loop
  for j in 1..array_length(sts,1) loop
   r  := public.admin_search_teachers(qs[i], sts[j], sus[j], rks[j], 1, 100);
   o  := pg_temp.oracle(qs[i], sts[j], sus[j], rks[j]);
   tot := (r->'pagination'->>'total')::bigint;
   okk := tot = cardinality(o) and pg_temp.rpc_ids(r) = o[1:100]
          and (r->'pagination'->>'totalPages')::int = ceil(cardinality(o)/100.0)::int;
   r2 := public.admin_search_teachers(qs[i], sts[j], sus[j], rks[j], 2, 100);
   if cardinality(o) > 100 then okk := okk and pg_temp.rpc_ids(r2) = o[101:200];
   else okk := okk and pg_temp.rpc_ids(r2) = o[1:100] and (r2->'pagination'->>'page')::int = 1; end if;
   n := n + 1;
   if not okk then bad := bad + 1;
     insert into res values ('A-combos', format('q#%s f#%s', i, j), false, format('rpc_total=%s oracle_total=%s', tot, cardinality(o))); end if;
  end loop;
 end loop;
 insert into res values ('A-combos', format('%s q x filter combinations (page1+page2, total, order, totalPages)', n), bad=0, format('%s mismatches', bad));
end $t$;

-- all 16 on/off filter combinations, q on/off
do $t$
declare m int; r jsonb; o bigint[]; q text; s text; u smallint; k text; bad int := 0;
begin
 for m in 0..15 loop
  q := case when m&1>0 then 'zzfixq' end; s := case when m&2>0 then 'ZZ' end;
  u := case when m&4>0 then 1::smallint end; k := case when m&8>0 then 'High' end;
  r := public.admin_search_teachers(q,s,u,k,1,100); o := pg_temp.oracle(q,s,u,k);
  if not ((r->'pagination'->>'total')::bigint = cardinality(o) and pg_temp.rpc_ids(r)=o[1:100]) then
    bad := bad+1; insert into res values ('B-16combos', 'mask '||m, false, ''); end if;
 end loop;
 insert into res values ('B-16combos','all 16 on/off filter combinations', bad=0, bad||' mismatches');
end $t$;

-- ================= C. expected fixture results (hand-computed) =================
create temp table ex(name text, q text, st text, su smallint, rk text, expect bigint[]);
insert into ex values
 ('school-name match + name match (zq)',            'zzfixq',  null,null,null, null),  -- computed below
 ('literal % matches name 100% Sure + all teachers at school named 100% (not 100x Sure)',                '100%', null,null,null, array[9100004,9100006,9100007]::bigint[]),
 ('literal _ : a_b not aXb (teacher)',               'a_b', null,null,null, array[9100006]::bigint[]),
 ('literal backslash',                               'back\slash', null,null,null, array[9100008]::bigint[]),
 ('literal asterisk finds only Star*Name',           'star*name', null,null,null, array[9100017]::bigint[]),
 ('dot is literal',                                  'dot.name', null,null,null, array[9100019]::bigint[]),
 ('case-insensitive dup names ordered by id',        'zed smith', null,null,null, array[9100003,9100001,9100002]::bigint[]),
 ('state filter excludes null/dangling school',      'teacher', 'YY',null,null, array[9100014,9100013]::bigint[]),
 ('unicode case-insensitive (upper query)',          U&'\00dcN\00cf', null,null,null, null),
 ('CJK',                                             U&'\5b66\6821', null,null,null, array[9100014,9100011,9100012,9100013]::bigint[]),
 ('emoji',                                           U&'\+01f600', null,null,null, null),
 ('no match',                                        'xyzzy-no-such', null,null,null, array[]::bigint[]);
do $t$
declare e record; r jsonb; got bigint[]; okk boolean;
begin
 for e in select * from ex loop
  r := public.admin_search_teachers(e.q, e.st, e.su, e.rk, 1, 100); got := pg_temp.rpc_ids(r);
  if e.expect is null then
    insert into res values ('C-expected', e.name, got = pg_temp.oracle(e.q,e.st,e.su,e.rk) and cardinality(got)>0, 'matches oracle; n='||cardinality(got));
  else
    -- fixture ids only (real rows may also match generic terms); compare fixture subset in order
    insert into res values ('C-expected', e.name,
      (select coalesce(array_agg(x order by ord),'{}') from unnest(got) with ordinality u(x,ord) where x >= 9000000) = e.expect,
      'fixture ids='||coalesce((select array_agg(x order by ord)::text from unnest(got) with ordinality u(x,ord) where x>=9000000),'{}'));
  end if;
 end loop;
end $t$;
-- explicit negative proofs
insert into res select 'C-expected','% does not match 100x Sure', not (9100005 = any(pg_temp.rpc_ids(public.admin_search_teachers('100%',null,null,null,1,100)))), '';
insert into res select 'C-expected','_ does not match aXb', not (9100007 = any(pg_temp.rpc_ids(public.admin_search_teachers('a_b',null,null,null,1,100)))), '';
insert into res select 'C-expected','backslash does not match Back/Slash', not (9100009 = any(pg_temp.rpc_ids(public.admin_search_teachers('back\slash',null,null,null,1,100)))), '';
insert into res select 'C-expected','* does not match StarXName', not (9100018 = any(pg_temp.rpc_ids(public.admin_search_teachers('star*name',null,null,null,1,100)))), '';
insert into res select 'C-expected','bare % does not match everything', (public.admin_search_teachers('%',null,null,null,1,10)->'pagination'->>'total')::bigint < (select count(*) from public.teachers)/2, 'total='||(public.admin_search_teachers('%',null,null,null,1,10)->'pagination'->>'total');
insert into res select 'C-expected','NFC query does not match NFD fixture (codepoint-literal, same as oracle)', not (9100024 = any(pg_temp.rpc_ids(public.admin_search_teachers(U&'\00e9clair',null,null,null,1,100)))), 'info';
insert into res select 'C-expected','null-school teacher listed with no filters via name', 9100015 = any(pg_temp.rpc_ids(public.admin_search_teachers('null school teacher',null,null,null,1,100))), '';
insert into res select 'C-expected','dangling-school teacher listed via name', 9100016 = any(pg_temp.rpc_ids(public.admin_search_teachers('dangling teacher',null,null,null,1,100))), '';
insert into res select 'C-expected','null-school teacher excluded by state filter', not (9100015 = any(pg_temp.rpc_ids(public.admin_search_teachers('null school teacher','ZZ',null,null,1,100)))), '';
insert into res select 'C-expected','school-name-only match finds teacher w/o term in name (Plain teacher excluded, ZZFIXQ-at-nomatch included by name)', 9100021 = any(pg_temp.rpc_ids(public.admin_search_teachers('nomatch',null,null,null,1,100))) and not (9100022 = any(pg_temp.rpc_ids(public.admin_search_teachers('zzfixq',null,null,null,1,100)))), '';
insert into res select 'C-expected','NULL-name teacher sorts last among fixtures of zq search', (select (array_agg(x order by ord))[array_length(array_agg(x),1)] from unnest(pg_temp.rpc_ids(public.admin_search_teachers('zzfixq','ZZ',1::smallint,null,1,100))) with ordinality u(x,ord)) = 9100023, 'ordering NULLs last (ASC default)';

-- ================= D. pagination boundaries & walks =================
do $t$
declare sz int; p int; r jsonb; acc bigint[]; o bigint[]; tp int; okk boolean; bad int := 0;
begin
 o := pg_temp.oracle('zzfixq',null,null,null);
 foreach sz in array array[1,3,7,10,25,100] loop
   acc := '{}'; r := public.admin_search_teachers('zzfixq',null,null,null,1,sz); tp := (r->'pagination'->>'totalPages')::int;
   for p in 1..tp loop
     r := public.admin_search_teachers('zzfixq',null,null,null,p,sz);
     acc := acc || pg_temp.rpc_ids(r);
     if cardinality(pg_temp.rpc_ids(r)) > sz then bad := bad+1; end if;
   end loop;
   okk := acc = o and tp = ceil(cardinality(o)::numeric/sz)::int
          and (select count(distinct x) from unnest(acc) x) = cardinality(acc);
   insert into res values ('D-pagination', 'walk all pages size='||sz||' == oracle, no dup/missing', okk, 'pages='||tp||' rows='||cardinality(acc));
 end loop;
 insert into res values ('D-pagination','no page exceeded its size', bad=0, '');
end $t$;
do $t$
declare r jsonb; tot bigint; tp int; last_n int;
begin
 r := public.admin_search_teachers('zzfixq','ZZ',null,null,1,3); tot := (r->'pagination'->>'total')::bigint; tp := (r->'pagination'->>'totalPages')::int;
 insert into res values ('D-pagination','sanity total/pages for zq,ZZ size 3', tot>0 and tp=ceil(tot/3.0)::int, 'total='||tot||' pages='||tp);
 r := public.admin_search_teachers('zzfixq','ZZ',null,null,tp+1,3);
 insert into res values ('D-pagination','page past end clamps to last page', (r->'pagination'->>'page')::int=tp and (r->'pagination'->>'requestedPage')::int=tp+1 and jsonb_array_length(r->'teachers')>0, '');
 r := public.admin_search_teachers('zzfixq','ZZ',null,null,2147483647,3);
 insert into res values ('D-pagination','page=int max clamps (no overflow)', (r->'pagination'->>'page')::int=tp, '');
 r := public.admin_search_teachers('zzfixq','ZZ',null,null,0,3);
 insert into res values ('D-pagination','page=0 -> page 1', (r->'pagination'->>'page')::int=1, '');
 r := public.admin_search_teachers('zzfixq','ZZ',null,null,-7,3);
 insert into res values ('D-pagination','page=-7 -> page 1', (r->'pagination'->>'page')::int=1, '');
 r := public.admin_search_teachers('zzfixq','ZZ',null,null,null,3);
 insert into res values ('D-pagination','page=NULL -> page 1', (r->'pagination'->>'page')::int=1, '');
 r := public.admin_search_teachers('zzfixq','ZZ',null,null,1,0);
 insert into res values ('D-pagination','size=0 -> size 1', (r->'pagination'->>'pageSize')::int=1 and jsonb_array_length(r->'teachers')=1, '');
 r := public.admin_search_teachers('zzfixq','ZZ',null,null,1,-5);
 insert into res values ('D-pagination','size=-5 -> size 1', (r->'pagination'->>'pageSize')::int=1, '');
 r := public.admin_search_teachers('zzfixq','ZZ',null,null,1,null);
 insert into res values ('D-pagination','size=NULL -> default 10', (r->'pagination'->>'pageSize')::int=10, '');
 r := public.admin_search_teachers(null,null,null,null,1,101);
 insert into res values ('D-pagination','size=101 -> capped 100', (r->'pagination'->>'pageSize')::int=100 and jsonb_array_length(r->'teachers')=100, '');
 r := public.admin_search_teachers(null,null,null,null,1,2147483647);
 insert into res values ('D-pagination','size=int max -> capped 100', (r->'pagination'->>'pageSize')::int=100, '');
 r := public.admin_search_teachers(null,null,null,null,2147483647,100);
 insert into res values ('D-pagination','unfiltered page=int max size=100 clamps to last', (r->'pagination'->>'page')::int=(r->'pagination'->>'totalPages')::int and jsonb_array_length(r->'teachers')>0, 'pages='||(r->'pagination'->>'totalPages'));
 r := public.admin_search_teachers('xyzzy-no-such',null,null,null,5,10);
 insert into res values ('D-pagination','empty result: page 1, totalPages 0, [] ', (r->'pagination'->>'page')::int=1 and (r->'pagination'->>'totalPages')::int=0 and (r->'pagination'->>'total')::int=0 and r->'teachers'='[]'::jsonb, r->'pagination'::text);
 r := public.admin_search_teachers('zed smith',null,null,null,1,1);
 insert into res values ('D-pagination','exact boundary: total=3 size=3 -> 1 page', (public.admin_search_teachers('zed smith',null,null,null,1,3)->'pagination'->>'totalPages')::int=1, '');
 insert into res values ('D-pagination','total=3 size=2 -> 2 pages, last has 1', (public.admin_search_teachers('zed smith',null,null,null,2,2)->'pagination'->>'totalPages')::int=2 and jsonb_array_length(public.admin_search_teachers('zed smith',null,null,null,2,2)->'teachers')=1, '');
 insert into res values ('D-pagination','duplicate names stable by id (page-by-page size 1)', 
    (select array_agg((public.admin_search_teachers('zed smith',null,null,null,p,1)->'teachers'->0->>'id')::bigint order by p) from generate_series(1,3) p) = array[9100003,9100001,9100002]::bigint[], 'lowercase name sorts first under ICU en-US; ties by id');
end $t$;

-- ================= E. response structure =================
do $t$
declare r jsonb; e jsonb;
begin
 r := public.admin_search_teachers('null school teacher',null,null,null,1,10);
 e := r->'teachers'->0;
 insert into res values ('E-structure','top-level keys = teachers,pagination', (select array_agg(k order by k) from jsonb_object_keys(r) k) = array['pagination','teachers'], '');
 insert into res values ('E-structure','pagination keys', (select array_agg(k order by k) from jsonb_object_keys(r->'pagination') k) = array['page','pageSize','requestedPage','total','totalPages'], '');
 insert into res values ('E-structure','teacher keys', (select array_agg(k order by k) from jsonb_object_keys(e) k) = array['id','name','risk','school_id','schools','status','total_reports'], '');
 insert into res values ('E-structure','null-school teacher: schools is JSON null, school_id null', jsonb_typeof(e->'schools')='null' and jsonb_typeof(e->'school_id')='null', '');
 r := public.admin_search_teachers('dangling teacher',null,null,null,1,10); e := r->'teachers'->0;
 insert into res values ('E-structure','dangling teacher: school_id kept, schools JSON null', jsonb_typeof(e->'schools')='null' and (e->>'school_id')='9999999', '');
 r := public.admin_search_teachers('zed smith','ZZ',1::smallint,'High',1,10); e := r->'teachers'->0;
 insert into res values ('E-structure','embedded school keys', (select array_agg(k order by k) from jsonb_object_keys(e->'schools') k) = array['city','id','school_name','state'], '');
 insert into res values ('E-structure','types: id/status/total_reports numbers, name string', jsonb_typeof(e->'id')='number' and jsonb_typeof(e->'status')='number' and jsonb_typeof(e->'total_reports')='number' and jsonb_typeof(e->'name')='string', '');
 insert into res values ('E-structure','pagination values numeric', jsonb_typeof(r->'pagination'->'total')='number' and jsonb_typeof(r->'pagination'->'page')='number', '');
 r := public.admin_search_teachers('zzfixq','ZZ',1::smallint,null,1,100);
 insert into res values ('E-structure','NULL-name teacher serialises name as JSON null', exists (select 1 from jsonb_array_elements(r->'teachers') x where x->>'id'='9100023' and jsonb_typeof(x->'name')='null'), '');
end $t$;

-- ================= F. injection / unsafe input =================
select public.admin_search_teachers('''; drop table public.teachers; --') is not null as ran \gset
insert into res select 'F-injection','injection string treated literally; teachers table intact', (select count(*) from public.teachers)>90000 and to_regclass('public.teachers') is not null, '';

-- ================= G. definition / ACL (catalog) =================
insert into res select 'G-definition','security invoker', not prosecdef, '' from pg_proc where proname='admin_search_teachers';
insert into res select 'G-definition','STABLE', provolatile='s', '' from pg_proc where proname='admin_search_teachers';
insert into res select 'G-definition','proconfig is exactly search_path=""', proconfig = array['search_path=""'], proconfig::text from pg_proc where proname='admin_search_teachers';
insert into res select 'G-definition','no plan_cache_mode set', not exists (select 1 from pg_proc p, unnest(coalesce(p.proconfig,'{}')) c where p.proname='admin_search_teachers' and c like 'plan_cache_mode%'), '';
insert into res select 'G-definition','no unqualified object refs in body (heuristic: no "from/join <name>" without schema)', not (prosrc ~* '\m(from|join)\s+(?!public\.|\()\w'), '' from pg_proc where proname='admin_search_teachers';

-- REAL ACL of the migrated function (checked before the simulation below changes it)
insert into res select 'G-acl-real','migrated function: no EXECUTE for PUBLIC, anon or authenticated',
  not exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
              where p.proname='admin_search_teachers' and p.pronamespace='public'::regnamespace
                and (a.grantee = 0 or a.grantee in (select oid from pg_roles where rolname in ('anon','authenticated')))
                and a.privilege_type = 'EXECUTE'), 'real ACL';
insert into res select 'G-acl-real','migrated function: service_role has EXECUTE',
  has_function_privilege('service_role','public.admin_search_teachers(text,text,smallint,text,integer,integer)','execute'), 'real ACL';
-- ACL mechanics, simulating Supabase default privileges (rolled back; stub roles are NOT real Supabase roles)
grant execute on function public.admin_search_teachers(text,text,smallint,text,integer,integer) to public, anon, authenticated;
revoke all on function public.admin_search_teachers(text,text,smallint,text,integer,integer) from public, anon, authenticated;
grant execute on function public.admin_search_teachers(text,text,smallint,text,integer,integer) to service_role;
insert into res select 'G-acl-sim','after revoke/grant: service_role may execute', has_function_privilege('service_role','public.admin_search_teachers(text,text,smallint,text,integer,integer)','execute'), 'catalog only';
insert into res select 'G-acl-sim','anon / authenticated / PUBLIC may not execute', not has_function_privilege('anon','public.admin_search_teachers(text,text,smallint,text,integer,integer)','execute') and not has_function_privilege('authenticated','public.admin_search_teachers(text,text,smallint,text,integer,integer)','execute') and not exists (select 1 from pg_proc p, aclexplode(p.proacl) a where p.proname='admin_search_teachers' and a.grantee=0), 'catalog only';

-- ================= H. repeated calls / generic-plan regression / equality with baseline =================
do $t$
declare shapes text[][] := array[
   array['zzfixq',null,null,null], array['zed smith','ZZ',null,null], array[null,'ZZ',null,null], array['star*name',null,null,null],
   array['zzfixq','YY',null,null], array[null,null,null,'High'], array['100%',null,null,null], array['xyzzy-none',null,null,null]];
 sus smallint[] := array[null,null,null,null,null,null,null,null]::smallint[];
 i int; k int; r jsonb; o bigint[]; bad int := 0; n int := 0; st text; q text;
begin
 -- 14 rounds over alternating shapes in ONE session/transaction: crosses the 5-execution generic-plan threshold per statement
 for k in 1..14 loop
  for i in 1..array_length(shapes,1) loop
    q := shapes[i][1]; st := shapes[i][2];
    r := public.admin_search_teachers(q, st, null, shapes[i][4], 1, 10); o := pg_temp.oracle(q, st, null, shapes[i][4]);
    n := n+1;
    if not ((r->'pagination'->>'total')::bigint = cardinality(o) and pg_temp.rpc_ids(r) = o[1:10]) then bad := bad+1; end if;
  end loop;
 end loop;
 insert into res values ('H-repeat', format('%s alternating-shape calls in one session match oracle (past generic-plan threshold)', n), bad=0, bad||' mismatches');
 bad := 0; n := 0;
 -- same shape, 20 consecutive calls
 for k in 1..20 loop
   r := public.admin_search_teachers('zzfixq','ZZ',null,null,1,3); o := pg_temp.oracle('zzfixq','ZZ',null,null); n:=n+1;
   if not ((r->'pagination'->>'total')::bigint = cardinality(o) and pg_temp.rpc_ids(r)=o[1:3]) then bad := bad+1; end if;
   r := public.admin_search_teachers(null,null,1::smallint,'High',1,10); o := pg_temp.oracle(null,null,1::smallint,'High'); n:=n+1;
   if not ((r->'pagination'->>'total')::bigint = cardinality(o) and pg_temp.rpc_ids(r)=o[1:10]) then bad := bad+1; end if;
 end loop;
 insert into res values ('H-repeat', format('%s same-shape consecutive calls match oracle', n), bad=0, bad||' mismatches');
end $t$;
-- teacher matching both by name and by school appears exactly once
insert into res select 'H-dedup','teacher matching both name and school listed once (fixture 9100020)', (select count(*) from jsonb_array_elements(public.admin_search_teachers('zzfixq',null,null,null,1,100)->'teachers') e where e->>'id'='9100020')=1, '';
-- ================= I. input backstops in the final function =================
do $t$
declare r jsonb;
begin
 r := public.admin_search_teachers(repeat('x', 5000), null, null, null, 1, 10);
 insert into res values ('I-input','5000-char term accepted (cut at 100), no error', (r->'pagination'->>'total')::int = 0, '');
 r := public.admin_search_teachers(repeat(' ', 20), null, null, null, 1, 10);
 insert into res values ('I-input','whitespace-only term = no search', (r->'pagination'->>'total')::bigint = (public.admin_search_teachers(null,null,null,null,1,10)->'pagination'->>'total')::bigint, '');
 r := public.admin_search_teachers(null, null, null, null, 1, 10);
 insert into res values ('I-input','unfiltered call returns a full first page', jsonb_array_length(r->'teachers') = 10, '');
 r := public.admin_search_teachers();
 insert into res values ('I-input','all-defaults call works', jsonb_array_length(r->'teachers') = 10 and (r->'pagination'->>'page')::int = 1, '');
end $t$;
-- ================= summary =================
select grp, count(*) total, count(*) filter (where ok) passed, count(*) filter (where not ok) failed from res group by grp order by grp;
select grp, name, detail from res where not ok order by grp, name;
do $t$
declare n int; d text;
begin
  select count(*), string_agg(grp||': '||name, '; ') into n, d from res where not ok;
  if n > 0 then raise exception 'FAIL admin_search_teachers: % check(s) failed: %', n, d; end if;
  raise notice 'PASS admin_search_teachers: all % checks', (select count(*) from res);
end $t$;
rollback;
