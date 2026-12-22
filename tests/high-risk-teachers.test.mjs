// Run with: node --experimental-strip-types --test tests/high-risk-teachers.test.mjs
//
// High-Risk Alerts API: eligibility = stored Teacher Aggregate Risk "High"
// (teachers.risk) with counted new-format ratings; the old high_risk_reports
// counter plays no part. The real route runs against the recording FAKE
// Supabase client; an evaluator applies eq / gt / ilike / order / range to an
// in-memory teachers table.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";

register("./helpers/alias-loader.mjs", import.meta.url);

const { GET } = await import("../app/api/admin/high-risk-teachers/route.ts");

const mk = (id, o) => ({
  id, name: `Teacher ${id}`, school_id: 100 + id, total_reports: 10, high_risk_reports: 0, high_risk_percentage: 0,
  risk: "High", rating_avg: 2.5, rating_review_count: 3, schools: { school_name: `School ${id}` }, ai_summary: `s${id}`, ...o,
});
// 25 eligible High teachers: ratings with ties, and old counters that are 0 for most of them.
const HIGH = Array.from({ length: 25 }, (_, i) => mk(i + 1, { rating_avg: 1 + (i % 5) * 0.4, high_risk_reports: i % 3 === 0 ? 0 : 2, high_risk_percentage: i % 3 === 0 ? 0 : 20 }));
const OTHERS = [
  mk(101, { risk: "Medium", rating_avg: 3.2, high_risk_reports: 5, high_risk_percentage: 50 }), // old counter positive, aggregate Medium
  mk(102, { risk: "Low", rating_avg: 4.6, high_risk_reports: 3, high_risk_percentage: 30 }),
  mk(103, { risk: null, rating_avg: null, rating_review_count: 0, high_risk_reports: 4, high_risk_percentage: 40 }), // no risk
  mk(104, { risk: "N/A", rating_avg: null, rating_review_count: 0, high_risk_reports: 1, high_risk_percentage: 10 }),
  mk(105, { risk: "High", rating_avg: null, rating_review_count: 0, high_risk_reports: 2, high_risk_percentage: 20 }), // legacy-only "High" (return-question formula), no aggregate rating
];
const TEACHERS = [...OTHERS, ...HIGH];

function answer(q) {
  let rows = [...TEACHERS];
  const orders = [];
  let range = null, head = false;
  for (const [n, a, b] of q.steps) {
    if (n === "eq") rows = rows.filter((r) => r[a] === b);
    if (n === "gt") rows = rows.filter((r) => r[a] !== null && r[a] > b);
    if (n === "ilike") rows = rows.filter((r) => r[a].toLowerCase().includes(String(b).replace(/%/g, "").toLowerCase()));
    if (n === "order") orders.push([a, b?.ascending !== false]);
    if (n === "range") range = [a, b];
    if (n === "limit" && a === 0) head = true;
  }
  rows.sort((x, y) => {
    for (const [c, asc] of orders) if (x[c] !== y[c]) return (x[c] < y[c] ? -1 : 1) * (asc ? 1 : -1);
    return 0;
  });
  const count = rows.length;
  if (head) return { data: null, count, error: null };
  if (range && range[0] >= count && count > 0) return { data: null, count: null, error: { code: "PGRST103", message: "range" } };
  if (range) rows = rows.slice(range[0], range[1] + 1);
  return { data: rows, count, error: null };
}

const call = async (qs) => {
  globalThis.__t = { log: [], answer };
  const res = await GET(new Request(`http://x/api/admin/high-risk-teachers${qs}`));
  return { res, body: await res.json() };
};
const allIds = async (limit = 10) => {
  const first = await call(`?page=1&limit=${limit}`);
  const ids = first.body.data.map((t) => t.id);
  for (let p = 2; p <= first.body.totalPages; p++) ids.push(...(await call(`?page=${p}&limit=${limit}`)).body.data.map((t) => t.id));
  return ids;
};

test("only teachers whose aggregate risk is High appear (Medium, Low, null and N/A do not)", async () => {
  const ids = await allIds(100);
  assert.equal(ids.length, 25);
  for (const id of [101, 102, 103, 104]) assert.ok(!ids.includes(id), `teacher ${id}`);
});

test("a Medium teacher with high_risk_reports > 0 does not appear", async () => {
  assert.ok(!(await allIds(100)).includes(101));
});

test("a High teacher with high_risk_reports = 0 does appear", async () => {
  const { body } = await call("?page=1&limit=100");
  const t = body.data.find((x) => x.id === 1);
  assert.ok(t);
  assert.equal(t.high_risk_reports, 0);
  assert.equal(t.risk, "High");
});

test("a 'High' risk with no counted new-format rating (old return-question formula only) does not appear", async () => {
  assert.ok(!(await allIds(100)).includes(105));
});

test("sorted by lowest Teacher Rating first, then id; deterministic", async () => {
  const { body } = await call("?page=1&limit=100");
  const keys = body.data.map((t) => [t.rating_avg, t.id]);
  assert.deepEqual(keys, [...keys].sort((a, b) => a[0] - b[0] || a[1] - b[1]));
  assert.deepEqual((await call("?page=1&limit=100")).body.data.map((t) => t.id), body.data.map((t) => t.id));
});

test("pages return the requested size, never more, with no duplicates or omissions", async () => {
  for (const [qs, n] of [["?page=1&limit=10", 10], ["?page=1&limit=2", 2], ["?page=1&limit=100", 25]]) {
    assert.equal((await call(qs)).body.data.length, n, qs);
  }
  const ids = await allIds(10);
  assert.equal(ids.length, 25);
  assert.equal(new Set(ids).size, 25);
  assert.deepEqual([...ids].sort((a, b) => a - b), HIGH.map((t) => t.id));
  assert.deepEqual(ids, (await call("?page=1&limit=100")).body.data.map((t) => t.id), "paged order equals the single-page order");
});

test("total, page and totalPages are accurate", async () => {
  const { body } = await call("?page=3&limit=10");
  assert.deepEqual([body.total, body.page, body.totalPages, body.data.length], [25, 3, 3, 5]);
});

test("dashboard preview: limit=2 shows only the two lowest-rated High teachers", async () => {
  const { body } = await call("?page=1&limit=2");
  assert.equal(body.data.length, 2);
  assert.equal(body.total, 25);
  assert.ok(body.data.every((t) => t.risk === "High"));
  const full = (await call("?page=1&limit=100")).body.data.map((t) => t.id);
  assert.deepEqual(body.data.map((t) => t.id), full.slice(0, 2));
  const page = readFileSync(new URL("../app/(protected)/admin/(other pages)/dashboard/page.tsx", import.meta.url), "utf8");
  assert.match(page, /limit: "2"/);
});

test("existing fields kept, rating fields added; a null old percentage cannot break the card", async () => {
  const { body } = await call("?page=1&limit=1");
  assert.deepEqual(Object.keys(body.data[0]).sort(), ["ai_summary", "highRiskPercentage", "high_risk_reports", "id", "name", "rating_avg", "rating_review_count", "risk", "school_id", "school_name", "total_reports"]);
  const saved = HIGH[0].high_risk_percentage;
  HIGH[0].high_risk_percentage = null;
  try {
    assert.equal((await call("?page=1&limit=100")).body.data.find((t) => t.id === 1).highRiskPercentage, 0);
  } finally { HIGH[0].high_risk_percentage = saved; }
});

test("search narrows rows and total, still High only", async () => {
  const { body } = await call("?page=1&limit=10&search=Teacher 2");
  assert.deepEqual(body.data.map((t) => t.name).sort(), ["Teacher 2", "Teacher 20", "Teacher 21", "Teacher 22", "Teacher 23", "Teacher 24", "Teacher 25"].sort());
  assert.equal(body.total, 7);
});

test("invalid page / limit fall back safely, size capped, page past the end is empty with the real total", async () => {
  for (const qs of ["?page=abc&limit=xyz", "?page=0&limit=0", "?page=-3&limit=-1", ""]) {
    const { res, body } = await call(qs);
    assert.deepEqual([res.status, body.page, body.limit, body.data.length], [200, 1, 10, 10], qs);
  }
  assert.equal((await call("?limit=100000")).body.limit, 100);
  const past = (await call("?page=99&limit=10")).body;
  assert.deepEqual([past.data.length, past.total, past.totalPages], [0, 25, 3]);
});

test("the Alerts API no longer uses the old counter for eligibility and has no risk formula of its own", () => {
  const src = readFileSync(new URL("../app/api/admin/high-risk-teachers/route.ts", import.meta.url), "utf8");
  assert.ok(!/\.gt\("high_risk_reports"/.test(src));
  assert.ok(!/slice\(0,\s*2\)/.test(src));
  assert.match(src, /\.eq\("risk", HIGH_RISK\)/);
  assert.ok(!/classifyRisk|>= ?[34]\b/.test(src.replace(/\/\/.*$/gm, "")));
});

test("old counters are never written by this route", () => {
  const src = readFileSync(new URL("../app/api/admin/high-risk-teachers/route.ts", import.meta.url), "utf8");
  assert.ok(!/\.(update|insert|upsert|delete|rpc)\(/.test(src));
});
