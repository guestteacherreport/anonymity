// Run with: node --experimental-strip-types --test tests/report-visibility.test.mjs
//
// Which report versions each surface shows.
//   V2 only (rating_version = 2): dashboard statistics, public Teacher / School
//     report lists, admin School Reports tab, profile Total Reports counts.
//   V1 + V2 (no rating_version filter): the admin Reports page, My Reports, CSV
//     exports and the export history.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";

register("./helpers/alias-loader.mjs", import.meta.url);

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const req = (url) => Object.assign(new Request(url), { nextUrl: new URL(url) });
const ctx = (id) => ({ params: Promise.resolve({ id: String(id) }) });
const hasV2 = (q) => q.steps.some((s) => s[0] === "eq" && s[1] === "rating_version" && s[2] === 2);
const anyVersionFilter = (q) => q.steps.some((s) => /rating_version/.test(String(s[1])));

const V1 = { id: 1, rating_version: 1, user_id: "u1", created_at: "2026-01-01T00:00:00Z" };
const V2 = { id: 2, rating_version: 2, user_id: "u1", created_at: "2026-12-01T00:00:00Z" };

test("My Reports: returns the signed-in user's V1 and V2 reports, with no version filter", async () => {
  const { GET } = await import("../app/api/reports/search/route.ts");
  globalThis.__t = { log: [], session: { user: { id: "u1", role: "guest_teacher" } }, answer: () => ({ data: [V2, V1], count: 2, error: null }) };
  const res = await GET(req("http://x/api/reports/search?userid=someone-else&page=1&limit=10"));
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.deepEqual(body.data.map((r) => [r.id, r.rating_version]), [[2, 2], [1, 1]]);
  assert.equal(body.total, 2);
  const q = globalThis.__t.log.find((x) => x.table === "reports");
  assert.ok(!anyVersionFilter(q), "no rating_version filter on My Reports");
  // ownership: always the session user, never the query-string userid
  assert.ok(q.steps.some((s) => s[0] === "eq" && s[1] === "user_id" && s[2] === "u1"));
  assert.ok(!q.steps.some((s) => s[0] === "eq" && s[1] === "user_id" && s[2] === "someone-else"));
});

test("My Reports: still requires a signed-in user", async () => {
  const { GET } = await import("../app/api/reports/search/route.ts");
  globalThis.__t = { log: [], session: null, answer: () => ({ data: [V1], count: 1, error: null }) };
  const res = await GET(req("http://x/api/reports/search"));
  assert.equal(res.status, 401);
  assert.equal(globalThis.__t.log.length, 0);
});

test("Admin Reports page API: V1 and V2, no version filter, still admin only", async () => {
  const { GET } = await import("../app/api/reports/route.ts");
  globalThis.__t = { log: [], session: { user: { id: "1", role: "admin" } }, answer: () => ({ data: [V2, V1], count: 2, error: null }) };
  const body = await (await GET(new Request("http://x/api/reports"))).json();
  assert.equal(body.total, 2);
  assert.ok(!anyVersionFilter(globalThis.__t.log.find((x) => x.table === "reports")));
  globalThis.__t = { log: [], session: { user: { id: "2", role: "guest_teacher" } }, answer: () => ({ data: [], count: 0, error: null }) };
  assert.equal((await GET(new Request("http://x/api/reports"))).status, 401);
});

test("CSV exports and the export history carry no rating_version restriction", () => {
  for (const f of [
    "app/api/data-export/export/route.ts", "app/api/data-export/export-all/route.ts", "app/api/data-export/export-record/route.ts",
    "app/api/data-export/reports-history/route.ts",
  ]) {
    assert.ok(!/rating_version/.test(strip(read(f))), `${f} must not filter by rating_version`);
  }
  // The CSV keeps exporting the version column itself, so V1 and V2 rows stay distinguishable.
  assert.ok(read("lib/reportsCsv.ts").includes('"rating_version"'));
});

test("export history lists every export, V1 and V2 alike (no filter beyond the optional city)", async () => {
  const { GET } = await import("../app/api/data-export/reports-history/route.ts");
  globalThis.__t = { log: [], session: { user: { id: "1", role: "admin" } }, answer: () => ({ data: [{ id: 1 }, { id: 2 }], count: 2, error: null }) };
  const res = await GET(req("http://x/api/data-export/reports-history?page=1&limit=10"));
  assert.equal((await res.json()).pagination.total, 2);
  const q = globalThis.__t.log.find((x) => x.table === "exported_reports");
  assert.ok(!q.steps.some((s) => ["eq", "gte", "not"].includes(s[0])), "unfiltered history has no conditions");
});

test("V2-only surfaces: dashboard, public lists, admin School Reports tab and profile counts all filter rating_version = 2", async () => {
  const dash = strip(read("app/api/admin/dashboard-stats/route.ts"));
  assert.equal((dash.match(/\.eq\("rating_version", 2\)/g) || []).length, (dash.match(/\.from\("reports"\)/g) || []).length);
  for (const [file, url, args] of [
    ["app/api/view-teacher/[id]/reports/route.ts", "http://x/api/view-teacher/5/reports", [ctx(5)]],
    ["app/api/view-school/[id]/reports/route.ts", "http://x/api/view-school/5/reports", [ctx(5)]],
    ["app/api/schools/[id]/route.ts", "http://x/api/schools/5", [ctx(5)]],
    ["app/api/view-teacher/[id]/route.ts", "http://x/api/view-teacher/5", [ctx(5)]],
    ["app/api/view-school/[id]/route.ts", "http://x/api/view-school/5", [ctx(5)]],
  ]) {
    const { GET } = await import(`../${file}`);
    globalThis.__t = { log: [], session: { user: { id: "1", role: "admin" } }, answer: (q) => (q.table === "reports" ? { data: [], count: 0, error: null } : { data: { id: 5, school_name: "S", name: "T", teacher_yes: 0, teacher_no: 0, teacher_maybe: 0, school_yes: 0, school_no: 0, school_maybe: 0 }, count: 0, error: null }) };
    await GET(req(url), ...args);
    const rq = globalThis.__t.log.filter((q) => q.table === "reports");
    assert.ok(rq.length >= 1, file);
    for (const q of rq) assert.ok(hasV2(q), `${file} must filter rating_version = 2`);
  }
});

test("Would Return percentages still come from the existing stored counters (unchanged)", () => {
  const t = strip(read("app/api/view-teacher/[id]/route.ts"));
  const s = strip(read("app/api/view-school/[id]/route.ts"));
  assert.ok(t.includes("teacher_yes") && t.includes("teacher_maybe"));
  assert.ok(s.includes("school_yes") && s.includes("school_maybe") && s.includes("teacher_yes"));
});
