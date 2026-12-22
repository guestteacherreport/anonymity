// Run with: node --experimental-strip-types --test tests/summary-schedule.test.mjs
//
// AI summary schedule (first summary at the 2nd report, then every 3rd after:
// 2, 5, 8, 11, ...) and strict Teacher / School source separation. The real
// summary and aggregation code runs against a fake database and fake OpenAI.
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

register("./helpers/alias-loader.mjs", import.meta.url);

const rs = await import("../lib/ratingSummaries.ts");
const real = await import("../lib/ratedReportAggregation.ts");
const { REVIEW_QUESTIONS } = await import("../lib/reviewQuestions.ts");
const { dueForSummary, generateRatingSummaries } = rs;

const has = (q, n) => q.steps.some((s) => s[0] === n);
const sel = (q) => q.steps.find((s) => s[0] === "select")?.[1] ?? "";
const eqv = (q, c) => q.steps.find((s) => s[0] === "eq" && s[1] === c)?.[2];

// ── the schedule as a pure function ─────────────────────────────────────────
test("schedule: first summary at 2 (not 1), then 5, 8, 11, 14, ...", () => {
  const due = [];
  for (let n = 0; n <= 40; n++) if (dueForSummary(n)) due.push(n);
  assert.deepEqual(due, [2, 5, 8, 11, 14, 17, 20, 23, 26, 29, 32, 35, 38]);
  assert.equal(dueForSummary(1), false, "report 1: no summary");
  assert.equal(dueForSummary(2), true, "report 2: first summary");
  assert.deepEqual([3, 4].map(dueForSummary), [false, false]);
  assert.equal(dueForSummary(5), true);
  assert.deepEqual([6, 7].map(dueForSummary), [false, false]);
  assert.equal(dueForSummary(8), true);
  assert.equal(rs.SUMMARY_FIRST_AT, 2); assert.equal(rs.SUMMARY_EVERY, 3);
});

test("schedule: the old rule (1, then every 5th: 5, 10, 15) is gone - only 5 survives because 5 = 2 + 3", () => {
  assert.equal(dueForSummary(1), false);
  assert.deepEqual([10, 15, 25].map(dueForSummary), [false, false, false]);
  assert.deepEqual([5, 20].map(dueForSummary), [true, true]);
});

test("schedule: never due for missing, zero, negative, fractional or non-numeric totals", () => {
  for (const v of [null, undefined, 0, -1, -4, 2.5, 5.0001, NaN, Infinity, "2", "5", {}, []]) assert.equal(dueForSummary(v), false, String(v));
});

// ── fake database ───────────────────────────────────────────────────────────
function setup(rows) {
  const state = { school: "OLD_SCHOOL", teacher: "OLD_TEACHER", writes: [] };
  globalThis.__t = {
    log: [], openaiCalls: [], publishCalls: [], aggregateCalls: [], bgTasks: [], summaryCalls: [], rpcLog: [],
    realSummaries: true, state,
    rpc: () => ({ data: { applied: true, school_total_reports: 1, teacher_total_reports: 1 }, error: null }),
    answer(q) {
      if (q.table === "reports") return { data: rows, error: null };
      if (q.table === "schools") {
        if (has(q, "update")) { state.school = q.steps.find((s) => s[0] === "update")[1].ai_summary; state.writes.push("school"); return { data: [{ id: 1 }], error: null }; }
        return { data: { ai_summary: state.school }, error: null };
      }
      if (has(q, "update")) { state.teacher = q.steps.find((s) => s[0] === "update")[1].ai_summary; state.writes.push("teacher"); return { data: [{ id: 2 }], error: null }; }
      return { data: { ai_summary: state.teacher, high_risk_reports: 0, rating_avg: "3.20", risk: "Medium", rating_review_count: 4 }, error: null };
    },
  };
  return state;
}
const quiet = async (fn) => { const e = console.error, i = console.info; console.error = () => {}; console.info = () => {}; try { return await fn(); } finally { console.error = e; console.info = i; } };
const kind = (c) => (c.input.includes("school feedback") ? "school" : "teacher");
const calls = () => globalThis.__t.openaiCalls.map(kind);

const ROW = {
  feedback: "SHARED_FEEDBACK_TEXT", school_comment: "SCHOOL_COMMENT_TEXT", teacher_comment: "TEACHER_COMMENT_TEXT",
  status: 2, feedback_only: false, published_at: "2026-12-01T00:00:00Z", rating_version: 2,
  rating_classroom_behavior: 1, rating_lesson_preparedness: 1, rating_classroom_management: 1, rating_classroom_tidiness: 1, rating_student_engagement: 1,
  rating_staff_friendliness: 5, rating_school_cleanliness: 5, rating_support_level: 5, rating_school_leadership: 5, rating_welcoming_school_environment: 5,
};

// ── schedule, applied per summary ───────────────────────────────────────────
test("report 1 -> nothing is queried or generated; report 2 -> both first summaries; 3 and 4 -> nothing", async () => {
  setup([ROW]);
  for (const [n, expected] of [[1, []], [2, ["school", "teacher"]], [3, []], [4, []], [5, ["school", "teacher"]], [6, []], [7, []], [8, ["school", "teacher"]]]) {
    globalThis.__t.openaiCalls.length = 0; globalThis.__t.log.length = 0;
    await generateRatingSummaries({ schoolId: 1, teacherId: 2, schoolTotalReports: n, teacherTotalReports: n });
    assert.deepEqual(calls(), expected, `report ${n}`);
    if (expected.length === 0) assert.equal(globalThis.__t.log.length, 0, "not due -> not even a query");
  }
});

test("teacher and school follow their OWN counts (they can differ)", async () => {
  setup([ROW]);
  const run = async (school, teacher) => {
    globalThis.__t.openaiCalls.length = 0;
    await generateRatingSummaries({ schoolId: 1, teacherId: 2, schoolTotalReports: school, teacherTotalReports: teacher });
    return calls();
  };
  assert.deepEqual(await run(8, 3), ["school"], "school due at 8, teacher not due at 3");
  assert.deepEqual(await run(3, 5), ["teacher"], "teacher due at 5, school not due at 3");
  assert.deepEqual(await run(2, 1), ["school"], "school's first summary, teacher still at 1");
  assert.deepEqual(await run(1, 2), ["teacher"]);
  assert.deepEqual(await run(4, 7), []);
  assert.deepEqual(await run(11, 11), ["school", "teacher"]);
});

test("an approval sequence with a school that already has reports: each summary refreshes on its own schedule", async () => {
  setup([ROW]);
  const log = [];
  for (let t = 1; t <= 9; t++) {           // teacher gets report t; the school already had 2 others
    globalThis.__t.openaiCalls.length = 0;
    await generateRatingSummaries({ schoolId: 1, teacherId: 2, schoolTotalReports: t + 2, teacherTotalReports: t });
    log.push([t, ...calls()].join(":"));
  }
  // school totals are t+2: due at 5 (t=3), 8 (t=6), 11 (t=9); teacher due at t=2, 5, 8
  assert.deepEqual(log, ["1", "2:teacher", "3:school", "4", "5:teacher", "6:school", "7", "8:teacher", "9:school"]);
});

// ── through the real aggregation module ─────────────────────────────────────
const REF = { id: 5, school_id: 1, teacher_id: 2 };

test("aggregation: total 1 schedules no summary work output; total 2 does (and runs only after counting)", async () => {
  for (const [total, expectCalls] of [[1, 0], [2, 2], [3, 0]]) {
    setup([ROW]);
    globalThis.__t.rpc = () => ({ data: { applied: true, school_total_reports: total, teacher_total_reports: total }, error: null });
    await quiet(async () => {
      await real.aggregateWithOneRetry(REF, "2026-12-01", { deferSummaries: true });
      for (const t of globalThis.__t.bgTasks) await t.run();
    });
    assert.equal(globalThis.__t.openaiCalls.length, expectCalls, `total ${total}`);
    assert.equal(globalThis.__t.rpcLog.filter((c) => c.name === "apply_report_aggregates").length, 1);
  }
});

test("no duplicate generation: a repeated approval (applied:false) never regenerates, even when the totals are due", async () => {
  setup([ROW]);
  let n = 0;
  globalThis.__t.rpc = () => (++n === 1
    ? { data: { applied: true, school_total_reports: 2, teacher_total_reports: 2 }, error: null }
    : { data: { applied: false, school_total_reports: 2, teacher_total_reports: 2 }, error: null });
  await quiet(async () => {
    for (let i = 0; i < 3; i++) {
      await real.aggregateWithOneRetry(REF, "2026-12-01", { deferSummaries: true });
      for (const t of globalThis.__t.bgTasks.splice(0)) await t.run();
    }
  });
  assert.equal(globalThis.__t.openaiCalls.length, 2, "one school + one teacher call in total, not 6");
});

test("retry (force) ignores the schedule: a failed summary can be regenerated at any total, without aggregation", async () => {
  setup([ROW]);
  const out = await quiet(() => generateRatingSummaries({ schoolId: 1, teacherId: 2, schoolTotalReports: 3, teacherTotalReports: 4, force: true }));
  assert.deepEqual([out.school.status, out.teacher.status], ["written", "written"]);
  assert.equal(globalThis.__t.rpcLog.length, 0, "no aggregation call");
  const notForced = await quiet(() => generateRatingSummaries({ schoolId: 1, teacherId: 2, schoolTotalReports: 3, teacherTotalReports: 4 }));
  assert.deepEqual([notForced.school.status, notForced.teacher.status], ["skipped", "skipped"]);
});

// ── strict source separation ────────────────────────────────────────────────
const TEACHER_LABELS = REVIEW_QUESTIONS.filter((q) => q.section === "teacher").map((q) => q.label);
const SCHOOL_LABELS = REVIEW_QUESTIONS.filter((q) => q.section === "school").map((q) => q.label);
const SCHOOL_COLS = REVIEW_QUESTIONS.filter((q) => q.section === "school").map((q) => q.column);
const TEACHER_COLS = REVIEW_QUESTIONS.filter((q) => q.section === "teacher").map((q) => q.column);

test("separation: the school summary prompt has ONLY school answers + feedback + school comment", async () => {
  setup([ROW]);
  await quiet(() => generateRatingSummaries({ schoolId: 1, teacherId: 2, schoolTotalReports: 2, teacherTotalReports: 2 }));
  const school = globalThis.__t.openaiCalls.find((c) => kind(c) === "school").input;
  for (const l of SCHOOL_LABELS) assert.ok(school.includes(`${l} 5`), `school answer ${l}`);
  assert.match(school, /SHARED_FEEDBACK_TEXT/);
  assert.match(school, /SCHOOL_COMMENT_TEXT/);
  assert.doesNotMatch(school, /TEACHER_COMMENT_TEXT/);
  for (const l of TEACHER_LABELS) assert.ok(!school.includes(l), `no teacher answer label: ${l}`);
  assert.doesNotMatch(school, /Teacher Rating answers|Teacher answers|Overall Teacher Rating|Overall Risk Level/);
});

test("separation: the teacher summary prompt has ONLY teacher answers + feedback + teacher comment", async () => {
  setup([ROW]);
  await quiet(() => generateRatingSummaries({ schoolId: 1, teacherId: 2, schoolTotalReports: 2, teacherTotalReports: 2 }));
  const teacher = globalThis.__t.openaiCalls.find((c) => kind(c) === "teacher").input;
  for (const l of TEACHER_LABELS) assert.ok(teacher.includes(`${l} 1`), `teacher answer ${l}`);
  assert.match(teacher, /SHARED_FEEDBACK_TEXT/);
  assert.match(teacher, /TEACHER_COMMENT_TEXT/);
  assert.doesNotMatch(teacher, /SCHOOL_COMMENT_TEXT/);
  for (const l of SCHOOL_LABELS) assert.ok(!teacher.includes(l), `no school answer label: ${l}`);
  assert.doesNotMatch(teacher, /School Rating answers|School answers/);
});

test("separation: each summary's database query selects only its own section's columns", async () => {
  setup([ROW]);
  await quiet(() => generateRatingSummaries({ schoolId: 1, teacherId: 2, schoolTotalReports: 2, teacherTotalReports: 2 }));
  const reportQueries = globalThis.__t.log.filter((q) => q.table === "reports");
  assert.equal(reportQueries.length, 2);
  const forSchool = reportQueries.find((q) => eqv(q, "school_id") !== undefined);
  const forTeacher = reportQueries.find((q) => eqv(q, "teacher_id") !== undefined);
  const s = sel(forSchool), t = sel(forTeacher);
  for (const c of SCHOOL_COLS) assert.ok(s.includes(c), `school query has ${c}`);
  for (const c of TEACHER_COLS) assert.ok(!s.includes(c), `school query must not select ${c}`);
  assert.ok(!s.includes("teacher_comment"), "school query must not select teacher_comment");
  for (const c of TEACHER_COLS) assert.ok(t.includes(c), `teacher query has ${c}`);
  for (const c of SCHOOL_COLS) assert.ok(!t.includes(c), `teacher query must not select ${c}`);
  assert.ok(!t.includes("school_comment"), "teacher query must not select school_comment");
  // both still use the same source set rules
  for (const q of [forSchool, forTeacher]) {
    assert.deepEqual(q.steps.filter((x) => x[0] === "limit").map((x) => x[1]), [10], "latest 10");
    assert.ok(q.steps.some((x) => x[0] === "eq" && x[1] === "feedback_only" && x[2] === false));
    assert.ok(q.steps.some((x) => x[0] === "eq" && x[1] === "status" && x[2] === 2));
  }
});

test("separation: legacy (older-format) rows add no answers to either summary; feedback-only rows never reach them", async () => {
  const legacy = { ...ROW, rating_version: 1, feedback: "LEGACY_TEXT" };
  setup([legacy]);
  await quiet(() => generateRatingSummaries({ schoolId: 1, teacherId: 2, schoolTotalReports: 2, teacherTotalReports: 2 }));
  for (const c of globalThis.__t.openaiCalls) {
    assert.match(c.input, /LEGACY_TEXT/);
    assert.doesNotMatch(c.input, /answers \(1-5 stars each\)/, "no invented answers for an old-format report");
  }
  // feedback-only rows are filtered in the query itself (feedback_only = false)
  for (const q of globalThis.__t.log.filter((x) => x.table === "reports")) {
    assert.ok(q.steps.some((x) => x[0] === "eq" && x[1] === "feedback_only" && x[2] === false));
  }
});
