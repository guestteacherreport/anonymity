// Run with: node --experimental-strip-types --test tests/admin-teacher-stats.test.mjs
//
// Admin > Teachers statistics (total / active / inactive). The real service and
// route run against a recording FAKE Supabase client (tests/helpers/). No
// database, network or credential is touched.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";

register("./helpers/alias-loader.mjs", import.meta.url);

const { getTeacherStats } = await import("../lib/adminTeacherStats.ts");
const { GET } = await import("../app/api/admin/teachers/stats/route.ts");
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

// An in-memory teachers table behind the head-count query shape the service uses.
function fakeDb(rows, { failOn } = {}) {
  const log = [];
  return {
    log,
    from(table) {
      const q = { table, filters: [], opts: null };
      const api = {
        select(cols, opts) { q.opts = opts; return api; },
        eq(col, val) { q.filters.push([col, val]); return api; },
        limit(n) { q.limit = n; return api; },
        then(resolve, reject) {
          log.push(q);
          if (failOn !== undefined && q.filters.some(([, v]) => v === failOn)) return Promise.resolve({ count: null, error: new Error("boom") }).then(resolve, reject);
          const n = rows.filter((r) => q.filters.every(([c, v]) => r[c] === v)).length;
          return Promise.resolve({ count: n, error: null }).then(resolve, reject);
        },
      };
      return api;
    },
  };
}

const rows = [
  ...Array.from({ length: 7 }, (_, i) => ({ id: i, status: 1, name: `Active ${i}` })),
  ...Array.from({ length: 3 }, (_, i) => ({ id: 100 + i, status: 0, name: `Inactive ${i}` })),
];

test("stats: exact total, active (1) and inactive (0) counts", async () => {
  assert.deepEqual(await getTeacherStats(fakeDb(rows)), { total: 10, active: 7, inactive: 3, other: 0 });
});

test("stats: all counts are exact counts via a zero-row GET (not HEAD), filtered only by status (global, no search/page)", async () => {
  const db = fakeDb(rows);
  await getTeacherStats(db);
  assert.equal(db.log.length, 3);
  for (const q of db.log) {
    assert.equal(q.table, "teachers");
    assert.deepEqual(q.opts, { count: "exact" }, "a GET count, never HEAD");
    assert.equal(q.limit, 0, "no rows are transferred");
  }
  const filters = db.log.map((q) => JSON.stringify(q.filters)).sort();
  assert.deepEqual(filters, ["[[\"status\",0]]", "[[\"status\",1]]", "[]"]);
});

test("stats: teachers with a missing or legacy status are reported, not dropped", async () => {
  const s = await getTeacherStats(fakeDb([...rows, { id: 500, status: null }, { id: 501, status: 2 }]));
  assert.deepEqual(s, { total: 12, active: 7, inactive: 3, other: 2 });
  assert.equal(s.total, s.active + s.inactive + s.other);
});

test("stats: an empty table is zeros, a database error is not swallowed", async () => {
  assert.deepEqual(await getTeacherStats(fakeDb([])), { total: 0, active: 0, inactive: 0, other: 0 });
  await assert.rejects(getTeacherStats(fakeDb(rows, { failOn: 0 })));
});

test("route: an admin gets the counts (no-store)", async () => {
  globalThis.__t = { log: [], adminDenied: null, answer: (q) => {
    const status = q.steps.find((s) => s[0] === "eq")?.[2];
    return { count: status === 1 ? 7 : status === 0 ? 3 : 10, error: null };
  } };
  const res = await GET();
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.deepEqual(await res.json(), { success: true, stats: { total: 10, active: 7, inactive: 3, other: 0 } });
});

test("route: unauthorized callers get 401/403 and the database is never queried", async () => {
  for (const status of [401, 403]) {
    globalThis.__t = { log: [], adminDenied: Response.json({ success: false }, { status }), answer: () => ({ count: 1, error: null }) };
    const res = await GET();
    assert.equal(res.status, status);
    assert.equal(globalThis.__t.log.length, 0);
  }
});

test("route: a database failure is a 500 without internal details", async () => {
  globalThis.__t = { log: [], adminDenied: null, answer: () => ({ count: null, error: { message: "secret db detail" } }) };
  const res = await GET();
  assert.equal(res.status, 500);
  assert.doesNotMatch(JSON.stringify(await res.json()), /secret/);
});

test("route calls requireAdmin first, and the Teachers page shows the global figures", () => {
  const route = read("app/api/admin/teachers/stats/route.ts");
  assert.ok(route.indexOf("requireAdmin()") < route.indexOf("getTeacherStats("));
  assert.match(route, /if \(auth\.response\) return auth\.response;/);
  assert.doesNotMatch(route, /searchParams|nextUrl/); // global: ignores any query string
  const page = read("app/(protected)/admin/(other pages)/teachers/page.tsx");
  assert.match(page, /fetch\("\/api\/admin\/teachers\/stats"/);
  assert.match(page, /\}, \[refreshKey\]\);/); // refreshed after add / edit / delete, not on search or page changes
  for (const label of ["Total teachers", "Active teachers", "Inactive teachers"]) assert.ok(page.includes(label), label);
});
