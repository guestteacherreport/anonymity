// Run with: node --experimental-strip-types --test tests/summary-outcomes.test.mjs
//
// AI summary outcomes: written / skipped / failed for the school and teacher
// summaries, the recovery endpoint's truthful responses, and background
// generation. The REAL ratingSummaries, aggregation module and regenerate route
// run against a fake Supabase (including returned { error } values) and a fake
// OpenAI. No database, network or Production data is touched.
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

register("./helpers/alias-loader.mjs", import.meta.url);

const { generateRatingSummaries } = await import("../lib/ratingSummaries.ts");
const { POST } = await import("../app/api/reports/[id]/regenerate-summaries/route.ts");
const real = await import("../lib/ratedReportAggregation.ts");

const has = (q, n) => q.steps.some((s) => s[0] === n);
const sel = (q) => q.steps.find((s) => s[0] === "select")?.[1] ?? "";
const eqCols = (q) => q.steps.filter((s) => s[0] === "eq").map((s) => s[1]);

const PUBLISHED = { feedback: "GOOD_TEXT", school_comment: null, teacher_comment: null, status: 2, feedback_only: false, published_at: "2026-12-01T00:00:00Z" };

// opts: reports (rows or []), fail: { schoolReports, teacherReports, schoolRead, teacherRead, schoolWrite, teacherWrite },
//       eligible (regenerate route report row)
function setup(opts = {}) {
  const state = { school: "OLD_SCHOOL", teacher: "OLD_TEACHER", writes: [], eligibleWrites: 0 };
  const fail = opts.fail ?? {};
  const err = (m) => ({ data: null, error: { message: m } });
  globalThis.__t = {
    log: [], openaiCalls: [], publishCalls: [], aggregateCalls: [], bgTasks: [], summaryCalls: [], rpcLog: [],
    realSummaries: true, state,
    rpc: () => ({ data: { applied: true, school_total_reports: 2, teacher_total_reports: 2 }, error: null }),
    openaiReply: opts.openaiReply,
    answer(q) {
      const cols = eqCols(q);
      if (q.table === "reports") {
        if (has(q, "maybeSingle")) return { data: opts.eligible ?? ELIGIBLE, error: null }; // the route's own lookup
        if (cols.includes("school_id")) return fail.schoolReports ? err("reports read down (school)") : { data: opts.reports ?? [PUBLISHED], error: null };
        if (cols.includes("teacher_id")) return fail.teacherReports ? err("reports read down (teacher)") : { data: opts.reports ?? [PUBLISHED], error: null };
      }
      if (q.table === "schools") {
        if (has(q, "update")) {
          if (fail.schoolWrite) return err("school write rejected");
          if (fail.schoolZeroRows) return { data: [], error: null }; // matched no row: nothing saved
          if (fail.schoolManyRows) return { data: [{ id: 1 }, { id: 9 }], error: null };
          state.school = q.steps.find((s) => s[0] === "update")[1].ai_summary; state.writes.push("school");
          return { data: [{ id: 1 }], error: null };
        }
        return fail.schoolRead ? err("school read down") : { data: { ai_summary: state.school }, error: null };
      }
      if (q.table === "teachers") {
        if (has(q, "update")) {
          if (fail.teacherWrite) return err("teacher write rejected");
          if (fail.teacherZeroRows) return { data: [], error: null };
          if (fail.teacherManyRows) return { data: [{ id: 2 }, { id: 9 }], error: null };
          state.teacher = q.steps.find((s) => s[0] === "update")[1].ai_summary; state.writes.push("teacher");
          return { data: [{ id: 2 }], error: null };
        }
        if (sel(q) === "total_reports") return { data: { total_reports: 7 }, error: null };
        return fail.teacherRead ? err("teacher read down") : { data: { ai_summary: state.teacher, high_risk_reports: 0 }, error: null };
      }
      throw new Error("unexpected query " + q.table);
    },
  };
  return state;
}
const ELIGIBLE = { id: 5, school_id: 1, teacher_id: 2, status: 2, published_at: "2026-12-01T00:00:00Z", feedback_only: false, rating_version: 2, rating_aggregated_at: "2026-12-01T00:00:00Z" };
const INPUT = { schoolId: 1, teacherId: 2, schoolTotalReports: 2, teacherTotalReports: 2, reportId: 5 };
const capture = () => {
  const lines = []; const e = console.error, i = console.info;
  console.error = (...a) => lines.push(["error", a.join(" ")]);
  console.info = (...a) => lines.push(["info", a.join(" ")]);
  return { lines, restore() { console.error = e; console.info = i; } };
};
const run = async (input = INPUT) => { const c = capture(); try { return { out: await generateRatingSummaries(input), lines: c.lines }; } finally { c.restore(); } };
const status = (o) => [o.school.status, o.teacher.status];
// Reply only for one of the two prompts.
const replyFor = (part, reply) => (args) => (args.input.includes(part === "school" ? "school feedback" : "teacher risk summary") ? reply : undefined);

// ── generateRatingSummaries outcomes ────────────────────────────────────────
test("both summaries written -> written/written and both saved", async () => {
  const st = setup();
  const { out, lines } = await run();
  assert.deepEqual(status(out), ["written", "written"]);
  assert.deepEqual(st.writes.sort(), ["school", "teacher"]);
  assert.equal(st.school, "A fake summary.");
  assert.equal(lines.filter(([l]) => l === "error").length, 0);
});

test("school succeeds, teacher fails (AI error) -> reported separately, teacher summary untouched, failure logged", async () => {
  const st = setup({ openaiReply: replyFor("teacher", new Error("openai 500")) });
  const { out, lines } = await run();
  assert.deepEqual(status(out), ["written", "failed"]);
  assert.equal(st.teacher, "OLD_TEACHER");
  assert.ok(lines.some(([l, m]) => l === "error" && /\[AI_SUMMARY_FAILED\] report=5 school=1 teacher=2 part=teacher reason=openai 500/.test(m)));
});

test("teacher succeeds, school fails -> reported separately, school summary untouched", async () => {
  const st = setup({ openaiReply: replyFor("school", new Error("openai 500")) });
  const { out, lines } = await run();
  assert.deepEqual(status(out), ["failed", "written"]);
  assert.equal(st.school, "OLD_SCHOOL");
  assert.ok(lines.some(([, m]) => /part=school reason=openai 500/.test(m)));
});

test("both legitimately skipped (no usable feedback) -> skipped/skipped, nothing written, logged as SKIPPED not FAILED", async () => {
  const st = setup({ reports: [{ ...PUBLISHED, feedback: null }] });
  const { out, lines } = await run();
  assert.deepEqual(status(out), ["skipped", "skipped"]);
  assert.match(out.school.reason, /no published feedback/);
  assert.equal(st.writes.length, 0);
  assert.equal(lines.filter(([, m]) => /AI_SUMMARY_FAILED/.test(m)).length, 0);
  assert.equal(lines.filter(([, m]) => /AI_SUMMARY_SKIPPED/.test(m)).length, 2);
});

test("not due (cadence) -> skipped quietly, no OpenAI call, schedule 2, 5, 8, ...", async () => {
  const st = setup();
  const { out } = await run({ ...INPUT, schoolTotalReports: 4, teacherTotalReports: 6 });
  assert.deepEqual(status(out), ["skipped", "skipped"]);
  assert.equal(globalThis.__t.openaiCalls.length, 0);
  for (const [n, due] of [[1, false], [2, true], [3, false], [4, false], [5, true], [6, false], [8, true], [10, false], [11, true]]) {
    setup();
    const r = await generateRatingSummaries({ ...INPUT, schoolTotalReports: n, teacherTotalReports: n });
    assert.equal(r.school.status === "written", due, `total ${n}`);
  }
});

test("empty / invalid / non-text AI output -> failed, existing summaries kept", async () => {
  for (const reply of ['{"summary": "cut off', JSON.stringify({ summary: "  " }), JSON.stringify({ summary: 7 }), JSON.stringify({}), "", "plain text, no json"]) {
    const st = setup({ openaiReply: () => reply });
    const { out } = await run();
    assert.deepEqual(status(out), ["failed", "failed"], reply);
    assert.equal(st.school, "OLD_SCHOOL"); assert.equal(st.teacher, "OLD_TEACHER");
    assert.equal(st.writes.length, 0);
  }
});

test("AI refusal -> failed with a reason, nothing saved", async () => {
  const st = setup({ openaiReply: () => "I'm sorry, I can't help with that." });
  const { out } = await run();
  assert.deepEqual(status(out), ["failed", "failed"]);
  assert.match(out.school.reason, /not valid JSON/);
  assert.equal(st.writes.length, 0);
});

test("database READ failures (reports and the school/teacher row) -> failed, no OpenAI call, no write", async () => {
  for (const [fail, who] of [
    [{ schoolReports: true }, "school"], [{ teacherReports: true }, "teacher"],
    [{ schoolRead: true }, "school"], [{ teacherRead: true }, "teacher"],
  ]) {
    const st = setup({ fail });
    const { out, lines } = await run();
    assert.equal(out[who].status, "failed", JSON.stringify(fail));
    assert.match(out[who].reason, /down/);
    assert.equal(st[who], who === "school" ? "OLD_SCHOOL" : "OLD_TEACHER");
    assert.ok(lines.some(([, m]) => new RegExp(`part=${who} reason=.*down`).test(m)));
    const other = who === "school" ? "teacher" : "school";
    assert.equal(out[other].status, "written", "the other summary is independent");
  }
});

test("database WRITE failures returned as { error } -> failed (not success), old summary kept, reason logged", async () => {
  for (const [fail, who] of [[{ schoolWrite: true }, "school"], [{ teacherWrite: true }, "teacher"]]) {
    const st = setup({ fail });
    const { out, lines } = await run();
    assert.equal(out[who].status, "failed");
    assert.match(out[who].reason, /write rejected/);
    assert.equal(st[who], who === "school" ? "OLD_SCHOOL" : "OLD_TEACHER");
    assert.ok(lines.some(([, m]) => new RegExp(`\\[AI_SUMMARY_FAILED\\] report=5 .* part=${who} reason=.*write rejected`).test(m)));
  }
});

test("zero-row update (row matched nothing) -> failed, never 'written', other summary unaffected", async () => {
  for (const [fail, who, other] of [[{ schoolZeroRows: true }, "school", "teacher"], [{ teacherZeroRows: true }, "teacher", "school"]]) {
    const st = setup({ fail });
    const { out, lines } = await run();
    assert.equal(out[who].status, "failed");
    assert.match(out[who].reason, /0 rows updated, expected 1/);
    assert.equal(out[other].status, "written");
    assert.equal(st[who], who === "school" ? "OLD_SCHOOL" : "OLD_TEACHER");
    assert.ok(lines.some(([l, m]) => l === "error" && new RegExp(`\\[AI_SUMMARY_FAILED\\] report=5 .* part=${who} reason=.*0 rows`).test(m)));
  }
});

test("update affecting more than one row is also failed (exactly the intended row is required)", async () => {
  for (const [fail, who] of [[{ schoolManyRows: true }, "school"], [{ teacherManyRows: true }, "teacher"]]) {
    setup({ fail });
    const { out } = await run();
    assert.equal(out[who].status, "failed");
    assert.match(out[who].reason, /2 rows updated, expected 1/);
  }
});

test("the summary update is scoped to the one id and asks for the updated rows back (.select('id'))", async () => {
  setup();
  await run();
  const writes = globalThis.__t.log.filter((q) => has(q, "update"));
  assert.equal(writes.length, 2);
  for (const w of writes) {
    assert.deepEqual(w.steps.filter((s) => s[0] === "eq").map((s) => s.slice(1)), [["id", w.table === "schools" ? 1 : 2]]);
    assert.deepEqual(w.steps.filter((s) => s[0] === "select").map((s) => s.slice(1)), [["id"]]);
    assert.deepEqual(Object.keys(w.steps.find((s) => s[0] === "update")[1]), ["ai_summary"]);
  }
});

test("generateRatingSummaries never throws, even if the database client throws", async () => {
  setup();
  globalThis.__t.answer = () => { throw new Error("client exploded"); };
  const { out } = await run();
  assert.deepEqual(status(out), ["failed", "failed"]);
});

// ── recovery endpoint (its retry behaviour is tested in summary-retry.test.mjs) ───────────────────────────────────────────────────────
const call = async (id = "5") => {
  const c = capture();
  try {
    const res = await POST(new Request("http://t/x", { method: "POST" }), { params: Promise.resolve({ id }) });
    return { status: res.status, json: await res.json() };
  } finally { c.restore(); }
};

test("regenerate: guards kept - admin check, not-eligible 409, bad id 400, never writes anything but ai_summary", async () => {
  setup();
  globalThis.__t.adminDenied = Response.json({ error: "Forbidden" }, { status: 403 });
  assert.equal((await call()).status, 403);
  assert.equal(globalThis.__t.log.length, 0, "denied before any query");

  for (const over of [{ status: 1 }, { rating_aggregated_at: null }, { published_at: null }, { feedback_only: true }, { rating_version: 1 }]) {
    const st = setup({ eligible: { ...ELIGIBLE, ...over } });
    assert.equal((await call()).status, 409, JSON.stringify(over));
    assert.equal(st.writes.length, 0);
    assert.equal(globalThis.__t.openaiCalls.length, 0);
  }
  setup();
  assert.equal((await call("abc")).status, 400);

  setup();
  await call();
  const writes = globalThis.__t.log.filter((q) => has(q, "update"));
  for (const w of writes) {
    assert.ok(["schools", "teachers"].includes(w.table));
    assert.deepEqual(Object.keys(w.steps.find((s) => s[0] === "update")[1]), ["ai_summary"]);
  }
  assert.equal(globalThis.__t.rpcLog.length, 0, "never touches aggregation");
});

// ── background generation ───────────────────────────────────────────────────
const REPORT = { id: 5, school_id: 1, teacher_id: 2 };

test("background: summary failures are logged (reason + ids + duration) and aggregation is NOT run again", async () => {
  const st = setup({ openaiReply: () => new Error("openai down") });
  const c = capture();
  const r = await real.aggregateWithOneRetry(REPORT, "2026-12-01", { deferSummaries: true });
  assert.equal(r.ok, true);
  assert.equal(globalThis.__t.bgTasks.length, 1);
  await globalThis.__t.bgTasks[0].run();
  c.restore();
  assert.equal(globalThis.__t.rpcLog.filter((x) => x.name === "apply_report_aggregates").length, 1, "counted once, not again");
  assert.equal(globalThis.__t.rpcLog.filter((x) => x.name === "record_rating_aggregation_failure").length, 0);
  assert.ok(c.lines.some(([, m]) => /\[AI_SUMMARY_FAILED\] report=5 school=1 teacher=2 part=school reason=openai down/.test(m)));
  assert.ok(c.lines.some(([, m]) => /\[AI_SUMMARY_DONE\] report=5 .* durationMs=\d+ school=failed teacher=failed/.test(m)));
  assert.equal(st.writes.length, 0);
});

test("background: database write failure is logged as a failure, not success", async () => {
  setup({ fail: { teacherWrite: true } });
  const c = capture();
  await real.aggregateWithOneRetry(REPORT, "2026-12-01", { deferSummaries: true });
  await globalThis.__t.bgTasks[0].run();
  c.restore();
  assert.ok(c.lines.some(([l, m]) => l === "error" && /part=teacher reason=.*write rejected/.test(m)));
  assert.ok(c.lines.some(([l, m]) => l === "error" && /AI_SUMMARY_DONE.* school=written teacher=failed/.test(m)));
});

test("background: legitimate skips are logged separately (info, SKIPPED) and are not errors", async () => {
  setup({ reports: [{ ...PUBLISHED, feedback: null }] });
  const c = capture();
  await real.aggregateWithOneRetry(REPORT, "2026-12-01", { deferSummaries: true });
  await globalThis.__t.bgTasks[0].run();
  c.restore();
  assert.equal(c.lines.filter(([l]) => l === "error").length, 0);
  assert.ok(c.lines.some(([l, m]) => l === "info" && /AI_SUMMARY_SKIPPED.*part=school/.test(m)));
  assert.ok(c.lines.some(([l, m]) => l === "info" && /AI_SUMMARY_DONE.* school=skipped teacher=skipped/.test(m)));
});

test("background: success logs duration and written/written at info level", async () => {
  setup();
  const c = capture();
  await real.aggregateWithOneRetry(REPORT, "2026-12-01", { deferSummaries: true });
  await globalThis.__t.bgTasks[0].run();
  c.restore();
  assert.ok(c.lines.some(([l, m]) => l === "info" && /AI_SUMMARY_DONE\] report=5 school=1 teacher=2 durationMs=\d+ school=written teacher=written/.test(m)));
});
