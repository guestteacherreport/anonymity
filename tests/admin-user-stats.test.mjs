// Run with: node --experimental-strip-types --test tests/admin-user-stats.test.mjs
//
// Admin > Users statistics (total / admins / guest teachers). Real service and
// route against a recording FAKE Supabase client. No database or network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";

register("./helpers/alias-loader.mjs", import.meta.url);

const { getUserStats } = await import("../lib/adminUserStats.ts");
const { GET } = await import("../app/api/admin/users/stats/route.ts");
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

function fakeDb(rows) {
  const log = [];
  return {
    log,
    from(table) {
      const q = { table, filters: [], opts: null };
      const api = {
        select(_c, opts) { q.opts = opts; return api; },
        eq(col, val) { q.filters.push([col, val]); return api; },
        limit(n) { q.limit = n; return api; },
        then(resolve, reject) {
          log.push(q);
          const n = rows.filter((r) => q.filters.every(([c, v]) => r[c] === v)).length;
          return Promise.resolve({ count: n, error: null }).then(resolve, reject);
        },
      };
      return api;
    },
  };
}

const rows = [
  ...Array.from({ length: 2 }, (_, i) => ({ id: i, role: "admin" })),
  ...Array.from({ length: 5 }, (_, i) => ({ id: 10 + i, role: "guest_teacher" })),
];

test("stats: exact total, admin and guest teacher counts", async () => {
  assert.deepEqual(await getUserStats(fakeDb(rows)), { total: 7, admins: 2, guestTeachers: 5, other: 0 });
});

test("stats: exact counts via a zero-row GET (not HEAD) filtered only by role (global)", async () => {
  const db = fakeDb(rows);
  await getUserStats(db);
  assert.equal(db.log.length, 3);
  for (const q of db.log) {
    assert.equal(q.table, "users");
    assert.deepEqual(q.opts, { count: "exact" }, "a GET count, never HEAD");
    assert.equal(q.limit, 0, "no rows are transferred");
  }
  assert.deepEqual(db.log.map((q) => JSON.stringify(q.filters)).sort(), ['[["role","admin"]]', '[["role","guest_teacher"]]', "[]"]);
});

test("stats: users with no role are reported as other, not dropped", async () => {
  const s = await getUserStats(fakeDb([...rows, { id: 99, role: null }, { id: 98, role: "" }]));
  assert.deepEqual(s, { total: 9, admins: 2, guestTeachers: 5, other: 2 });
});

test("route: admin gets counts; unauthorized callers get 401/403 and no query; errors are 500", async () => {
  globalThis.__t = { log: [], adminDenied: null, answer: (q) => {
    const role = q.steps.find((s) => s[0] === "eq")?.[2];
    return { count: role === "admin" ? 2 : role === "guest_teacher" ? 5 : 7, error: null };
  } };
  const ok = await GET();
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { success: true, stats: { total: 7, admins: 2, guestTeachers: 5, other: 0 } });

  for (const status of [401, 403]) {
    globalThis.__t = { log: [], adminDenied: Response.json({ success: false }, { status }), answer: () => ({ count: 1, error: null }) };
    assert.equal((await GET()).status, status);
    assert.equal(globalThis.__t.log.length, 0);
  }

  globalThis.__t = { log: [], adminDenied: null, answer: () => ({ count: null, error: { message: "secret" } }) };
  const bad = await GET();
  assert.equal(bad.status, 500);
  assert.doesNotMatch(JSON.stringify(await bad.json()), /secret/);
});

test("route checks admin first and the Users page shows the three figures", () => {
  const route = read("app/api/admin/users/stats/route.ts");
  assert.ok(route.indexOf("requireAdmin()") < route.indexOf("getUserStats("));
  assert.doesNotMatch(route, /searchParams|req\./);
  const page = read("app/(protected)/admin/(other pages)/users/page.tsx");
  assert.match(page, /fetch\("\/api\/admin\/users\/stats"/);
  for (const label of ["Total users", "Guest teachers", "Admins"]) assert.ok(page.includes(label), label);
});
