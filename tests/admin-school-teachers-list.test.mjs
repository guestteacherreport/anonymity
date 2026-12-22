// Run with: node --experimental-strip-types --test tests/admin-school-teachers-list.test.mjs
//
// The admin School > Teachers tab reads GET /api/admin/schools/[id]/teachers
// (admin-only). Authorization comes from the REAL lib/apiAuth (next-auth is
// faked, so the session is whatever the test sets); the database is the
// recording fake.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";

register("./helpers/alias-loader.mjs", import.meta.url);

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const req = (url) => Object.assign(new Request(url), { nextUrl: new URL(url) });
const ctx = (id) => ({ params: Promise.resolve({ id: String(id) }) });
const ROW = { id: 7, name: "Ms. Rivera", school_id: 3, status: 1, city: "Austin", state: "TX", zipcode: "78701", total_reports: 99, rating_avg: 3.86, rating_review_count: 3, risk: "Medium" };
const ADMIN = { user: { id: "1", role: "admin" } };
const GUEST = { user: { id: "2", role: "guest_teacher" } };

async function call(url, session, id = 3) {
  const { GET } = await import("../app/api/admin/schools/[id]/teachers/route.ts");
  globalThis.__t = { log: [], useRealAuth: true, session, answer: () => ({ data: [ROW], count: 1, error: null }) };
  const res = await GET(req(url), ctx(id));
  return { res, body: await res.json(), log: globalThis.__t.log };
}
const teacherQueries = (log) => log.filter((q) => q.table === "teachers");

test("unauthenticated request: 401 and the database is never queried", async () => {
  const { res, body, log } = await call("http://x/api/admin/schools/3/teachers", null);
  assert.equal(res.status, 401);
  assert.equal(teacherQueries(log).length, 0);
  assert.ok(!JSON.stringify(body).includes("risk"));
});

test("signed-in non-admin (guest teacher): 403 and the database is never queried", async () => {
  const { res, body, log } = await call("http://x/api/admin/schools/3/teachers", GUEST);
  assert.equal(res.status, 403);
  assert.equal(teacherQueries(log).length, 0);
  assert.ok(!JSON.stringify(body).includes("avg_rating"));
});

test("a session without a role is refused", async () => {
  const { res } = await call("http://x/api/admin/schools/3/teachers", { user: { id: "9" } });
  assert.equal(res.status, 403);
});

test("admin gets every column the Teachers tab shows, in the same response shape", async () => {
  const { res, body, log } = await call("http://x/api/admin/schools/3/teachers", ADMIN);
  assert.equal(res.status, 200);
  const sel = teacherQueries(log)[0].steps.find((s) => s[0] === "select")[1];
  const cols = sel.split(",").map((c) => c.trim());
  for (const c of ["id", "name", "school_id", "status", "city", "state", "zipcode", "rating_avg", "rating_review_count", "risk"]) assert.ok(cols.includes(c), c);
  for (const c of ["avg_rating", "display_avg_rating", "rating_sum", "high_risk_reports", "ai_summary", "teacher_yes"]) assert.ok(!cols.includes(c), c);
  assert.deepEqual(Object.keys(body).sort(), ["hasMore", "pagination", "success", "teachers"]);
  // total_reports is the published version-2 count (rating_review_count), never the stored all-versions counter.
  assert.deepEqual(body.teachers, [{ ...ROW, total_reports: 3 }]);
  assert.deepEqual(body.pagination, { page: 1, limit: 10, total: 1, totalPages: 1 });
});

test("admin search, status, risk filters, sorting and pagination are applied for the path's school", async () => {
  const { log } = await call("http://x/api/admin/schools/3/teachers?search=ri&status=Inactive&risk=High&page=3&limit=20", ADMIN);
  const q = teacherQueries(log)[0];
  const has = (n, ...a) => q.steps.some((s) => s[0] === n && a.every((v, i) => JSON.stringify(s[i + 1]) === JSON.stringify(v)));
  assert.ok(has("eq", "school_id", "3") && has("ilike", "name", "%ri%") && has("eq", "status", 0) && has("eq", "risk", "High"));
  assert.ok(has("order", "name", { ascending: true }) && has("order", "id", { ascending: true }) && has("range", 40, 59));
});

test("search without limit pages 50 at a time; limit is capped at 100", async () => {
  let r = await call("http://x/api/admin/schools/3/teachers?search=a", ADMIN);
  assert.ok(teacherQueries(r.log)[0].steps.some((s) => s[0] === "range" && s[1] === 0 && s[2] === 49));
  r = await call("http://x/api/admin/schools/3/teachers?limit=500", ADMIN);
  assert.ok(teacherQueries(r.log)[0].steps.some((s) => s[0] === "range" && s[2] === 99));
});

test("a page past the end returns an empty page with the real total", async () => {
  const { GET } = await import("../app/api/admin/schools/[id]/teachers/route.ts");
  globalThis.__t = { log: [], useRealAuth: true, session: ADMIN, answer: (q) => (q.steps.some((s) => s[0] === "range") ? { data: null, error: { code: "PGRST103", message: "range" } } : { data: null, count: 4, error: null }) };
  const res = await GET(req("http://x/api/admin/schools/3/teachers?page=9&limit=2"), ctx(3));
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.deepEqual(body, { success: true, teachers: [], hasMore: false, pagination: { page: 9, limit: 2, total: 4, totalPages: 2 } });
});

test("an invalid school id is a 400", async () => {
  for (const id of ["abc", "0", "-2", "1.5"]) {
    const { res, log } = await call("http://x/api/admin/schools/x/teachers", ADMIN, id);
    assert.equal(res.status, 400, id);
    assert.equal(teacherQueries(log).length, 0);
  }
});

test("the Teachers tab fetches the admin endpoint (not the public one) and still sends its filters", () => {
  const tab = read("app/(protected)/admin/(other pages)/schools/[id]/TeachersTab.tsx");
  assert.ok(tab.includes("fetch(`/api/admin/schools/${schoolId}/teachers?${params}`"));
  assert.ok(!tab.includes("fetch(`/api/teachers?"));
  for (const k of ["page:", "limit:", "search:", "risk:", "status:"]) assert.ok(tab.includes(k), k);
});

test("the public pickers still call GET /api/teachers and use only id, name, school_id", () => {
  for (const f of ["app/calendar/page.tsx", "app/submit-report/page.tsx"]) assert.ok(read(f).includes("/api/teachers?"), f);
  assert.ok(!/teacher\.(risk|avg_rating|rating_avg)/.test(read("app/submit-report/page.tsx")));
});

test("management operations stay protected and unchanged: POST (admin|guest_teacher), bulk add and edit/delete (admin)", async () => {
  const pub = read("app/api/teachers/route.ts");
  assert.ok(pub.includes('requireRole(["admin", "guest_teacher"])'));
  const bulk = read("app/api/admin/schools/[id]/teachers/route.ts");
  assert.equal((bulk.match(/requireAdmin\(\)/g) || []).length, 2); // POST + GET
  const one = read("app/api/teachers/[id]/route.ts");
  assert.ok(/requireAdmin|requireRole/.test(one));
  // POST /api/teachers: unauthenticated -> 401 from the real helper.
  const { POST } = await import("../app/api/teachers/route.ts");
  globalThis.__t = { log: [], useRealAuth: true, session: null, answer: () => ({ data: null, error: null }) };
  const res = await POST(Object.assign(new Request("http://x/api/teachers", { method: "POST", body: JSON.stringify({ name: "A", status: "Active", school_id: 3 }) }), { nextUrl: new URL("http://x/api/teachers") }));
  assert.equal(res.status, 401);
  assert.equal(globalThis.__t.log.filter((q) => q.table === "teachers").length, 0);
});

test("the shared authorization helpers are not weakened", () => {
  const src = read("lib/apiAuth.ts");
  assert.ok(src.includes('return requireRole(["admin"])'));
  assert.ok(src.includes("return { response: unauthorized() }") && src.includes("return { response: forbidden() }"));
});
