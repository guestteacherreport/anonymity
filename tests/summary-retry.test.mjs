// Run with: node --experimental-strip-types --test tests/summary-retry.test.mjs
//
// "AI Summary Error" + Retry: failure recording, persistence, the retry
// endpoint and the client logic. The REAL aggregation module, summaries code,
// failure recorder and regenerate route run against an in-memory fake database
// and fake OpenAI. No Production data, network or credentials are touched.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";

register("./helpers/alias-loader.mjs", import.meta.url);

const real = await import("../lib/ratedReportAggregation.ts");
const { POST } = await import("../app/api/reports/[id]/regenerate-summaries/route.ts");
const actions = await import("../lib/reportActions.ts");
const { friendlyReason } = await import("../lib/summaryFailures.ts");

const has = (q, n) => q.steps.some((s) => s[0] === n);
const eq = (q, c) => q.steps.find((s) => s[0] === "eq" && s[1] === c)?.[2];
const sel = (q) => q.steps.find((s) => s[0] === "select")?.[1] ?? "";
const err = (m) => ({ data: null, error: { message: m } });
const GOOD = { feedback: "GOOD_TEXT", school_comment: null, teacher_comment: null, status: 2, feedback_only: false, published_at: "2026-12-01T00:00:00Z" };

const freshReport = (over = {}) => ({
  id: 5, school_id: 1, teacher_id: 2, status: 2, published_at: "2026-12-01T00:00:00Z", feedback_only: false,
  rating_version: 2, rating_aggregated_at: "2026-12-01T00:01:00Z", rating_teacher_average: 4.2, rating_school_average: 3.8,
  teacher_risk: "Low", ai_summary_school_error: null, ai_summary_teacher_error: null, ai_summary_failed_at: null, ...over,
});

// `fail` is read at call time so a test can change it between attempts.
// failSchool/failTeacher: "ai" (OpenAI throws) | "ai-bad" (unusable JSON) | "write" | "read"
function setup(over = {}) {
  const db = {
    report: freshReport(over.report), schoolSummary: "OLD_SCHOOL", teacherSummary: "OLD_TEACHER",
    failSchool: null, failTeacher: null, failRecord: false, reportsUpdates: [], otherUpdates: [], feedbackRows: [GOOD], schoolRows: null, teacherRows: null, zeroRowSchool: false, zeroRowTeacher: false,
    ...over.db,
  };
  globalThis.__t = {
    log: [], openaiCalls: [], publishCalls: [], aggregateCalls: [], bgTasks: [], summaryCalls: [], rpcLog: [],
    realSummaries: true, db,
    rpc: (name) => (name === "apply_report_aggregates" ? { data: { applied: true, school_total_reports: 2, teacher_total_reports: 2 }, error: null } : { data: 1, error: null }),
    openaiReply(args) {
      const isSchool = args.input.includes("school feedback");
      const mode = isSchool ? db.failSchool : db.failTeacher;
      if (mode === "ai") return new Error("openai 500");
      if (mode === "ai-bad") return "I can't help with that";
      return undefined;
    },
    answer(q) {
      if (q.table === "reports") {
        if (has(q, "update")) {
          if (db.failRecord) return err("column does not exist");
          const patch = q.steps.find((s) => s[0] === "update")[1];
          // honour the compare-and-set conditions of the retry claim
          const eqFailed = q.steps.find((s) => s[0] === "eq" && s[1] === "ai_summary_failed_at");
          const isNull = q.steps.some((s) => s[0] === "is" && s[1] === "ai_summary_failed_at");
          if ((eqFailed && db.report.ai_summary_failed_at !== eqFailed[2]) || (isNull && db.report.ai_summary_failed_at !== null)) {
            return { data: [], error: null };
          }
          db.reportsUpdates.push(patch);
          Object.assign(db.report, patch);
          return { data: [{ id: db.report.id }], error: null };
        }
        if (has(q, "maybeSingle")) return { data: { ...db.report }, error: null };
        const rows = eq(q, "school_id") !== undefined ? db.schoolRows ?? db.feedbackRows : db.teacherRows ?? db.feedbackRows;
        return { data: rows, error: null };
      }
      const isSchool = q.table === "schools";
      const fail = isSchool ? db.failSchool : db.failTeacher;
      if (has(q, "update")) {
        db.otherUpdates.push({ table: q.table, patch: q.steps.find((s) => s[0] === "update")[1] });
        if (fail === "write") return err("write rejected");
        if (isSchool ? db.zeroRowSchool : db.zeroRowTeacher) return { data: [], error: null };
        const v = q.steps.find((s) => s[0] === "update")[1].ai_summary;
        if (isSchool) db.schoolSummary = v; else db.teacherSummary = v;
        return { data: [{ id: 1 }], error: null };
      }
      if (!isSchool && sel(q) === "total_reports") return { data: { total_reports: 7 }, error: null };
      if (fail === "read") return err("read failed");
      return { data: { ai_summary: isSchool ? db.schoolSummary : db.teacherSummary, high_risk_reports: 0 }, error: null };
    },
  };
  return db;
}
const quiet = () => { const e = console.error, i = console.info; const lines = []; console.error = (...a) => lines.push(a.join(" ")); console.info = (...a) => lines.push(a.join(" ")); return { lines, off() { console.error = e; console.info = i; } }; };
const REF = { id: 5, school_id: 1, teacher_id: 2 };
const approveRun = async () => {
  const q = quiet();
  try {
    await real.aggregateWithOneRetry(REF, "2026-12-01", { deferSummaries: true });
    for (const t of globalThis.__t.bgTasks) await t.run();
  } finally { q.off(); }
};
const retry = async (id = "5") => {
  const q = quiet();
  try {
    const res = await POST(new Request("http://t/x", { method: "POST" }), { params: Promise.resolve({ id }) });
    return { status: res.status, json: await res.json() };
  } finally { q.off(); }
};
const row = () => ({ ...globalThis.__t.db.report }); // what a page refresh would load
const showsButton = () => actions.hasSummaryFailure(row());
const promptsUsed = () => globalThis.__t.openaiCalls.map((c) => (c.input.includes("school feedback") ? "school" : "teacher"));

// ── recording ───────────────────────────────────────────────────────────────
test("initial success: nothing recorded and no error button", async () => {
  const db = setup();
  await approveRun();
  assert.equal(db.reportsUpdates.length, 0, "no write to reports at all");
  assert.equal(showsButton(), false);
  assert.equal(db.schoolSummary, "A fake summary."); assert.equal(db.teacherSummary, "A fake summary.");
});

test("teacher summary failure -> only the teacher error is stored, readable, button shown", async () => {
  const db = setup({ db: { failTeacher: "ai" } });
  await approveRun();
  assert.equal(db.report.ai_summary_school_error, null);
  assert.equal(db.report.ai_summary_teacher_error, "The AI service request failed.");
  assert.ok(db.report.ai_summary_failed_at);
  assert.equal(showsButton(), true);
  assert.deepEqual(actions.failedSummaries(row()).map((f) => f.part), ["Teacher"]);
  assert.equal(db.teacherSummary, "OLD_TEACHER", "old summary kept");
  assert.equal(db.schoolSummary, "A fake summary.");
});

test("school summary failure -> only the school error is stored", async () => {
  const db = setup({ db: { failSchool: "ai-bad" } });
  await approveRun();
  assert.equal(db.report.ai_summary_school_error, "The AI did not return a usable summary.");
  assert.equal(db.report.ai_summary_teacher_error, null);
  assert.deepEqual(actions.failedSummaries(row()).map((f) => f.part), ["School"]);
  assert.equal(db.schoolSummary, "OLD_SCHOOL");
});

test("both summaries failing -> both stored with their own reasons", async () => {
  const db = setup({ db: { failSchool: "write", failTeacher: "ai" } });
  await approveRun();
  assert.equal(db.report.ai_summary_school_error, "The database could not read or save the summary.");
  assert.equal(db.report.ai_summary_teacher_error, "The AI service request failed.");
  assert.deepEqual(actions.failedSummaries(row()).map((f) => f.part), ["Teacher", "School"]);
});

test("failure information survives a page refresh / restart: it is read back from the stored row alone", async () => {
  const db = setup({ db: { failTeacher: "ai" } });
  await approveRun();
  const stored = JSON.parse(JSON.stringify(db.report)); // serialised, as the list API returns it
  assert.equal(actions.hasSummaryFailure(stored), true);
  assert.deepEqual(actions.failedSummaries(stored), [{ part: "Teacher", reason: "The AI service request failed." }]);
  // list route returns whole rows, so the new columns reach the table; the public school route strips them
  assert.match(readFileSync(new URL("../app/api/reports/route.ts", import.meta.url), "utf8"), /\.select\("\*", \{ count: "exact" \}\)/);
  assert.match(readFileSync(new URL("../app/api/schools/[id]/route.ts", import.meta.url), "utf8"), /ai_summary_school_error, ai_summary_teacher_error, ai_summary_failed_at/);
});

test("button rules: not for pending, rejected, feedback-only, or an approved report with no recorded failure", () => {
  const f = { ai_summary_teacher_error: "x" };
  assert.equal(actions.hasSummaryFailure({ status: 1, ...f }), false);
  assert.equal(actions.hasSummaryFailure({ status: 3, ...f }), false);
  assert.equal(actions.hasSummaryFailure({ status: 2, feedback_only: true, ...f }), false);
  assert.equal(actions.hasSummaryFailure({ status: 2 }), false);
  assert.equal(actions.hasSummaryFailure({ status: 2, ai_summary_school_error: null, ai_summary_teacher_error: null }), false);
  assert.equal(actions.hasSummaryFailure(null), false);
});

test("scheduling failure records a failure only for the summaries that were due", async () => {
  for (const [total, expectFailure] of [[2, true], [1, false], [3, false], [5, true]]) {
    const db = setup();
    globalThis.__t.bgScheduleFails = true;
    globalThis.__t.rpc = () => ({ data: { applied: true, school_total_reports: total, teacher_total_reports: total }, error: null });
    const q = quiet();
    const r = await real.aggregateWithOneRetry(REF, "2026-12-01", { deferSummaries: true });
    q.off();
    assert.equal(r.ok, true);
    assert.equal(Boolean(db.report.ai_summary_school_error && db.report.ai_summary_teacher_error), expectFailure, `total ${total}`);
    assert.equal(globalThis.__t.rpcLog.filter((c) => c.name === "apply_report_aggregates").length, 1, "no second aggregation");
  }
});

test("a recording problem (for example the columns are not migrated yet) is logged and never breaks the approval path", async () => {
  setup({ db: { failTeacher: "ai", failRecord: true } });
  const q = quiet();
  const r = await real.aggregateWithOneRetry(REF, "2026-12-01", { deferSummaries: true });
  for (const t of globalThis.__t.bgTasks) await t.run();
  q.off();
  assert.equal(r.ok, true);
  assert.ok(q.lines.some((l) => /AI_SUMMARY_ERROR_NOT_RECORDED\] report=5/.test(l)));
});

// ── retry endpoint ──────────────────────────────────────────────────────────
test("retry regenerates ONLY the failed summary (teacher failed -> school untouched, no school OpenAI call)", async () => {
  const db = setup({ report: { ai_summary_teacher_error: "The AI service request failed.", ai_summary_failed_at: "2026-12-01T00:02:00Z" } });
  const r = await retry();
  assert.equal(r.status, 200); assert.equal(r.json.success, true);
  assert.deepEqual(promptsUsed(), ["teacher"]);
  assert.equal(db.schoolSummary, "OLD_SCHOOL");
  assert.equal(db.teacherSummary, "A fake summary.");
  assert.deepEqual(db.otherUpdates.map((u) => u.table), ["teachers"]);
  assert.equal(r.json.school.status, "not_retried");
});

test("retry regenerates only the school when only the school failed", async () => {
  const db = setup({ report: { ai_summary_school_error: "The AI service request failed." } });
  const r = await retry();
  assert.equal(r.status, 200);
  assert.deepEqual(promptsUsed(), ["school"]);
  assert.equal(db.teacherSummary, "OLD_TEACHER");
});

test("successful retry: success answer, failure cleared in the database, button gone, popup closes", async () => {
  const db = setup({ report: { ai_summary_school_error: "x", ai_summary_teacher_error: "y", ai_summary_failed_at: "2026-12-01T00:02:00Z" } });
  const r = await retry();
  assert.equal(r.json.success, true);
  assert.deepEqual(r.json.summaryErrors, { school: null, teacher: null });
  assert.equal(db.report.ai_summary_failed_at, null);
  assert.equal(showsButton(), false);
  const view = actions.retryView({ success: true, message: r.json.message, summaryErrors: r.json.summaryErrors });
  assert.deepEqual([view.close, view.toast, view.errorText], [true, "success", null]);
  assert.match(view.message, /regenerated/);
});

test("failed retry: error shown, popup stays open, Retry enabled again, latest reason stored, old summary kept", async () => {
  const db = setup({ report: { ai_summary_teacher_error: "The database could not read or save the summary." }, db: { failTeacher: "ai-bad" } });
  const r = await retry();
  assert.equal(r.status, 502);
  assert.equal(r.json.success, false);
  assert.equal(r.json.summaryErrors.teacher, "The AI did not return a usable summary.", "latest reason, not the old one");
  assert.equal(db.report.ai_summary_teacher_error, "The AI did not return a usable summary.");
  assert.equal(db.teacherSummary, "OLD_TEACHER");
  const view = actions.retryView({ success: false, message: r.json.message, summaryErrors: r.json.summaryErrors });
  assert.deepEqual([view.close, view.toast, view.retryEnabled], [false, "error", true]);
  assert.equal(view.errorText, "The summary could not be regenerated.");
  assert.equal(showsButton(), true);
});

test("both failed, school succeeds and teacher fails -> 207, school cleared, teacher failure retained and named", async () => {
  const db = setup({ report: { ai_summary_school_error: "a", ai_summary_teacher_error: "b" }, db: { failTeacher: "ai" } });
  const r = await retry();
  assert.equal(r.status, 207);
  assert.equal(r.json.partial, true);
  assert.match(r.json.message, /school summary was updated but the teacher summary failed again/);
  assert.deepEqual(r.json.summaryErrors, { school: null, teacher: "The AI service request failed." });
  assert.equal(db.report.ai_summary_school_error, null);
  assert.ok(db.report.ai_summary_failed_at, "still failing -> timestamp kept");
  assert.deepEqual(actions.failedSummaries(row()).map((f) => f.part), ["Teacher"]);
  assert.equal(actions.retryView({ success: false, message: r.json.message, summaryErrors: r.json.summaryErrors }).close, false);
});

test("teacher succeeds and school fails (database write) -> 207 with the school failure retained", async () => {
  const db = setup({ report: { ai_summary_school_error: "a", ai_summary_teacher_error: "b" }, db: { failSchool: "write" } });
  const r = await retry();
  assert.equal(r.status, 207);
  assert.match(r.json.message, /teacher summary was updated but the school summary failed again/);
  assert.deepEqual(r.json.summaryErrors, { school: "The database could not read or save the summary.", teacher: null });
  assert.equal(db.schoolSummary, "OLD_SCHOOL");
});

test("repeated retries: fail, fail, then succeed; a further retry has nothing to do and calls no AI", async () => {
  const db = setup({ report: { ai_summary_teacher_error: "b" }, db: { failTeacher: "ai" } });
  assert.equal((await retry()).status, 502);
  assert.equal((await retry()).status, 502);
  assert.equal(globalThis.__t.openaiCalls.length, 2);
  db.failTeacher = null;
  const ok = await retry();
  assert.equal(ok.status, 200);
  assert.equal(db.teacherSummary, "A fake summary.");
  const calls = globalThis.__t.openaiCalls.length;
  const again = await retry();
  assert.equal(again.status, 409);
  assert.equal(again.json.code, "NO_FAILED_SUMMARY");
  assert.equal(globalThis.__t.openaiCalls.length, calls);
});

test("retry of a part with nothing to summarise clears the stale error and says so", async () => {
  const db = setup({ report: { ai_summary_school_error: "x" }, db: { feedbackRows: [{ ...GOOD, feedback: null }] } });
  const r = await retry();
  assert.equal(r.status, 200);
  assert.equal(r.json.updated, false);
  assert.match(r.json.message, /nothing to summarise/);
  assert.equal(db.report.ai_summary_school_error, null);
});

test("retry whose result cannot be saved is reported honestly (500), not as success", async () => {
  const db = setup({ report: { ai_summary_teacher_error: "b", ai_summary_failed_at: "2026-12-01T00:02:00Z" } });
  // the claim (first reports update) succeeds; saving the outcome (second) fails
  const base = globalThis.__t.answer; let updates = 0;
  globalThis.__t.answer = (q) => (q.table === "reports" && has(q, "update") && ++updates > 1 ? err("db down") : base(q));
  const r = await retry();
  assert.equal(r.status, 500);
  assert.equal(r.json.success, false);
  assert.equal(db.report.ai_summary_teacher_error, "b", "failure left as it was");
});

test("retry never changes status, publication, ratings, risk, counters or markers, and never aggregates", async () => {
  const db = setup({ report: { ai_summary_school_error: "a", ai_summary_teacher_error: "b" } });
  const before = freshReport({ ai_summary_school_error: "a", ai_summary_teacher_error: "b" });
  const q = quiet();
  await retry();
  await retry();
  q.off();
  const { ai_summary_school_error, ai_summary_teacher_error, ai_summary_failed_at, ...afterRest } = db.report;
  const { ai_summary_school_error: _a, ai_summary_teacher_error: _b, ai_summary_failed_at: _c, ...beforeRest } = before;
  assert.deepEqual(afterRest, beforeRest);
  for (const patch of db.reportsUpdates) {
    assert.ok(Object.keys(patch).every((k) => ["ai_summary_school_error", "ai_summary_teacher_error", "ai_summary_failed_at"].includes(k)), JSON.stringify(patch));
  }
  for (const u of db.otherUpdates) assert.deepEqual(Object.keys(u.patch), ["ai_summary"]);
  assert.equal(globalThis.__t.rpcLog.length, 0, "no aggregation / failure-counter call");
  assert.equal(globalThis.__t.aggregateCalls.length, 0);
});

test("unauthorized: no admin session -> refused before any database access or AI call", async () => {
  const db = setup({ report: { ai_summary_teacher_error: "b" } });
  for (const denied of [Response.json({ error: "Unauthorized" }, { status: 401 }), Response.json({ error: "Forbidden" }, { status: 403 })]) {
    globalThis.__t.adminDenied = denied;
    const r = await retry();
    assert.equal(r.status, denied.status);
  }
  assert.equal(globalThis.__t.log.length, 0);
  assert.equal(globalThis.__t.openaiCalls.length, 0);
  assert.equal(db.report.ai_summary_teacher_error, "b");
});

test("ineligible reports are rejected (409) with nothing written: legacy, feedback-only, pending, unpublished, uncounted", async () => {
  for (const over of [{ rating_version: 1 }, { feedback_only: true }, { status: 1 }, { published_at: null }, { rating_aggregated_at: null }]) {
    const db = setup({ report: { ai_summary_teacher_error: "b", ...over } });
    const r = await retry();
    assert.equal(r.status, 409, JSON.stringify(over));
    assert.equal(r.json.code, "NOT_ELIGIBLE");
    assert.equal(db.reportsUpdates.length + db.otherUpdates.length, 0);
    assert.equal(globalThis.__t.openaiCalls.length, 0);
  }
  setup();
  assert.equal((await retry("abc")).status, 400);
  assert.equal((await retry("0")).status, 400);
});

test("friendly reasons are short plain sentences (no database / stack details leak)", () => {
  for (const raw of ["could not save the school summary: duplicate key value violates", "the AI returned no usable summary (missing, empty or not text)", "boom at /var/task/x.js:1", "could not be scheduled"]) {
    const f = friendlyReason(raw);
    assert.match(f, /^[A-Z][^:]*\.$/);
    assert.ok(f.length < 70);
  }
});

test("client: retrySummaryFailures maps server answers and network errors without throwing", async () => {
  const mk = (status, body) => async () => new Response(JSON.stringify(body), { status });
  assert.deepEqual(await actions.retrySummaryFailures(5, mk(200, { success: true, message: "Summaries regenerated.", summaryErrors: { school: null, teacher: null } })),
    { success: true, message: "Summaries regenerated.", summaryErrors: { school: null, teacher: null } });
  const bad = await actions.retrySummaryFailures(5, mk(502, { success: false, message: "The summary could not be regenerated.", summaryErrors: { school: null, teacher: "x" } }));
  assert.equal(bad.success, false); assert.equal(bad.summaryErrors.teacher, "x");
  const denied = await actions.retrySummaryFailures(5, mk(403, { error: "Forbidden" }));
  assert.deepEqual([denied.success, denied.message], [false, "Forbidden"]);
  const net = await actions.retrySummaryFailures(5, async () => { throw new Error("offline"); });
  assert.deepEqual([net.success, net.summaryErrors], [false, null]);
  let url;
  await actions.retrySummaryFailures(5, async (u) => { url = u; return new Response("{}"); });
  assert.equal(url, "/api/reports/5/regenerate-summaries");
});


// ── route-level gaps ────────────────────────────────────────────────────────
const bothFailed = { ai_summary_school_error: "a", ai_summary_teacher_error: "b", ai_summary_failed_at: "2026-12-01T00:02:00Z" };

test("both summaries fail in one retry -> 502, both failures retained with the NEW reasons, old summaries kept", async () => {
  const db = setup({ report: bothFailed, db: { failSchool: "ai-bad", failTeacher: "write" } });
  const r = await retry();
  assert.equal(r.status, 502);
  assert.equal(r.json.success, false); assert.equal(r.json.updated, false);
  assert.deepEqual(r.json.summaryErrors, { school: "The AI did not return a usable summary.", teacher: "The database could not read or save the summary." });
  assert.equal(db.report.ai_summary_school_error, "The AI did not return a usable summary.");
  assert.equal(db.report.ai_summary_teacher_error, "The database could not read or save the summary.");
  assert.ok(db.report.ai_summary_failed_at);
  assert.equal(db.schoolSummary, "OLD_SCHOOL"); assert.equal(db.teacherSummary, "OLD_TEACHER");
  assert.equal(showsButton(), true);
});

test("one summary fails while the other is skipped -> 502; the failure is retained, the skipped one (nothing to summarise) is cleared", async () => {
  const db = setup({ report: bothFailed, db: { failSchool: "ai", teacherRows: [{ ...GOOD, feedback: null }] } });
  const r = await retry();
  assert.equal(r.status, 502);
  assert.equal(r.json.success, false);
  assert.deepEqual([r.json.school.status, r.json.teacher.status], ["failed", "skipped"]);
  assert.deepEqual(r.json.summaryErrors, { school: "The AI service request failed.", teacher: null });
  assert.equal(db.report.ai_summary_teacher_error, null);
  assert.equal(db.report.ai_summary_school_error, "The AI service request failed.");
  assert.ok(db.report.ai_summary_failed_at, "a failure is still outstanding");
  assert.equal(db.schoolSummary, "OLD_SCHOOL");
  assert.equal(showsButton(), true);
  assert.deepEqual(actions.failedSummaries(row()).map((f) => f.part), ["School"]);
});

test("both summaries skipped -> 200, nothing written, both stale failures cleared, button gone", async () => {
  const db = setup({ report: bothFailed, db: { feedbackRows: [{ ...GOOD, feedback: null }] } });
  const r = await retry();
  assert.equal(r.status, 200);
  assert.equal(r.json.success, true); assert.equal(r.json.updated, false);
  assert.match(r.json.message, /nothing to summarise/);
  assert.deepEqual(r.json.summaryErrors, { school: null, teacher: null });
  assert.equal(db.otherUpdates.length, 0, "no summary written");
  assert.equal(db.report.ai_summary_failed_at, null);
  assert.equal(showsButton(), false);
});

test("zero-row summary update through the endpoint -> counted as FAILED (502), failure retained, old summary kept", async () => {
  for (const which of ["School", "Teacher"]) {
    const db = setup({ report: which === "School" ? { ai_summary_school_error: "a", ai_summary_failed_at: "2026-12-01T00:02:00Z" } : { ai_summary_teacher_error: "b", ai_summary_failed_at: "2026-12-01T00:02:00Z" },
      db: { [`zeroRow${which}`]: true } });
    const r = await retry();
    assert.equal(r.status, 502, which);
    assert.equal(r.json.success, false);
    const key = `ai_summary_${which.toLowerCase()}_error`;
    assert.equal(db.report[key], "The database could not read or save the summary.");
    assert.equal(r.json.summaryErrors[which.toLowerCase()], "The database could not read or save the summary.");
    assert.equal(which === "School" ? db.schoolSummary : db.teacherSummary, which === "School" ? "OLD_SCHOOL" : "OLD_TEACHER");
  }
});

test("zero-row on one summary while the other is written -> 207, only the written one is cleared", async () => {
  const db = setup({ report: bothFailed, db: { zeroRowTeacher: true } });
  const r = await retry();
  assert.equal(r.status, 207);
  assert.deepEqual(r.json.summaryErrors, { school: null, teacher: "The database could not read or save the summary." });
  assert.equal(db.report.ai_summary_school_error, null);
  assert.match(r.json.message, /school summary was updated but the teacher summary failed again/);
});

// ── concurrent retries ──────────────────────────────────────────────────────
const slowAi = () => new Promise((r) => setTimeout(r, 30));

test("simultaneous retries on one instance: ONE runs, the other is refused (409) with no extra OpenAI call", async () => {
  const db = setup({ report: { ai_summary_teacher_error: "b", ai_summary_failed_at: "2026-12-01T00:02:00Z" } });
  const results = await Promise.all([retry(), retry(), retry()]);
  const codes = results.map((r) => r.status).sort();
  assert.deepEqual(codes, [200, 409, 409]);
  assert.ok(results.filter((r) => r.status === 409).every((r) => r.json.code === "RETRY_IN_PROGRESS"));
  assert.equal(globalThis.__t.openaiCalls.length, 1, "exactly one teacher call");
  assert.equal(db.report.ai_summary_teacher_error, null);
});

test("an OVERLAPPING retry (starts after the first has claimed, while it is still running) on the same instance is refused", async () => {
  const db = setup({ report: { ai_summary_teacher_error: "b", ai_summary_failed_at: "2026-12-01T00:02:00Z" } });
  const base = globalThis.__t.answer;
  // make the first retry slow after its claim (the teacher-total read)
  globalThis.__t.answer = (q) => (q.table === "teachers" && sel(q) === "total_reports" ? new Promise((r) => setTimeout(() => r(base(q)), 60)) : base(q));
  const first = retry();
  await new Promise((r) => setTimeout(r, 20)); // first has claimed; failed_at is now the claim time
  const second = await retry();
  assert.equal(second.status, 409);
  assert.equal(second.json.code, "RETRY_IN_PROGRESS");
  assert.equal((await first).status, 200);
  assert.equal(globalThis.__t.openaiCalls.length, 1, "no duplicate OpenAI call");
  assert.equal(db.report.ai_summary_teacher_error, null);
});

test("simultaneous retries that reach DIFFERENT server instances: the compare-and-set lets exactly one through", async () => {
  const db = setup({ report: bothFailed });
  const A = await import("../app/api/reports/[id]/regenerate-summaries/route.ts?instance=a");
  const B = await import("../app/api/reports/[id]/regenerate-summaries/route.ts?instance=b");
  assert.notEqual(A.POST, B.POST, "separate module instances = separate in-flight sets");
  const q = quiet();
  const go = (m) => m.POST(new Request("http://t/x", { method: "POST" }), { params: Promise.resolve({ id: "5" }) });
  const res = await Promise.all([go(A), go(B)]);
  q.off();
  const bodies = await Promise.all(res.map(async (r) => ({ status: r.status, json: await r.json() })));
  assert.deepEqual(bodies.map((b) => b.status).sort(), [200, 409]);
  assert.equal(bodies.find((b) => b.status === 409).json.code, "RETRY_IN_PROGRESS");
  assert.equal(globalThis.__t.openaiCalls.length, 2, "one retry = one school + one teacher call, not four");
  assert.equal(db.report.ai_summary_failed_at, null);
});

test("the claim only stamps ai_summary_failed_at: failure text stays until the outcome is known (a crash mid-retry keeps the button)", async () => {
  const db = setup({ report: { ai_summary_teacher_error: "b", ai_summary_failed_at: "2026-12-01T00:02:00Z" } });
  await retry();
  const first = db.reportsUpdates[0];
  assert.deepEqual(Object.keys(first), ["ai_summary_failed_at"], "first write is the claim and touches nothing else");
});

test("the in-flight lock is released after success, failure and a save error, so a later retry is allowed", async () => {
  const db = setup({ report: { ai_summary_teacher_error: "b", ai_summary_failed_at: "2026-12-01T00:02:00Z" }, db: { failTeacher: "ai" } });
  assert.equal((await retry()).status, 502);
  assert.equal((await retry()).status, 502, "not stuck in progress");
  db.failRecord = true;
  assert.equal((await retry()).status, 500);
  db.failRecord = false; db.failTeacher = null;
  assert.equal((await retry()).status, 200);
});

test("claim failing at the database -> 500 with no OpenAI call and the failure left as it was", async () => {
  const db = setup({ report: { ai_summary_teacher_error: "b", ai_summary_failed_at: "2026-12-01T00:02:00Z" } });
  const base = globalThis.__t.answer;
  globalThis.__t.answer = (q) => (q.table === "reports" && has(q, "update") ? err("db down") : base(q));
  const r = await retry();
  assert.equal(r.status, 500);
  assert.equal(globalThis.__t.openaiCalls.length, 0);
  assert.equal(db.report.ai_summary_teacher_error, "b");
});

// ── user-facing search route, CSV, popup ────────────────────────────────────
test("/api/reports/search never returns the three failure columns and keeps every other field", async () => {
  const { GET } = await import("../app/api/reports/search/route.ts");
  const stored = { id: 5, school_name: "S", feedback: "f", status: 2, user_id: 9, rating_teacher_average: 4.2, tags: [], schools: { id: 1 },
    ai_summary_school_error: "secret-ish", ai_summary_teacher_error: "x", ai_summary_failed_at: "2026-12-01T00:00:00Z" };
  setup();
  globalThis.__t.session = { user: { id: "9", role: "guest_teacher" } };
  globalThis.__t.answer = () => ({ data: [stored], count: 1, error: null });
  const res = await GET(new Request("http://t/api/reports/search?page=1&limit=10"));
  const json = await res.json();
  assert.equal(res.status, 200);
  assert.equal(json.data.length, 1);
  const row = json.data[0];
  for (const k of ["ai_summary_school_error", "ai_summary_teacher_error", "ai_summary_failed_at"]) assert.equal(k in row, false, k);
  const { ai_summary_school_error, ai_summary_teacher_error, ai_summary_failed_at, ...expected } = stored;
  assert.deepEqual(row, expected, "all other fields unchanged");
  assert.equal(json.total, 1);
  globalThis.__t.session = null;
  assert.equal((await GET(new Request("http://t/api/reports/search"))).status, 401);
});

test("CSV exports (export, export-all, export-record share buildReportsCsv) never include the failure columns", async () => {
  const { buildReportsCsv } = await import("../lib/reportsCsv.ts");
  const withFail = { id: 5, school_name: "S", teacher_name: "T", status: 2, created_at: "2026-12-01T00:00:00Z", feedback: "f", rating_version: 2,
    ai_summary_school_error: "LEAK_SCHOOL", ai_summary_teacher_error: "LEAK_TEACHER", ai_summary_failed_at: "2026-12-01T00:02:00Z" };
  const withoutFail = { ...withFail }; delete withoutFail.ai_summary_school_error; delete withoutFail.ai_summary_teacher_error; delete withoutFail.ai_summary_failed_at;
  const a = buildReportsCsv([withFail]);
  assert.doesNotMatch(a, /LEAK_|Ai Summary|ai_summary|2026-12-01T00:02/i);
  assert.equal(a, buildReportsCsv([withoutFail]), "identical to the export without those columns: nothing else changed");
  for (const route of ["export", "export-all", "export-record"]) {
    assert.match(readFileSync(new URL(`../app/api/data-export/${route}/route.ts`, import.meta.url), "utf8"), /buildReportsCsv/);
  }
});

test("popup: the page clears the selected report when the list reloads (page / filters / search / size change)", () => {
  // The page is React and there is no DOM test tooling in this repo, so this
  // checks the wiring in the source: the reload effect resets the popup state
  // and shares its dependency list with the fetch.
  const src = readFileSync(new URL("../app/(protected)/admin/(other pages)/reports/page.tsx", import.meta.url), "utf8");
  const effect = src.match(/\/\/ Aborting[\s\S]*?\[currentPage, itemsPerPage, appliedSearch, sentimentFilter, statusFilter, typeFilter\]/)?.[0] ?? "";
  assert.ok(effect.length > 0, "found the reload effect and its dependency list");
  assert.match(effect, /setSummaryErrorId\(null\)/);
  assert.match(effect, /setSummaryRetryError\(null\)/);
  assert.match(effect, /fetchReports\(\)/);
  assert.match(src, /retryLock\.current/);
});

// ── manual "Retry rating update" (reaggregate route) records summary failures ──
const REAGG_REPORT = { rating_aggregated_at: null, rating_aggregation_attempts: 1 };
const reaggregate = async () => {
  const { POST: REAGG } = await import("../app/api/reports/[id]/reaggregate/route.ts");
  const q = quiet();
  try {
    const res = await REAGG(new Request("http://t/x", { method: "POST" }), { params: Promise.resolve({ id: "5" }) });
    const out = { status: res.status, json: await res.json() };
    for (const t of globalThis.__t.bgTasks.splice(0)) await t.run(); // the after() work
    return out;
  } finally { q.off(); }
};
const reaggSetup = (db = {}, totals = [2, 2]) => {
  const d = setup({ report: REAGG_REPORT, db });
  globalThis.__t.realAggregation = true;
  globalThis.__t.rpc = (name) => (name === "apply_report_aggregates"
    ? { data: { applied: true, school_total_reports: totals[0], teacher_total_reports: totals[1] }, error: null }
    : { data: 1, error: null });
  return d;
};
const applyCalls = () => globalThis.__t.rpcLog.filter((c) => c.name === "apply_report_aggregates").length;

test("reaggregate: successful summaries -> both written, nothing recorded, no button, response unchanged", async () => {
  const db = reaggSetup();
  const r = await reaggregate();
  assert.equal(r.status, 200);
  assert.deepEqual([r.json.success, r.json.applied, r.json.message], [true, true, "The ratings were counted."]);
  assert.equal(db.schoolSummary, "A fake summary."); assert.equal(db.teacherSummary, "A fake summary.");
  assert.equal(db.reportsUpdates.length, 0, "no write to reports when nothing failed");
  assert.equal(showsButton(), false);
  assert.deepEqual(promptsUsed().sort(), ["school", "teacher"], "exactly one OpenAI call per summary");
  assert.equal(applyCalls(), 1);
});

test("reaggregate: SCHOOL summary failure is stored, the button can appear, old school summary kept, teacher unaffected", async () => {
  const db = reaggSetup({ failSchool: "ai" });
  const r = await reaggregate();
  assert.equal(r.status, 200); assert.equal(r.json.success, true, "the count itself succeeded");
  assert.equal(db.report.ai_summary_school_error, "The AI service request failed.");
  assert.equal(db.report.ai_summary_teacher_error, null);
  assert.ok(db.report.ai_summary_failed_at);
  assert.equal(showsButton(), true);
  assert.deepEqual(actions.failedSummaries(row()).map((f) => f.part), ["School"]);
  assert.equal(db.schoolSummary, "OLD_SCHOOL", "existing summary not overwritten");
  assert.equal(db.teacherSummary, "A fake summary.");
});

test("reaggregate: TEACHER summary failure is stored, old teacher summary kept, school unaffected", async () => {
  const db = reaggSetup({ failTeacher: "ai-bad" });
  await reaggregate();
  assert.equal(db.report.ai_summary_teacher_error, "The AI did not return a usable summary.");
  assert.equal(db.report.ai_summary_school_error, null);
  assert.deepEqual(actions.failedSummaries(row()).map((f) => f.part), ["Teacher"]);
  assert.equal(db.teacherSummary, "OLD_TEACHER");
  assert.equal(db.schoolSummary, "A fake summary.");
});

test("reaggregate: both summaries failing (AI + database write) are both stored", async () => {
  const db = reaggSetup({ failSchool: "write", failTeacher: "ai" });
  await reaggregate();
  assert.equal(db.report.ai_summary_school_error, "The database could not read or save the summary.");
  assert.equal(db.report.ai_summary_teacher_error, "The AI service request failed.");
  assert.equal(db.schoolSummary, "OLD_SCHOOL"); assert.equal(db.teacherSummary, "OLD_TEACHER");
});

test("reaggregate: a summary failure never touches aggregation: counted once, no failure event, only the three failure columns written", async () => {
  const db = reaggSetup({ failSchool: "ai", failTeacher: "ai" });
  const r = await reaggregate();
  assert.equal(r.status, 200);
  assert.equal(applyCalls(), 1, "no second aggregation");
  assert.equal(globalThis.__t.rpcLog.filter((c) => c.name === "record_rating_aggregation_failure").length, 0);
  for (const patch of db.reportsUpdates) {
    assert.ok(Object.keys(patch).every((k) => ["ai_summary_school_error", "ai_summary_teacher_error", "ai_summary_failed_at"].includes(k)), JSON.stringify(patch));
  }
  const { ai_summary_school_error, ai_summary_teacher_error, ai_summary_failed_at, ...rest } = db.report;
  const { ai_summary_school_error: a, ai_summary_teacher_error: b, ai_summary_failed_at: c, ...orig } = freshReport(REAGG_REPORT);
  assert.deepEqual(rest, orig, "status, publication, ratings, averages, risk and markers unchanged");
});

test("reaggregate: a failed summary can then be retried with the Retry button without aggregating again", async () => {
  const db = reaggSetup({ failTeacher: "ai" });
  await reaggregate();
  assert.equal(showsButton(), true);
  db.failTeacher = null;
  db.report.rating_aggregated_at = "2026-12-01T00:01:00Z"; // the count is now recorded
  const before = applyCalls();
  const r = await retry();
  assert.equal(r.status, 200);
  assert.equal(db.report.ai_summary_teacher_error, null);
  assert.equal(applyCalls(), before, "retry did not aggregate");
});

test("reaggregate: summaries not due (total 3 / 4) -> nothing generated, nothing recorded", async () => {
  const db = reaggSetup({}, [3, 4]);
  const r = await reaggregate();
  assert.equal(r.status, 200);
  assert.equal(globalThis.__t.openaiCalls.length, 0);
  assert.equal(db.reportsUpdates.length, 0);
});

test("reaggregate: background scheduling failure still answers success and records a failure for the summaries that were due", async () => {
  const db = reaggSetup();
  globalThis.__t.bgScheduleFails = true;
  const r = await reaggregate();
  assert.equal(r.status, 200); assert.equal(r.json.success, true);
  assert.equal(globalThis.__t.openaiCalls.length, 0);
  assert.equal(db.report.ai_summary_school_error, "The summary could not be started after approval.");
  assert.equal(db.report.ai_summary_teacher_error, "The summary could not be started after approval.");
  assert.equal(applyCalls(), 1);
});

test("reaggregate: already counted / not eligible reports run no summaries and record nothing", async () => {
  for (const over of [{ rating_aggregated_at: "2026-12-01T00:01:00Z" }, { status: 1 }, { feedback_only: true }, { rating_version: 1 }]) {
    const db = setup({ report: { ...REAGG_REPORT, ...over } });
    globalThis.__t.realAggregation = true;
    const r = await reaggregate();
    assert.ok([200, 409].includes(r.status), JSON.stringify(over));
    assert.equal(globalThis.__t.openaiCalls.length, 0);
    assert.equal(db.reportsUpdates.length, 0);
    assert.equal(applyCalls(), 0);
  }
});

// ── publish cron: summaries are scheduled once, after publishing/counting ────
process.env.CRON_SECRET = "cron-secret";
const cronRun = async () => {
  const { GET: CRON } = await import("../app/api/cron/publish-reports/route.ts");
  const q = quiet();
  try {
    const res = await CRON(new Request("http://t/api/cron/publish-reports", { headers: { authorization: "Bearer cron-secret" } }));
    const out = { status: res.status, json: await res.json() };
    out.bgBeforeRun = globalThis.__t.bgTasks.map((t) => t.label);
    out.openaiBeforeRun = globalThis.__t.openaiCalls.length;
    for (const t of globalThis.__t.bgTasks.splice(0)) await t.run(); // the after() work
    return out;
  } finally { q.off(); }
};
const DUE = (id, teacher) => ({ id, school_id: 1, teacher_id: teacher, status: 2, feedback_only: false, rating_version: 2, published_at: null, scheduled_publish_at: "2026-12-01T00:00:00Z" });
const cronSetup = ({ due = [], repair = [], totals = [2, 2], publishFails = [] } = {}) => {
  const db = setup({ report: { ai_summary_school_error: null } });
  const base = globalThis.__t.answer;
  globalThis.__t.realAggregation = true;
  globalThis.__t.publishResultFor = (r) => {
    if (publishFails.includes(r.id)) throw new Error("aggregation down");
    return { applied: true, school_total_reports: totals[0], teacher_total_reports: totals[1] };
  };
  globalThis.__t.answer = (q) => {
    if (q.table === "reports") {
      const upd = q.steps.find((s) => s[0] === "update");
      if (upd && "published_at" in upd[1]) return { data: [{ id: eq(q, "id") }], error: null }; // the publish claim
      if (has(q, "lte")) return { data: due, error: null };
      if (!upd && sel(q).startsWith("id, school_id, teacher_id, published_at")) return { data: repair, error: null };
      if (!upd && has(q, "gte") && sel(q) === "id") return { data: null, count: 0, error: null };
    }
    return base(q);
  };
  globalThis.__t.rpc = (name) => (name === "apply_report_aggregates"
    ? { data: { applied: true, school_total_reports: totals[0], teacher_total_reports: totals[1] }, error: null }
    : { data: 1, error: null });
  return db;
};

test("cron: publishes and counts first; ONE background task then summarises every counted report", async () => {
  cronSetup({ due: [DUE(11, 21), DUE(12, 22)] });
  const out = await cronRun();
  assert.equal(out.status, 200);
  assert.equal(out.json.published, 2);
  assert.equal(out.json.failed, 0);
  assert.equal(out.openaiBeforeRun, 0, "no OpenAI call before the response work runs");
  assert.equal(out.bgBeforeRun.length, 1, "a single after-response task, not one per report");
  assert.match(out.bgBeforeRun[0], /batch reports=2/);
  assert.equal(globalThis.__t.publishCalls.length, 2);
  assert.ok(globalThis.__t.publishCalls.every((c) => typeof c.opts?.onApplied === "function"), "publishReport told to defer summaries");
  assert.equal(globalThis.__t.openaiCalls.length, 4, "one call per due summary: 2 reports x (school + teacher), no extras");
  assert.equal(showsButton(), false);
});

test("cron: summaries run one report at a time, in the order the reports were counted", async () => {
  cronSetup({ due: [DUE(11, 21), DUE(12, 22)] });
  await cronRun();
  assert.deepEqual(promptsUsed(), ["school", "teacher", "school", "teacher"]);
});

test("cron: a summary failure is recorded on the report; publishing, counting and the response are unaffected", async () => {
  const db = cronSetup({ due: [DUE(11, 21)] });
  db.failTeacher = "ai";
  const out = await cronRun();
  assert.equal(out.status, 200);
  assert.equal(out.json.published, 1);
  assert.equal(out.json.failed, 0);
  assert.equal(db.report.ai_summary_teacher_error, "The AI service request failed.");
  assert.equal(db.report.ai_summary_school_error, null);
  assert.equal(db.teacherSummary, "OLD_TEACHER", "a failed summary never overwrites the existing one");
  assert.equal(db.schoolSummary, "A fake summary.");
  assert.equal(showsButton(), true);
  assert.equal(globalThis.__t.rpcLog.filter((c) => c.name === "record_rating_aggregation_failure").length, 0, "summary failure is not an aggregation failure");
});

test("cron: when the background task cannot be scheduled, due summaries are recorded as failures and the run still succeeds", async () => {
  const db = cronSetup({ due: [DUE(11, 21)] });
  globalThis.__t.bgScheduleFails = true;
  const out = await cronRun();
  assert.equal(out.status, 200);
  assert.equal(out.json.published, 1);
  assert.equal(globalThis.__t.openaiCalls.length, 0);
  assert.equal(db.report.ai_summary_school_error, "The summary could not be started after approval.");
  assert.equal(db.report.ai_summary_teacher_error, "The summary could not be started after approval.");
  assert.equal(showsButton(), true);
});

test("cron: totals that are not due produce no OpenAI call and no failure", async () => {
  const db = cronSetup({ due: [DUE(11, 21)], totals: [3, 4] });
  const out = await cronRun();
  assert.equal(out.status, 200);
  assert.equal(globalThis.__t.openaiCalls.length, 0);
  assert.equal(db.reportsUpdates.length, 0);
  assert.equal(showsButton(), false);
});

test("cron: a report whose aggregation fails is counted as failed with one failure event and gets no summaries; the others still do", async () => {
  cronSetup({ due: [DUE(11, 21), DUE(12, 22)], publishFails: [11] });
  const out = await cronRun();
  assert.equal(out.status, 200);
  assert.equal(out.json.published, 2, "both were claimed and published");
  assert.equal(out.json.failed, 1);
  assert.equal(globalThis.__t.rpcLog.filter((c) => c.name === "record_rating_aggregation_failure").length, 1);
  assert.match(out.bgBeforeRun[0], /batch reports=1/);
  assert.equal(globalThis.__t.openaiCalls.length, 2, "only the counted report is summarised");
});

test("cron: repaired reports are summarised in the same single batch, not inline", async () => {
  cronSetup({ due: [], repair: [{ id: 31, school_id: 1, teacher_id: 2, published_at: "2026-12-01T00:00:00Z" }] });
  const out = await cronRun();
  assert.equal(out.status, 200);
  assert.equal(out.json.repair.repaired, 1);
  assert.equal(out.openaiBeforeRun, 0);
  assert.equal(out.bgBeforeRun.length, 1);
  assert.equal(globalThis.__t.openaiCalls.length, 2);
});

test("cron: nothing counted -> nothing scheduled", async () => {
  cronSetup({ due: [], repair: [] });
  const out = await cronRun();
  assert.equal(out.status, 200);
  assert.deepEqual(out.bgBeforeRun, []);
  assert.equal(globalThis.__t.openaiCalls.length, 0);
});

test("cron: unauthorised request does nothing", async () => {
  cronSetup({ due: [DUE(11, 21)] });
  const { GET: CRON } = await import("../app/api/cron/publish-reports/route.ts");
  const res = await CRON(new Request("http://t/x", { headers: { authorization: "Bearer wrong" } }));
  assert.equal(res.status, 401);
  assert.equal(globalThis.__t.publishCalls.length, 0);
  assert.equal(globalThis.__t.bgTasks.length, 0);
});

test("cron route: explicit maxDuration, and summaries are scheduled in a finally so an unexpected error can't drop them", () => {
  const src = readFileSync(new URL("../app/api/cron/publish-reports/route.ts", import.meta.url), "utf8");
  assert.match(src, /export const maxDuration = 300;/);
  assert.match(src, /\} finally \{[\s\S]*scheduleSummariesBatch\(countedThisRun\)/);
  assert.doesNotMatch(src, /generateRatingSummaries|runSummariesLogged|after\(/, "no summary work or after() inside the cron itself");
});

test("publishReport: version-2 path defers summaries only when onApplied is given (source wiring; the module can't load under the test loader)", () => {
  const src = readFileSync(new URL("../lib/publishReport.ts", import.meta.url), "utf8");
  assert.match(src, /deferSummaries: !!opts\.onApplied/);
  assert.match(src, /if \(result\.applied\) opts\.onApplied\?\.\(report, result\)/);
  assert.match(src, /publishReport\(\s*report: any,\s*month: any,\s*opts: \{ onApplied\?/);
});

test("repairUnaggregatedReports: with onApplied the summaries are deferred; without it behaviour is unchanged (inline)", async () => {
  const REPAIR = [{ id: 31, school_id: 1, teacher_id: 2, published_at: "2026-12-01T00:00:00Z" }];
  const run = async (opts) => {
    cronSetup({ repair: REPAIR });
    const q = quiet();
    try { return await real.repairUnaggregatedReports(opts); } finally { q.off(); }
  };
  const seen = [];
  const deferred = await run({ onApplied: (r, res) => seen.push([r.id, res.applied]) });
  assert.equal(deferred.repaired, 1);
  assert.deepEqual(seen, [[31, true]]);
  assert.equal(globalThis.__t.openaiCalls.length, 0, "deferred: nothing ran inline");
  const inline = await run(undefined);
  assert.equal(inline.repaired, 1);
  assert.equal(globalThis.__t.openaiCalls.length, 2, "default path still summarises inline, exactly as before");
});
