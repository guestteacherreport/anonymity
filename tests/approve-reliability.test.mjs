// Run with: node --experimental-strip-types --test tests/approve-reliability.test.mjs
//
// Admin approve / reject reliability: aggregation vs background summaries,
// concurrent approvals, duplicate requests, retry/recovery, rejection messages
// and independent loading state. Everything runs against fakes (tests/helpers):
// no database, OpenAI, network, session or Production data is touched.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";

register("./helpers/alias-loader.mjs", import.meta.url);

// The route sees the FAKE aggregation (alias); the real module is imported by
// relative path and talks to the fake supabase / background / summaries.
const { POST } = await import("../app/api/reports/[id]/approve/route.ts");
const real = await import("../lib/ratedReportAggregation.ts");
const actions = await import("../lib/reportActions.ts");

const fresh = (extra = {}) => {
  globalThis.__t = {
    log: [], openaiCalls: [], publishCalls: [], aggregateCalls: [],
    bgTasks: [], summaryCalls: [], rpcLog: [], answer: () => ({ data: null, error: null }),
    ...extra,
  };
  return globalThis.__t;
};
const T = () => globalThis.__t;
const has = (q, n) => q.steps.some((s) => s[0] === n);
const eqArg = (q, col) => q.steps.find((s) => s[0] === "eq" && s[1] === col)?.[2];
const ok = (data) => ({ data, error: null });
const silence = () => { const o = console.error; const i = console.info; console.error = () => {}; console.info = () => {}; return () => { console.error = o; console.info = i; }; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── in-memory reports table for the route ───────────────────────────────────
function tableDb(rows) {
  return (q) => {
    const id = Number(eqArg(q, "id"));
    const row = rows.find((r) => r.id === id);
    if (has(q, "update")) {
      if (!row || row.status !== Number(eqArg(q, "status"))) return ok([]); // conditional update, atomic in JS
      Object.assign(row, q.steps.find((s) => s[0] === "update")[1]);
      return ok([{ id }]);
    }
    if (has(q, "single")) return row ? ok({ ...row }) : { data: null, error: { message: "none" } };
    if (has(q, "maybeSingle")) return ok(row ? { status: row.status } : null);
    throw new Error("unexpected query");
  };
}
const mk = (id, over = {}) => ({
  id, status: 1, feedback_only: false, rating_version: 2, school_id: 1, teacher_id: 1,
  created_at: "2020-01-01T00:00:00Z", publish_delay_days: 0, ...over,
});
const approve = (id) => POST(new Request(`http://t/api/reports/${id}/approve`, { method: "POST" }), { params: Promise.resolve({ id: String(id) }) });

// ── 1. single approval ──────────────────────────────────────────────────────
test("approve: success is reported only after the status is saved and aggregation succeeded; summaries never block", async () => {
  const rows = [mk(5)];
  fresh({ answer: tableDb(rows) });
  const order = [];
  T().aggregateImpl = async () => { order.push("aggregate"); assert.equal(rows[0].status, 2, "saved before aggregation"); return { ok: true }; };
  const res = await approve(5);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).message, "Report approved");
  assert.deepEqual(T().aggregateCalls[0].opts, { deferSummaries: true });
  assert.deepEqual(order, ["aggregate"]);
});

test("approve: aggregation failing twice -> AGGREGATION_PENDING 500 (report stays approved, repair picks it up)", async () => {
  const rows = [mk(5)];
  fresh({ answer: tableDb(rows) });
  T().aggregateImpl = async () => ({ ok: false, error: new Error("db") });
  const restore = silence();
  const res = await approve(5);
  restore();
  assert.equal(res.status, 500);
  assert.equal((await res.json()).error, "AGGREGATION_PENDING");
  assert.equal(rows[0].status, 2);
});

// ── 2. real aggregation module: retry, recovery, scheduling ─────────────────
const rpcOk = (over = {}) => ({ data: { applied: true, school_total_reports: 2, teacher_total_reports: 2, ...over }, error: null });
const REPORT = { id: 9, school_id: 1, teacher_id: 2 };

test("aggregation: summaries are scheduled (not awaited) and run later in the background", async () => {
  fresh({ rpc: () => rpcOk() });
  const r = await real.aggregateWithOneRetry(REPORT, "2026-12-01", { deferSummaries: true });
  assert.equal(r.ok, true);
  assert.equal(T().rpcLog.length, 1);
  assert.equal(T().summaryCalls.length, 0, "no summary work during the request");
  assert.equal(T().bgTasks.length, 1);
  await T().bgTasks[0].run();
  assert.equal(T().summaryCalls.length, 1);
});

test("aggregation: slow summaries (5s) do not delay aggregateWithOneRetry", async () => {
  fresh({ rpc: () => rpcOk(), summariesImpl: () => sleep(5000) });
  const t = Date.now();
  await real.aggregateWithOneRetry(REPORT, "2026-12-01", { deferSummaries: true });
  assert.ok(Date.now() - t < 500);
});

test("aggregation: background scheduling failure does NOT trigger a second aggregation or a failure record", async () => {
  fresh({ rpc: () => rpcOk(), bgScheduleFails: true });
  const restore = silence();
  const r = await real.aggregateWithOneRetry(REPORT, "2026-12-01", { deferSummaries: true });
  restore();
  assert.equal(r.ok, true);
  assert.equal(T().rpcLog.filter((c) => c.name === "apply_report_aggregates").length, 1, "aggregated exactly once");
  assert.equal(T().rpcLog.filter((c) => c.name === "record_rating_aggregation_failure").length, 0);
});

test("aggregation: scheduling failure is logged with report/school/teacher so it can be recovered", async () => {
  fresh({ rpc: () => rpcOk(), bgScheduleFails: true });
  const lines = []; const o = console.error; console.error = (...a) => lines.push(a.join(" "));
  await real.aggregateWithOneRetry(REPORT, "2026-12-01", { deferSummaries: true });
  console.error = o;
  assert.ok(lines.some((l) => /\[AI_SUMMARY_FAILED\] report=9 school=1 teacher=2/.test(l)), lines.join("\n"));
});

test("aggregation: background summary failure (reported or thrown) is logged with ids and never throws", async () => {
  for (const [impl, re] of [
    [() => ({ school: { status: "failed", reason: "x" }, teacher: { status: "written" } }), /\[AI_SUMMARY_DONE\] report=9 school=1 teacher=2 durationMs=\d+ school=failed teacher=written/],
    [() => { throw new Error("openai down"); }, /\[AI_SUMMARY_FAILED\] report=9 school=1 teacher=2 durationMs=\d+ reason=openai down/],
  ]) {
    fresh({ rpc: () => rpcOk(), summariesImpl: impl });
    await real.aggregateWithOneRetry(REPORT, "2026-12-01", { deferSummaries: true });
    const lines = []; const o = console.error; console.error = (...a) => lines.push(a.join(" "));
    await T().bgTasks[0].run();
    console.error = o;
    assert.ok(lines.some((l) => re.test(l)), lines.join("\n"));
  }
});

test("aggregation: first attempt fails, second succeeds -> ok, no failure recorded, summaries scheduled once", async () => {
  let n = 0;
  fresh({ rpc: (name) => (name === "apply_report_aggregates" && ++n === 1 ? { data: null, error: new Error("blip") } : rpcOk()) });
  const restore = silence();
  const r = await real.aggregateWithOneRetry(REPORT, "2026-12-01", { deferSummaries: true });
  restore();
  assert.equal(r.ok, true);
  assert.equal(T().rpcLog.filter((c) => c.name === "record_rating_aggregation_failure").length, 0);
  assert.equal(T().bgTasks.length, 1);
});

test("aggregation: both attempts fail -> exactly ONE failure event recorded, nothing scheduled", async () => {
  fresh({ rpc: (name) => (name === "apply_report_aggregates" ? { data: null, error: new Error("down") } : ok(1)) });
  const restore = silence();
  const r = await real.aggregateWithOneRetry(REPORT, "2026-12-01", { deferSummaries: true });
  restore();
  assert.equal(r.ok, false);
  assert.equal(T().rpcLog.filter((c) => c.name === "apply_report_aggregates").length, 2);
  assert.equal(T().rpcLog.filter((c) => c.name === "record_rating_aggregation_failure").length, 1);
  assert.equal(T().bgTasks.length, 0);
});

test("aggregation: applied:false (already counted) is success, schedules no summaries, records nothing", async () => {
  fresh({ rpc: () => ok({ applied: false }) });
  const r = await real.aggregateWithOneRetry(REPORT, "2026-12-01", { deferSummaries: true });
  assert.equal(r.ok, true);
  assert.equal(T().bgTasks.length, 0);
  assert.equal(T().rpcLog.length, 1);
});

test("aggregation: cron/publish path (no deferSummaries) still awaits summaries and does not schedule", async () => {
  fresh({ rpc: () => rpcOk() });
  await real.runAggregation(REPORT, "2026-12-01");
  assert.equal(T().summaryCalls.length, 1);
  assert.equal(T().bgTasks.length, 0);
});

test("aggregation: recovery - after both attempts fail, a later run (cron repair / manual retry) counts it once", async () => {
  let fail = true;
  fresh({ rpc: (name) => (name === "apply_report_aggregates" ? (fail ? { data: null, error: new Error("down") } : rpcOk()) : ok(1)) });
  const restore = silence();
  assert.equal((await real.aggregateWithOneRetry(REPORT, "2026-12-01", { deferSummaries: true })).ok, false);
  fail = false;
  const result = await real.runAggregation(REPORT, "2026-12-01");
  restore();
  assert.equal(result.applied, true);
});

// ── 3. concurrency and duplicates (route) ───────────────────────────────────
test("approve: two different reports approved at once both succeed independently", async () => {
  const rows = [mk(1, { teacher_id: 10, school_id: 20 }), mk(2, { teacher_id: 11, school_id: 21 })];
  fresh({ answer: tableDb(rows) });
  T().aggregateImpl = async () => { await sleep(20); return { ok: true }; };
  const [a, b] = await Promise.all([approve(1), approve(2)]);
  assert.equal(a.status, 200); assert.equal(b.status, 200);
  assert.deepEqual(rows.map((r) => r.status), [2, 2]);
  assert.equal(T().aggregateCalls.length, 2);
});

test("approve: two reports of the SAME teacher and school queue on the lock; both complete and both are counted", async () => {
  const rows = [mk(1), mk(2)];
  fresh({ answer: tableDb(rows) });
  // Simulates the row lock taken by apply_report_aggregates: one at a time.
  let tail = Promise.resolve(); const counted = []; let running = 0, maxRunning = 0;
  T().aggregateImpl = (report) => {
    const run = tail.then(async () => { running++; maxRunning = Math.max(maxRunning, running); await sleep(30); counted.push(report.id); running--; return { ok: true }; });
    tail = run.catch(() => {});
    return run;
  };
  const [a, b] = await Promise.all([approve(1), approve(2)]);
  assert.equal(a.status, 200); assert.equal(b.status, 200);
  assert.deepEqual(counted.sort(), [1, 2], "neither update lost");
  assert.equal(maxRunning, 1, "serialised by the lock");
});

test("approve: one report failing does not affect another approved at the same time", async () => {
  const rows = [mk(1), mk(2)];
  fresh({ answer: tableDb(rows) });
  T().aggregateImpl = async (r) => (r.id === 1 ? { ok: false, error: new Error("x") } : { ok: true });
  const restore = silence();
  const [a, b] = await Promise.all([approve(1), approve(2)]);
  restore();
  assert.equal(a.status, 500); assert.equal(b.status, 200);
});

test("approve: simultaneous duplicate requests for one report aggregate exactly once", async () => {
  const rows = [mk(5)];
  fresh({ answer: tableDb(rows) });
  const results = await Promise.all([approve(5), approve(5), approve(5)]);
  const bodies = await Promise.all(results.map((r) => r.json()));
  assert.ok(results.every((r) => r.status === 200));
  assert.equal(bodies.filter((b) => b.message === "Report approved").length, 1);
  assert.equal(bodies.filter((b) => b.message === "Report already approved").length, 2);
  assert.equal(T().aggregateCalls.length, 1);
});

test("approve: route declares maxDuration 300 (matches the project's other long routes)", () => {
  const src = readFileSync(new URL("../app/api/reports/[id]/approve/route.ts", import.meta.url), "utf8");
  assert.match(src, /export const maxDuration = 300;/);
});

test("approve: logs per-step timings", async () => {
  fresh({ answer: tableDb([mk(5)]) });
  const lines = []; const o = console.info; console.info = (...a) => lines.push(a.join(" "));
  await approve(5);
  console.info = o;
  const line = lines.find((l) => l.includes("[APPROVE_TIMING]"));
  assert.ok(line);
  for (const k of ["auth", "fetchReport", "statusUpdate", "aggregationAndScheduling"]) assert.match(line, new RegExp(k));
});

// ── 4. client actions: reject messages and independent loading ──────────────
function harness(fetchFn) {
  const events = []; const busyHistory = []; const statuses = {};
  let busy = new Set();
  const tracker = actions.createBusyTracker((k) => { busy = k; busyHistory.push([...k].sort().join(",")); });
  const deps = {
    fetchFn, tracker,
    notify: { success: (m) => events.push(["success", m]), error: (m) => events.push(["error", m]), info: (m) => events.push(["info", m]) },
    onStatus: (id, s) => { statuses[id] = s; },
    onSettled: () => {},
  };
  return { deps, events, statuses, busy: () => busy, busyHistory };
}
const res = (status, body) => new Response(JSON.stringify(body), { status });
const deferred = () => { let resolve, reject; const p = new Promise((a, b) => { resolve = a; reject = b; }); return { p, resolve, reject }; };

test("reject: success shows ONE success message and updates the status", async () => {
  const h = harness(async () => res(200, { success: true }));
  await actions.rejectReport(7, h.deps);
  assert.deepEqual(h.events, [["success", "Report request Rejected!"]]);
  assert.equal(h.statuses[7], 3);
  assert.equal(h.busy().size, 0);
});

test("reject: failure shows the server's error, never a success/'Rejected' message, and leaves status alone", async () => {
  const restore = silence();
  const h = harness(async () => res(500, { error: "db down" }));
  await actions.rejectReport(7, h.deps);
  restore();
  assert.deepEqual(h.events, [["error", "db down"]]);
  assert.equal(h.statuses[7], undefined);
  assert.equal(h.busy().size, 0);
});

test("reject: network failure shows an error and clears the spinner", async () => {
  const restore = silence();
  const h = harness(async () => { throw new Error("Failed to fetch"); });
  await actions.rejectReport(7, h.deps);
  restore();
  assert.deepEqual(h.events, [["error", "Failed to fetch"]]);
  assert.equal(h.busy().size, 0);
});

test("approve (client): success, refusal message, and AGGREGATION_PENDING are each shown against the right outcome", async () => {
  const restore = silence();
  let h = harness(async () => res(200, { success: true }));
  await actions.approveReport(1, h.deps);
  assert.deepEqual(h.events, [["success", "Report request Approved!"]]); assert.equal(h.statuses[1], 2);

  h = harness(async () => res(409, { error: "LEGACY_APPROVAL_PAUSED", message: "paused" }));
  await actions.approveReport(1, h.deps);
  assert.deepEqual(h.events, [["error", "paused"]]); assert.equal(h.statuses[1], undefined);

  h = harness(async () => res(500, { error: "AGGREGATION_PENDING", message: "will retry" }));
  await actions.approveReport(1, h.deps);
  assert.deepEqual(h.events, [["info", "will retry"]]); assert.equal(h.statuses[1], 2);
  restore();
});

test("loading: each report keeps its own indicator; finishing one never clears another", async () => {
  const d1 = deferred(), d2 = deferred(), d3 = deferred();
  const gates = { 1: d1, 2: d2, 3: d3 };
  const h = harness((url) => gates[url.match(/reports\/(\d+)/)[1]].p);
  const p1 = actions.approveReport(1, h.deps);
  const p2 = actions.approveReport(2, h.deps);
  const p3 = actions.rejectReport(3, h.deps);
  assert.deepEqual([...h.busy()].sort(), ["approve-1", "approve-2", "reject-3"]);

  d2.resolve(res(200, {})); await p2;
  assert.deepEqual([...h.busy()].sort(), ["approve-1", "reject-3"], "report 1 still loading after 2 finished");

  d1.reject(new Error("boom")); const restore = silence(); await p1; restore();
  assert.deepEqual([...h.busy()], ["reject-3"], "failure of 1 does not clear 3");

  d3.resolve(res(200, {})); await p3;
  assert.equal(h.busy().size, 0);
});

test("loading: double click on the same report sends ONE request; results are attributed to the right report", async () => {
  let calls = 0; const d = deferred();
  const h = harness(() => { calls++; return d.p; });
  const a = actions.approveReport(4, h.deps);
  const b = actions.approveReport(4, h.deps);
  d.resolve(res(200, {})); await Promise.all([a, b]);
  assert.equal(calls, 1);
  assert.deepEqual(h.statuses, { 4: 2 });
  assert.equal(h.events.length, 1);
});

test("loading: a slow approval is still shown loading while a later approval for another report completes with its own message", async () => {
  const slow = deferred(); const h = harness((url) => (url.includes("/1/") ? slow.p : Promise.resolve(res(200, {}))));
  const p1 = actions.approveReport(1, h.deps);
  await actions.approveReport(2, h.deps);
  assert.equal(h.busy().has("approve-1"), true);
  assert.equal(h.statuses[2], 2); assert.equal(h.statuses[1], undefined);
  slow.resolve(res(200, {})); await p1;
  assert.equal(h.statuses[1], 2);
});

test("reject route server rules unchanged", () => {
  const src = readFileSync(new URL("../app/api/reports/[id]/reject/route.ts", import.meta.url), "utf8");
  assert.match(src, /status: 3/);
  assert.doesNotMatch(src, /eq\("status"/);
});
