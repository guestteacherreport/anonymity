// POST /api/reports/[id]/link-teacher and the per-year summaries, against the
// fake client. No database, network or OpenAI.
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

register("./helpers/alias-loader.mjs", import.meta.url);

const { POST } = await import("../app/api/reports/[id]/link-teacher/route.ts");
const { generateYearSummaries } = await import("../lib/ratingSummaries.ts");

const ok = (data) => ({ data, error: null });
const has = (q, name) => q.steps.some((s) => s[0] === name);
const setup = (extra = {}) => {
  globalThis.__t = { log: [], rpcLog: [], openaiCalls: [], summaryCalls: [], answer: () => ok(null), useRealAuth: true, session: { user: { id: "1", role: "admin" } }, ...extra };
  return globalThis.__t;
};
const call = async (body, id = "7") => {
  const res = await POST({ json: async () => body }, { params: Promise.resolve({ id }) });
  return { status: res.status, body: await res.json() };
};

test("link teacher: bad input never reaches the database", async () => {
  const T = setup({ rpc: () => ok({}) });
  assert.equal((await call({}, "7")).status, 400);
  assert.equal((await call({ teacherId: 3 }, "x")).status, 400);
  assert.equal(T.rpcLog.length, 0);
});

test("link teacher: database refusals become readable answers", async () => {
  for (const [code, status] of [["GTL00", 404], ["GTL01", 409], ["GTL02", 409], ["GTL03", 404], ["GTL04", 400], ["PGRST202", 503], ["XX000", 500]]) {
    setup({ rpc: () => ({ data: null, error: { code, message: "internal detail" } }) });
    const res = await call({ teacherId: 3 });
    assert.equal(res.status, status, code);
    assert.doesNotMatch(res.body.message, /internal detail/);
  }
});

test("link teacher: a counted review refreshes only the teacher's summary", async () => {
  const T = setup({ realAggregation: true, bgTasks: [], rpc: () => ok({ linked: true, counted: true, teacher_total_reports: 5 }) });
  const res = await call({ teacherId: 3, note: "  timesheet  " });
  assert.equal(res.status, 200);
  assert.equal(res.body.counted, true);
  assert.equal(T.rpcLog[0].args.p_note, "timesheet");
  for (const task of T.bgTasks) await task.run();
  assert.equal(T.summaryCalls.length, 1);
  assert.equal(T.summaryCalls[0].schoolId, null);
  assert.equal(T.summaryCalls[0].teacherId, 3);
  assert.equal(T.summaryCalls[0].teacherTotalReports, 5);
});

test("year summaries: nothing happens for a report without a school year", async () => {
  const T = setup({ answer: () => ok({ school_id: 1, teacher_id: 2, school_year_id: null }) });
  await generateYearSummaries(7);
  assert.equal(T.log.length, 1);
  assert.equal(T.openaiCalls.length, 0);
});

test("year summaries: built from that year's reports and saved on that year's row", async () => {
  const report = { feedback: "YEAR_TEXT", rating_version: 2 };
  const T = setup({
    answer: (q) => {
      if (q.table === "reports") return has(q, "maybeSingle") ? ok({ school_id: 1, teacher_id: 2, school_year_id: 9 }) : ok([report]);
      if (has(q, "update")) return ok([{ school_id: 1, teacher_id: 2 }]);
      return ok({ total_reports: 2, ai_summary: null });
    },
  });
  await generateYearSummaries(7);
  assert.equal(T.openaiCalls.length, 2);
  for (const q of T.log.filter((x) => x.table === "reports" && !has(x, "maybeSingle"))) {
    assert.ok(q.steps.some((s) => s[0] === "eq" && s[1] === "school_year_id" && s[2] === 9));
  }
  const written = T.log.filter((q) => has(q, "update")).map((q) => q.table);
  assert.deepEqual(written, ["school_year_stats", "teacher_year_stats"]);
  assert.ok(!T.log.some((q) => q.table === "schools" || q.table === "teachers"), "lifetime rows untouched");
});

test("link teacher: admins only", async () => {
  for (const [session, status] of [[null, 401], [{ user: { id: "2", role: "guest_teacher" } }, 403]]) {
    const T = setup({ session, rpc: () => ok({}) });
    assert.equal((await call({ teacherId: 3 })).status, status);
    assert.equal(T.rpcLog.length, 0);
  }
});
