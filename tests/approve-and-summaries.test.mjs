// Run with: node --experimental-strip-types --test tests/approve-and-summaries.test.mjs
//
// Feature 2.3 fixes: (1) AI summaries only use published, non-feedback-only
// reports; (2) the approve route only approves a still-pending report and
// notices a lost race. The real route and summary code run against a recording
// FAKE Supabase client and fake OpenAI (tests/helpers/). No database, network
// or credential is touched.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";

register("./helpers/alias-loader.mjs", import.meta.url);

const { generateRatingSummaries } = await import("../lib/ratingSummaries.ts");
const { POST } = await import("../app/api/reports/[id]/approve/route.ts");

const setup = (answer) => {
  globalThis.__t = { log: [], answer, openaiCalls: [], publishCalls: [], aggregateCalls: [] };
};
const T = () => globalThis.__t;
const has = (q, name) => q.steps.some((s) => s[0] === name);
const stepArgs = (q, name) => q.steps.filter((s) => s[0] === name).map((s) => s.slice(1));
const ok = (data) => ({ data, error: null });

// ── Fix 1: summaries ────────────────────────────────────────────────────────

// Applies the eq / not(..., "is", null) / order / limit steps of a reports
// query to an in-memory table, so the test proves what the query would return.
function runReportsQuery(rows, q) {
  let out = rows;
  for (const [name, ...a] of q.steps) {
    if (name === "eq") out = out.filter((r) => r[a[0]] === a[1]);
    if (name === "not" && a[1] === "is" && a[2] === null) out = out.filter((r) => r[a[0]] !== null);
  }
  const lim = stepArgs(q, "limit")[0]?.[0];
  return lim ? out.slice(0, lim) : out;
}

const base = { school_id: 1, teacher_id: 1, status: 2, feedback_only: false, school_comment: null, teacher_comment: null };
const REPORTS = [
  { ...base, feedback: "PUBLISHED_TEXT", published_at: "2026-12-01T00:00:00Z" },
  { ...base, feedback: "UNPUBLISHED_TEXT", published_at: null },
  { ...base, feedback: "FEEDBACK_ONLY_TEXT", feedback_only: true, published_at: "2026-12-01T00:00:00Z" },
  { ...base, feedback: "PENDING_TEXT", status: 1, published_at: null },
];

function summaryDb(rows) {
  return (q) => {
    if (q.table === "reports") return ok(runReportsQuery(rows, q));
    if (q.table === "schools" && has(q, "update")) return ok(null);
    if (q.table === "teachers" && has(q, "update")) return ok(null);
    if (q.table === "schools") return ok({ ai_summary: null });
    if (q.table === "teachers") return ok({ ai_summary: null, high_risk_reports: 0 });
    throw new Error("unexpected table " + q.table);
  };
}
// total 2 = the first summary is due (schedule: 2, 5, 8, ...)
const SUMMARY_INPUT = { schoolId: 1, teacherId: 1, schoolTotalReports: 2, teacherTotalReports: 2 };

test("summaries: only published, non-feedback-only reports reach the prompts (school and teacher)", async () => {
  setup(summaryDb(REPORTS));
  await generateRatingSummaries(SUMMARY_INPUT);
  assert.equal(T().openaiCalls.length, 2);
  assert.ok(T().openaiCalls.every((c) => c.model === "gpt-6.1-terra"));
  for (const call of T().openaiCalls) {
    assert.match(call.input, /PUBLISHED_TEXT/);
    assert.doesNotMatch(call.input, /UNPUBLISHED_TEXT/);
    assert.doesNotMatch(call.input, /FEEDBACK_ONLY_TEXT/);
    assert.doesNotMatch(call.input, /PENDING_TEXT/);
  }
});

test("summaries: both queries filter published_at IS NOT NULL, status 2 and feedback_only false", async () => {
  setup(summaryDb(REPORTS));
  await generateRatingSummaries(SUMMARY_INPUT);
  const queries = T().log.filter((q) => q.table === "reports");
  assert.equal(queries.length, 2);
  for (const q of queries) {
    assert.deepEqual(stepArgs(q, "not"), [["published_at", "is", null]]);
    assert.ok(stepArgs(q, "eq").some((a) => a[0] === "status" && a[1] === 2));
    assert.ok(stepArgs(q, "eq").some((a) => a[0] === "feedback_only" && a[1] === false));
  }
});

test("summaries: no published reports -> no OpenAI call and no summary written", async () => {
  setup(summaryDb(REPORTS.filter((r) => r.published_at === null || r.feedback_only)));
  await generateRatingSummaries(SUMMARY_INPUT);
  assert.equal(T().openaiCalls.length, 0);
  assert.equal(T().log.filter((q) => has(q, "update")).length, 0);
});

test("summaries: not due (not the 2nd report and not every 3rd after it) -> nothing is queried", async () => {
  setup(summaryDb(REPORTS));
  await generateRatingSummaries({ ...SUMMARY_INPUT, schoolTotalReports: 3, teacherTotalReports: 7 });
  assert.equal(T().log.length, 0);
  assert.equal(T().openaiCalls.length, 0);
});

// ── Feature 2.3: latest 10 reports per summary ──────────────────────────────

const { SUMMARY_REPORT_LIMIT } = await import("../lib/ratingSummaries.ts");

// Like runReportsQuery but also honours order(created_at) and the limit.
function runOrdered(rows, q) {
  let out = runReportsQuery(rows, { ...q, steps: q.steps.filter((s) => s[0] !== "limit") });
  const ord = stepArgs(q, "order")[0];
  if (ord) {
    const dir = ord[1]?.ascending === false ? -1 : 1;
    out = [...out].sort((a, b) => (a[ord[0]] < b[ord[0]] ? -dir : a[ord[0]] > b[ord[0]] ? dir : 0));
  }
  const lim = stepArgs(q, "limit")[0]?.[0];
  return lim ? out.slice(0, lim) : out;
}
function orderedDb(rows) {
  const inner = summaryDb(rows);
  return (q) => (q.table === "reports" ? ok(runOrdered(rows, q)) : inner(q));
}
const ratings = { rating_version: 2, rating_staff_friendliness: 5, rating_school_cleanliness: 4, rating_support_level: 3,
  rating_school_leadership: 4, rating_welcoming_school_environment: 5, rating_classroom_behavior: 2,
  rating_lesson_preparedness: 3, rating_classroom_management: 4, rating_classroom_tidiness: 5, rating_student_engagement: 1 };
// 14 eligible reports, R01 oldest ... R14 newest, stored in scrambled order.
const eligible = Array.from({ length: 14 }, (_, i) => ({
  ...base, ...ratings, feedback: `R${String(i + 1).padStart(2, "0")}_TEXT`,
  created_at: `2026-11-${String(i + 1).padStart(2, "0")}T00:00:00Z`, published_at: "2026-12-01T00:00:00Z",
})).sort((a, b) => ((a.feedback.charCodeAt(2) * 7 + a.feedback.charCodeAt(1)) % 5) - ((b.feedback.charCodeAt(2) * 7 + b.feedback.charCodeAt(1)) % 5));
const excluded = [
  { ...base, feedback: "UNPUBLISHED_TEXT", published_at: null, created_at: "2026-12-10T00:00:00Z" },
  { ...base, feedback: "FEEDBACK_ONLY_TEXT", feedback_only: true, published_at: "2026-12-01T00:00:00Z", created_at: "2026-12-11T00:00:00Z" },
  { ...base, feedback: "PENDING_TEXT", status: 1, published_at: null, created_at: "2026-12-12T00:00:00Z" },
];

test("summaries: limit constant is 10 and both queries use it, newest first", async () => {
  assert.equal(SUMMARY_REPORT_LIMIT, 10);
  setup(orderedDb(eligible));
  await generateRatingSummaries(SUMMARY_INPUT);
  const queries = T().log.filter((q) => q.table === "reports");
  assert.equal(queries.length, 2);
  for (const q of queries) {
    assert.deepEqual(stepArgs(q, "limit"), [[10]]);
    assert.deepEqual(stepArgs(q, "order"), [["created_at", { ascending: false }]]);
  }
});

test("summaries: teacher and school prompts contain exactly the newest 10 eligible reports, newest first", async () => {
  setup(orderedDb([...eligible, ...excluded]));
  await generateRatingSummaries(SUMMARY_INPUT);
  assert.equal(T().openaiCalls.length, 2);
  for (const call of T().openaiCalls) {
    const seen = [...call.input.matchAll(/R(\d\d)_TEXT/g)].map((m) => Number(m[1]));
    assert.deepEqual(seen, [14, 13, 12, 11, 10, 9, 8, 7, 6, 5]);
    assert.doesNotMatch(call.input, /UNPUBLISHED_TEXT|FEEDBACK_ONLY_TEXT|PENDING_TEXT/);
  }
});

test("summaries: fewer than 10 eligible reports -> all of them are used", async () => {
  setup(orderedDb(eligible.slice(0, 3)));
  await generateRatingSummaries(SUMMARY_INPUT);
  for (const call of T().openaiCalls) assert.equal(call.input.match(/R\d\d_TEXT/g).length, 3);
});

test("summaries: new-format reports send their five answers, existing-format reports send text only", async () => {
  const legacy = { ...base, feedback: "LEGACY_TEXT", rating_version: null, created_at: "2026-11-30T00:00:00Z", published_at: "2026-12-01T00:00:00Z" };
  setup(orderedDb([eligible[0], legacy]));
  await generateRatingSummaries(SUMMARY_INPUT);
  const [school, teacher] = T().openaiCalls.map((c) => c.input);
  for (const input of [school, teacher]) assert.match(input, /LEGACY_TEXT/);
  assert.equal((school.match(/answers \(1-5 stars each\)/g) || []).length, 1);
  assert.equal((teacher.match(/answers \(1-5 stars each\)/g) || []).length, 1);
});

test("legacy summary queries (existing-format reports) also use the shared limit", () => {
  for (const f of ["lib/incrementSchoolAnalytics.ts", "lib/updateTeacherAnalytics.ts", "lib/ratingSummaries.ts"]) {
    const src = readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
    assert.ok(!/\.limit\(5\)/.test(src), f);
    assert.ok(src.includes(".limit(SUMMARY_REPORT_LIMIT)"), f);
  }
});

// ── Feature 2.3: teacher summary gets the stored aggregate as context ───────

const { teacherAggregateContext } = await import("../lib/ratingSummaries.ts");

// Like orderedDb, but the teachers row carries stored aggregate columns.
function aggDb(rows, teacherRow) {
  const inner = orderedDb(rows);
  return (q) => (q.table === "teachers" && !has(q, "update") ? ok(teacherRow) : inner(q));
}
const AGG = { ai_summary: "OLD_TEACHER_SUMMARY", high_risk_reports: 1, rating_avg: "3.99", risk: "Medium", rating_review_count: 137 };
const teacherPrompt = () => T().openaiCalls.find((c) => c.input.includes("teacher risk summary")).input;
const schoolPrompt = () => T().openaiCalls.find((c) => c.input.includes("updated school feedback")).input;

test("teacher summary: stored rating, risk and review count reach the prompt; school prompt does not get them", async () => {
  setup(aggDb(eligible, AGG));
  await generateRatingSummaries(SUMMARY_INPUT);
  assert.match(teacherPrompt(), /Overall Teacher Rating \(all 137 eligible published ratings to date\): 3\.99 out of 5/);
  assert.match(teacherPrompt(), /Overall Risk Level: Medium/);
  assert.doesNotMatch(schoolPrompt(), /Overall Teacher Rating|Overall Risk Level|Overall rating context/);
});

test("teacher summary: the aggregate comes from the teachers row (no extra reports query, no recalculation)", async () => {
  setup(aggDb(eligible, AGG));
  await generateRatingSummaries(SUMMARY_INPUT);
  assert.equal(T().log.filter((q) => q.table === "reports").length, 2, "still one reports query per summary");
  const sel = T().log.find((q) => q.table === "teachers" && !has(q, "update")).steps.find((s) => s[0] === "select")[1];
  assert.match(sel, /rating_avg/);
  assert.match(sel, /\brisk\b/);
  assert.match(sel, /rating_review_count/);
  assert.equal(T().openaiCalls.length, 2, "no extra OpenAI calls");
  const src = readFileSync(new URL("../lib/ratingSummaries.ts", import.meta.url), "utf8");
  assert.ok(!/classifyRisk|truncatedAverage|rating_sum/.test(src), "no rating/risk is recalculated here");
});

test("teacher summary: aggregate is history, recent feedback is the source of themes, and it stays honest", async () => {
  setup(aggDb(eligible, { ...AGG, risk: "Low", rating_avg: "4.50" }));
  await generateRatingSummaries(SUMMARY_INPUT);
  const p = teacherPrompt();
  assert.match(p, /historical context, never as a replacement for the recent feedback/);
  assert.match(p, /recurring positive and negative themes that actually appear in the Feedback/);
  // Low risk must not suppress genuine concerns ...
  assert.match(p, /Do not hide genuine concerns/);
  // ... and a lower rating must not invent them.
  assert.match(p, /Do not invent concerns the Feedback does not support/);
  // Conflicts between recent feedback and the overall rating are stated.
  assert.match(p, /differs from the overall rating, say so plainly/);
  // Never claims the rating is only the latest reports; never exposes internals.
  assert.match(p, /Never say the rating or risk is based on only the latest reports/);
  assert.match(p, /Do not mention the risk level, rating calculations, thresholds or rating scores/);
  assert.match(p, /Maximum 40 words/);
});

test("teacher summary: same wording rules for Low, Medium and High (the label is context only)", async () => {
  for (const risk of ["Low", "Medium", "High"]) {
    setup(aggDb(eligible, { ...AGG, risk }));
    await generateRatingSummaries(SUMMARY_INPUT);
    assert.match(teacherPrompt(), new RegExp(`Overall Risk Level: ${risk}`));
    assert.match(teacherPrompt(), /Do not invent concerns/);
    assert.match(teacherPrompt(), /Do not hide genuine concerns/);
  }
});

test("teacher summary: still only the newest 10 eligible reports, newest first", async () => {
  setup(aggDb([...eligible, ...excluded], AGG));
  await generateRatingSummaries(SUMMARY_INPUT);
  const seen = [...teacherPrompt().matchAll(/R(\d\d)_TEXT/g)].map((m) => Number(m[1]));
  assert.deepEqual(seen, [14, 13, 12, 11, 10, 9, 8, 7, 6, 5]);
  assert.doesNotMatch(teacherPrompt(), /UNPUBLISHED_TEXT|FEEDBACK_ONLY_TEXT|PENDING_TEXT/);
});

test("teacher summary: missing / invalid aggregate -> block omitted, summary still generated", async () => {
  for (const bad of [
    { rating_avg: null, risk: null, rating_review_count: 0 },
    { rating_avg: "3.99", risk: "Medium", rating_review_count: 0 },
    { rating_avg: "3.99", risk: "Unknown", rating_review_count: 5 },
    { rating_avg: null, risk: "Low", rating_review_count: 5 },
    {},
  ]) {
    setup(aggDb(eligible, { ai_summary: null, high_risk_reports: 0, ...bad }));
    await generateRatingSummaries(SUMMARY_INPUT);
    assert.equal(T().openaiCalls.length, 2);
    assert.doesNotMatch(teacherPrompt(), /Overall Teacher Rating|Overall Risk Level|Overall rating context/);
    assert.match(teacherPrompt(), /Total Reports: 2/);
  }
  assert.equal(teacherAggregateContext(null), null);
  assert.deepEqual(teacherAggregateContext({ rating_avg: 4, risk: "Low", rating_review_count: "12" }), { average: "4.00", risk: "Low", count: 12 });
});

test("teacher summary: invalid AI output never overwrites the existing summary (school likewise)", async () => {
  for (const reply of ['{"summary": "cut off', "I can't help with that.", JSON.stringify({ summary: "  " }), JSON.stringify({ summary: 7 }), JSON.stringify({})]) {
    setup(aggDb(eligible, AGG));
    T().openaiReply = () => reply;
    await generateRatingSummaries(SUMMARY_INPUT);
    assert.equal(T().log.filter((q) => has(q, "update")).length, 0, reply);
  }
  setup(aggDb(eligible, AGG));
  await generateRatingSummaries(SUMMARY_INPUT);
  const writes = T().log.filter((q) => has(q, "update"));
  assert.deepEqual(writes.map((q) => q.table).sort(), ["schools", "teachers"]);
});

test("school summary prompt is identical whatever the teacher aggregate is", async () => {
  setup(aggDb(eligible, AGG));
  await generateRatingSummaries(SUMMARY_INPUT);
  const a = schoolPrompt();
  setup(aggDb(eligible, { ...AGG, risk: "High", rating_avg: "1.20", rating_review_count: 3 }));
  await generateRatingSummaries(SUMMARY_INPUT);
  assert.equal(schoolPrompt(), a);
});

// ── Fix 2: approve route ────────────────────────────────────────────────────

const call = () => POST(new Request("http://test/api/reports/5/approve", { method: "POST" }), { params: Promise.resolve({ id: "5" }) });
const body = async (res) => ({ status: res.status, json: await res.json() });

const longAgo = "2020-01-01T00:00:00Z";
const v2 = (over = {}) => ({
  id: 5, status: 1, feedback_only: false, rating_version: 2,
  school_id: 1, teacher_id: 1, created_at: longAgo, publish_delay_days: 0, ...over,
});

// opts: report, updateRows (rows the conditional update returns), updateError, current (re-read)
function routeDb(opts) {
  return (q) => {
    if (has(q, "update")) return opts.updateError ? { data: null, error: { message: opts.updateError } } : ok(opts.updateRows ?? [{ id: 5 }]);
    if (has(q, "single")) return ok(opts.report);
    if (has(q, "maybeSingle")) return ok(opts.current ?? null);
    throw new Error("unexpected query");
  };
}
const updates = () => T().log.filter((q) => has(q, "update"));
const noSideEffects = () => {
  assert.equal(T().aggregateCalls.length, 0, "must not aggregate");
  assert.equal(T().publishCalls.length, 0, "must not publish");
};

test("approve: a rejected report (status 3) is refused with 409 and nothing is written", async () => {
  setup(routeDb({ report: v2({ status: 3 }) }));
  const r = await body(await call());
  assert.equal(r.status, 409);
  assert.equal(r.json.error, "REPORT_NOT_PENDING");
  assert.equal(updates().length, 0);
  noSideEffects();
});

test("approve: an already approved report still answers success, with no write and no second aggregation", async () => {
  setup(routeDb({ report: v2({ status: 2 }) }));
  const r = await body(await call());
  assert.equal(r.status, 200);
  assert.equal(r.json.success, true);
  assert.equal(r.json.message, "Report already approved");
  assert.equal(updates().length, 0);
  noSideEffects();
});

test("approve: lost race to a rejection (0 rows, status now 3) -> 409, no aggregation or publish", async () => {
  setup(routeDb({ report: v2(), updateRows: [], current: { status: 3 } }));
  const r = await body(await call());
  assert.equal(r.status, 409);
  assert.equal(r.json.error, "REPORT_NOT_PENDING");
  noSideEffects();
});

test("approve: lost race to another approval (0 rows, status now 2) -> idempotent success, no second aggregation", async () => {
  setup(routeDb({ report: v2(), updateRows: [], current: { status: 2 } }));
  const r = await body(await call());
  assert.equal(r.status, 200);
  assert.equal(r.json.message, "Report already approved");
  noSideEffects();
});

test("approve: the report disappearing (0 rows, no row on re-read) -> 409, no side effects", async () => {
  setup(routeDb({ report: v2(), updateRows: [], current: null }));
  assert.equal((await call()).status, 409);
  noSideEffects();
});

test("approve: the update is conditional on status 1 and returns the updated row", async () => {
  setup(routeDb({ report: v2() }));
  await call();
  const [q] = updates();
  assert.ok(stepArgs(q, "eq").some((a) => a[0] === "status" && a[1] === 1), "update must require status = 1");
  assert.ok(stepArgs(q, "eq").some((a) => a[0] === "feedback_only" && a[1] === false));
  assert.ok(stepArgs(q, "eq").some((a) => a[0] === "id" && a[1] === "5"));
  assert.deepEqual(stepArgs(q, "select"), [["id"]]);
});

test("approve: normal immediate approval sets published_at and aggregates exactly once", async () => {
  setup(routeDb({ report: v2() }));
  const r = await body(await call());
  assert.equal(r.status, 200);
  assert.equal(r.json.message, "Report approved");
  const payload = stepArgs(updates()[0], "update")[0][0];
  assert.equal(payload.status, 2);
  assert.ok(payload.approval_date);
  assert.ok(payload.published_at, "immediate approval publishes");
  assert.equal(T().aggregateCalls.length, 1);
  assert.equal(T().aggregateCalls[0].report.id, 5);
  assert.equal(T().publishCalls.length, 0, "version-2 reports use the aggregation path");
});

test("approve: delayed approval sets status and approval_date only - not published_at - and does not aggregate", async () => {
  setup(routeDb({ report: v2({ created_at: new Date().toISOString(), publish_delay_days: 3 }) }));
  const r = await body(await call());
  assert.equal(r.status, 200);
  assert.equal(r.json.message, "Report approved");
  const payload = stepArgs(updates()[0], "update")[0][0];
  assert.equal(payload.status, 2);
  assert.ok(payload.approval_date);
  assert.equal("published_at" in payload, false);
  noSideEffects();
});

test("approve: a database error on the update is a 500 with no side effects", async () => {
  setup(routeDb({ report: v2(), updateError: "db down" }));
  const r = await body(await call());
  assert.equal(r.status, 500);
  assert.equal(r.json.error, "db down");
  noSideEffects();
});

test("approve: existing guards still hold (feedback-only 409, legacy-format pause 409, unknown report 404)", async () => {
  setup(routeDb({ report: v2({ feedback_only: true }) }));
  assert.equal((await call()).status, 409);
  assert.equal(updates().length, 0);

  setup(routeDb({ report: v2({ rating_version: 1 }) }));
  const legacy = await body(await call());
  assert.equal(legacy.status, 409);
  assert.equal(legacy.json.error, "LEGACY_APPROVAL_PAUSED");
  assert.equal(updates().length, 0);

  setup(() => ({ data: null, error: { message: "none" } }));
  assert.equal((await call()).status, 404);
});

test("reject route is untouched by this change", () => {
  const src = readFileSync(new URL("../app/api/reports/[id]/reject/route.ts", import.meta.url), "utf8");
  assert.match(src, /status: 3/);
  assert.doesNotMatch(src, /eq\("status"/);
});
