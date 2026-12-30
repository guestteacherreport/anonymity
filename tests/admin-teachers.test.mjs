// Run with: node --experimental-strip-types --test tests/admin-teachers.test.mjs
//
// Feature 2.2 (Admin > Teachers). Pure-helper checks plus static checks of the
// route/page source. No database or network: nothing here can touch production.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  DEFAULT_TEACHER_LIST_STATE,
  buildTeacherListHref,
  hasActiveTeacherFilters,
  parseTeacherListState,
  serializeTeacherListState,
} from "../lib/pagination.ts";
import {
  SCHOOL_LOOKUP_LIMIT,
  TEACHER_SEARCH_RPC,
  normalizeTeacherName,
  parseSchoolId,
  validateTeacherInput,
} from "../lib/adminTeachers.ts";

const status = (v) => (v === 1 || v === "1" || v === "Active" ? 1 : v === 0 || v === "0" || v === "Inactive" ? 0 : null);
const params = (o) => new URLSearchParams(o);
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("list state: defaults and URL round trip", () => {
  assert.deepEqual(parseTeacherListState(params({})), DEFAULT_TEACHER_LIST_STATE);
  const s = parseTeacherListState(params({ q: " lincoln ", state: "tx", status: "Active", risk: "High", page: "3", size: "25" }));
  assert.deepEqual(s, { page: 3, pageSize: 25, q: "lincoln", state: "TX", status: "Active", risk: "High" });
  assert.deepEqual(parseTeacherListState(new URLSearchParams(serializeTeacherListState(s))), s);
  assert.equal(buildTeacherListHref(DEFAULT_TEACHER_LIST_STATE), "/admin/teachers");
});

test("list state: invalid page / filter values fall back safely", () => {
  for (const page of ["0", "-3", "abc", "1.5", "", "1e3"]) {
    assert.equal(parseTeacherListState(params({ page })).page, 1, page);
  }
  const s = parseTeacherListState(params({ state: "Texas", status: "Deleted", risk: "N/A", size: "7" }));
  assert.equal(s.state, "All");
  assert.equal(s.status, "All");
  assert.equal(s.risk, "All");
  assert.equal(s.pageSize, 10);
});

test("list state: filters combine with search; changing one keeps the others", () => {
  const s = { ...DEFAULT_TEACHER_LIST_STATE, q: "smith", state: "NY", status: "Inactive", risk: "Low", page: 4 };
  const qs = serializeTeacherListState({ ...s, risk: "High", page: 1 });
  const back = parseTeacherListState(new URLSearchParams(qs));
  assert.equal(back.q, "smith");
  assert.equal(back.state, "NY");
  assert.equal(back.status, "Inactive");
  assert.equal(back.risk, "High");
  assert.equal(back.page, 1);
  assert.ok(hasActiveTeacherFilters(s));
  assert.ok(!hasActiveTeacherFilters(DEFAULT_TEACHER_LIST_STATE));
});

test("create/edit validation", () => {
  const ok = validateTeacherInput({ name: "  Ann   Lee ", status: "Active", school_id: "12" }, status);
  assert.deepEqual(ok, { ok: true, value: { name: "Ann Lee", status: 1, schoolId: 12, city: undefined, state: undefined, zipcode: undefined } });
  const bad = (b) => validateTeacherInput(b, status);
  assert.equal(bad(null).ok, false);
  assert.equal(bad({ status: 1, school_id: 1 }).ok, false); // no name
  assert.equal(bad({ name: "   ", status: 1, school_id: 1 }).ok, false);
  assert.equal(bad({ name: "A", school_id: 1 }).ok, false); // no status
  assert.equal(bad({ name: "A", status: "maybe", school_id: 1 }).ok, false);
  assert.equal(bad({ name: "A", status: 1 }).ok, false); // no school
  for (const school_id of [0, -1, 1.5, "abc", "1; drop table", null]) {
    assert.equal(bad({ name: "A", status: 1, school_id }).ok, false, String(school_id));
  }
  assert.equal(bad({ name: "A".repeat(256), status: 1, school_id: 1 }).ok, false);
  assert.equal(bad({ name: "A\u0000B", status: 1, school_id: 1 }).ok, false);
  assert.equal(bad({ name: "A", status: 1, school_id: 1, zipcode: 5 }).ok, false); // wrong type
  assert.equal(normalizeTeacherName(42).ok, false);
  assert.equal(parseSchoolId(" 7 "), 7);
});

test("school reassignment: school_id is part of the validated payload", () => {
  const r = validateTeacherInput({ name: "Ann", status: 0, school_id: 99 }, status);
  assert.ok(r.ok && r.value.schoolId === 99 && r.value.status === 0);
});

test("every Admin Teachers handler enforces requireAdmin before touching data", () => {
  for (const file of [
    "app/api/admin/teachers/route.ts",
    "app/api/admin/teachers/[id]/route.ts",
    "app/api/admin/teachers/school-lookup/route.ts",
  ]) {
    const src = read(file);
    const handlers = src.match(/export async function (GET|POST|PUT|DELETE)/g) || [];
    const guards = src.match(/await requireAdmin\(\)/g) || [];
    assert.ok(handlers.length > 0, file);
    assert.equal(guards.length, handlers.length, `${file}: ${handlers.length} handlers, ${guards.length} guards`);
    for (const m of src.matchAll(/export async function \w+[\s\S]*?requireAdmin\(\)/g)) {
      assert.ok(!/supabase\s*\.\s*from/.test(m[0]), `${file}: query before auth check`);
    }
  }
});

test("list query: one RPC, no PostgREST search path, no row cap, no truncation banner", () => {
  const src = read("lib/adminTeachers.ts");
  assert.equal(TEACHER_SEARCH_RPC, "admin_search_teachers");
  assert.match(src, /\.rpc\(currentYear \? TEACHER_YEAR_SEARCH_RPC : TEACHER_SEARCH_RPC,/);
  for (const gone of [".or(", "SCHOOL_MATCH_LIMIT", "RANGE_NOT_SATISFIABLE", "TEACHER_LIST_SELECT", "schools!inner"]) {
    assert.ok(!src.includes(gone), gone);
  }
  assert.ok(!/service_role|SERVICE_ROLE/.test(src));
  const page = read("app/(protected)/admin/(other pages)/teachers/page.tsx");
  assert.ok(!/truncated/i.test(page), "truncation banner removed");
  assert.match(page, /pageSyncTarget\(/);
  // A too-short search must say the rows shown are not its results.
  assert.match(page, /still shows results for/);
  assert.match(page, /not filtered by your current search/);
});
test("school lookup is limited and needs a minimum search length", () => {
  assert.ok(SCHOOL_LOOKUP_LIMIT <= 50);
  const src = read("app/api/admin/teachers/school-lookup/route.ts");
  assert.match(src, /\.limit\(SCHOOL_LOOKUP_LIMIT\)/);
  assert.match(src, /SCHOOL_LOOKUP_MIN_CHARS/);
});

test("delete is refused when reports or calendar events reference the teacher", () => {
  const src = read("app/api/admin/teachers/[id]/route.ts");
  const del = src.slice(src.indexOf("export async function DELETE"));
  assert.match(del, /from\("reports"\)[\s\S]*eq\("teacher_id"/);
  assert.match(del, /from\("calendar_event"\)[\s\S]*eq\("teacher_id"/);
  assert.match(del, /status: 409/);
  assert.ok(del.indexOf("status: 409") < del.indexOf('.delete()'), "dependency check must come before the delete");
  assert.ok(!/error\.message/.test(src), "database messages must not reach the client");
});

test("page: URL state, confirmation, disabled-while-saving, accessible icon buttons", () => {
  const page = read("app/(protected)/admin/(other pages)/teachers/page.tsx");
  assert.match(page, /parseTeacherListState\(searchParams\)/);
  assert.match(page, /handleFilterChange[\s\S]*page: 1/);
  assert.match(page, /pageSyncTarget\(currentPage, data\.pagination\?\.page\)/); // follow the page the server served
  assert.match(page, /aria-label=\{`Edit \$\{t\.name\}`\}/);
  assert.match(page, /aria-label=\{`Delete \$\{t\.name\}`\}/);
  assert.match(page, /role="alertdialog"/);
  assert.match(page, /setToDelete\(t\)/); // delete button only opens the dialog
  assert.ok(!/fetch\([^)]*DELETE/.test(page.split("confirmDelete")[0]), "no delete before confirmation");
  assert.match(page, /disabled=\{saving\}/);
  assert.match(page, /disabled=\{deleting\}/);
  // The form edits location. Behaviour (name-only edit keeps it, etc.) is covered in
  // admin-teachers-behaviour.test.mjs; here we pin the safeguards that make that safe:
  // location is only sent once the stored values have loaded (a slow/failed load
  // must never send blanks), and the inputs are locked until then.
  assert.match(page, /fetch\(`\/api\/admin\/teachers\/\$\{teacher\.id\}`/); // loads stored values
  assert.match(page, /if \(locLoaded\) \{\s*payload\.city = city\.trim\(\);\s*payload\.state = stateVal\.trim\(\);\s*payload\.zipcode = zipcode\.trim\(\);\s*\}/);
  assert.match(page, /disabled=\{saving \|\| !locLoaded\}/);
  assert.match(page, /useState\(mode === "add"\)/); // edit starts not-loaded
  assert.match(page, /\/api\/admin\/teachers\/school-lookup/);
  assert.match(page, /First|Pagination/);
});

test("sidebar: Teachers sits directly under Schools", () => {
  const src = read("app/components/Sidebar.tsx");
  const names = [...src.matchAll(/name: "([^"]+)"/g)].map((m) => m[1]);
  assert.equal(names[names.indexOf("Schools") + 1], "Teachers");
});
