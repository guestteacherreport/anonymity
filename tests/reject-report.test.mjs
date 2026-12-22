// Run with: node --experimental-strip-types --test tests/reject-report.test.mjs
//
// Reject route: a published report can never be rejected. The real route runs
// against the recording FAKE Supabase client; a small in-memory evaluator
// applies each recorded query (update + eq + is + select) to a table of
// reports, so the conditional UPDATE is what is actually tested.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";

register("./helpers/alias-loader.mjs", import.meta.url);

const { POST } = await import("../app/api/reports/[id]/reject/route.ts");

let reports, teachers, schools, hook;
const fresh = () => {
  reports = [
    { id: 1, status: 1, published_at: null, rejection_date: null, rating_aggregated_at: null },
    { id: 2, status: 2, published_at: "2026-12-01T00:00:00Z", rejection_date: null, rating_aggregated_at: "2026-12-01T00:00:01Z" },
    { id: 3, status: 2, published_at: null, rejection_date: null, rating_aggregated_at: null }, // approved, delayed
  ];
  teachers = [{ id: 10, total_reports: 4, rating_sum: 15.2, rating_review_count: 4, risk: "Medium", high_risk_reports: 1 }];
  schools = [{ id: 20, total_reports: 5, rating_sum: 18, rating_review_count: 4, calculated_risk: "Low" }];
  hook = null;
};

const ok = (row, steps) =>
  steps.every(([n, c, v]) => (n === "eq" ? row[c] == v : n === "is" ? (v === null ? row[c] === null : true) : true));

function answer(q) {
  if (q.table !== "reports") return { data: null, error: null };
  const step = (n) => q.steps.find((s) => s[0] === n);
  const filters = q.steps.filter((s) => s[0] === "eq" || s[0] === "is");
  if (hook) { const h = hook; hook = null; h(); } // a competing request lands just before this query
  const rows = reports.filter((r) => ok(r, filters));
  const upd = step("update");
  if (upd) {
    rows.forEach((r) => Object.assign(r, upd[1]));
    return { data: step("select") ? rows.map((r) => ({ id: r.id })) : null, error: null };
  }
  return { data: rows[0] ?? null, error: null };
}

const reject = async (id) => {
  globalThis.__t = { log: [], answer };
  const res = await POST(new Request("http://x"), { params: Promise.resolve({ id: String(id) }) });
  return { res, body: await res.json() };
};
const snapshot = () => JSON.stringify({ reports, teachers, schools });

test("a pending unpublished report is rejected as before", async () => {
  fresh();
  const { res, body } = await reject(1);
  assert.equal(res.status, 200);
  assert.deepEqual(body, { success: true, message: "Report rejected" });
  assert.equal(reports[0].status, 3);
  assert.ok(reports[0].rejection_date);
});

test("an approved report that is not yet published (delayed) can still be rejected", async () => {
  fresh();
  assert.equal((await reject(3)).res.status, 200);
  assert.equal(reports[2].status, 3);
});

test("a published report is refused with 409 and nothing changes", async () => {
  fresh();
  const before = snapshot();
  const { res, body } = await reject(2);
  assert.equal(res.status, 409);
  assert.equal(body.error, "REPORT_ALREADY_PUBLISHED");
  assert.match(body.message, /already-published report cannot be rejected/i);
  assert.equal(snapshot(), before, "status, rejection_date, teacher and school counters/ratings/risk untouched");
});

test("the rejection is one conditional UPDATE on published_at IS NULL (no unconditional write)", async () => {
  fresh();
  await reject(1);
  const updates = globalThis.__t.log.filter((q) => q.steps.some((s) => s[0] === "update"));
  assert.equal(updates.length, 1);
  assert.ok(updates[0].steps.some((s) => s[0] === "is" && s[1] === "published_at" && s[2] === null));
});

test("race: the report is published just before the reject runs -> 409, still approved and published", async () => {
  fresh();
  hook = () => Object.assign(reports[0], { status: 2, published_at: "2026-12-22T00:00:00Z" });
  const { res } = await reject(1);
  assert.equal(res.status, 409);
  assert.equal(reports[0].status, 2);
  assert.equal(reports[0].rejection_date, null);
});

test("race: the reject lands first -> the approve / cron updates (status 1 / 2 required) can no longer match", async () => {
  fresh();
  assert.equal((await reject(1)).res.status, 200);
  // approve route's update: .eq("status", 1) ; cron claim: .eq("status", 2).is("published_at", null)
  const approveRows = reports.filter((r) => r.id === 1 && r.status === 1);
  const cronRows = reports.filter((r) => r.id === 1 && r.status === 2 && r.published_at === null);
  assert.equal(approveRows.length + cronRows.length, 0);
  assert.equal(reports[0].published_at, null);
});

test("an unknown id keeps the previous behaviour (success, nothing written)", async () => {
  fresh();
  const before = snapshot();
  const { res } = await reject(999);
  assert.equal(res.status, 200);
  assert.equal(snapshot(), before);
});

test("admin only, and the Reports page client shows the server's message", async () => {
  fresh();
  globalThis.__t = { log: [], answer, adminDenied: new Response("{}", { status: 401 }) };
  const res = await POST(new Request("http://x"), { params: Promise.resolve({ id: "1" }) });
  assert.equal(res.status, 401);
  assert.equal(reports[0].status, 1);
  const actions = readFileSync(new URL("../lib/reportActions.ts", import.meta.url), "utf8");
  assert.match(actions, /data\?\.message \|\| data\?\.error \|\| "Failed to reject report"/);
});

test("UI: Approve / Reject are shown only for pending (status 1) normal reports", () => {
  const page = readFileSync(new URL("../app/(protected)/admin/(other pages)/reports/page.tsx", import.meta.url), "utf8");
  assert.match(page, /report\.status === 1 && !report\.feedback_only/);
});
