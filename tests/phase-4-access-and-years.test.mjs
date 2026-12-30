// Milestone 2 Phase 4, against the fake client: which school year a profile shows, the
// link correction route and the checked summary save.
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

register("./helpers/alias-loader.mjs", import.meta.url);

const profile = (await import("../app/api/view-school/[id]/route.ts")).GET;
const schoolReports = (await import("../app/api/view-school/[id]/reports/route.ts")).GET;
const { PATCH, GET: history } = await import("../app/api/reports/[id]/teacher-link/route.ts");

const ok = (data, extra = {}) => ({ data, error: null, ...extra });
const down = { data: null, error: { code: "XX000", message: "down" } };
const has = (q, name, ...args) => q.steps.some((s) => s[0] === name && args.every((a, i) => s[i + 1] === a));
const setup = (extra = {}) => {
  globalThis.__t = {
    log: [], rpcLog: [], openaiCalls: [], summaryCalls: [], bgTasks: [], useRealAuth: true,
    session: { user: { id: "1", role: "admin" } }, answer: () => ok(null), ...extra,
  };
  return globalThis.__t;
};
const guest = { user: { id: "5", role: "guest_teacher" } };
const get = async (handler, url, id = "3") => {
  const req = { url, nextUrl: new URL(url) };
  const res = await handler(req, { params: Promise.resolve({ id }) });
  return { status: res.status, body: await res.json() };
};

const YEARS = [
  { id: 20, start_year: 2027, label: "2027-2028", is_current: false },
  { id: 10, start_year: 2026, label: "2026-2027", is_current: true },
];
const LIFETIME = {
  id: 3, school_name: "S", rating_avg: 4.5, rating_review_count: 40, school_yes: 30, school_no: 10, school_maybe: 0,
  teacher_yes: 1, teacher_no: 0, teacher_maybe: 0,
};
const yearDb = (stats, years = YEARS) => (q) => {
  if (q.table === "schools") return ok({ ...LIFETIME });
  if (q.table === "school_years") return ok(years);
  if (q.table === "school_year_stats") return ok(stats);
  return ok([], { count: 2 });
};
const yearFilters = (T) =>
  T.log.filter((q) => q.table === "reports").map((q) => q.steps.find((s) => s[0] === "eq" && s[1] === "school_year_id")?.[2]);

test("school profile: the current year by default, with that year's figures", async () => {
  const T = setup({
    session: null,
    answer: yearDb({ rating_avg: 3, rating_review_count: 2, school_yes: 1, school_no: 1, school_maybe: 0, teacher_yes: 2, teacher_no: 0, teacher_maybe: 0 }),
  });
  const { body } = await get(profile, "http://x/api/view-school/3");
  assert.equal(body.selected_year, "2026");
  // Signed out: only the current year is offered.
  assert.deepEqual([body.school_years.length, body.can_view_past_years], [1, false]);
  assert.equal(body.school.rating_avg, 3);
  assert.equal(body.school.return_to_school_yes_percentage, 50);
  assert.deepEqual(yearFilters(T), [10, 10, 10, 10]);
});

test("school profile: a year without activity is clean; 'all' keeps the lifetime figures", async () => {
  setup({ answer: yearDb(null) });
  const clean = (await get(profile, "http://x/api/view-school/3?year=2027")).body;
  assert.equal(clean.selected_year, "2027");
  assert.equal(clean.school.rating_avg, null);
  assert.equal(clean.school.rating_review_count, 0);
  assert.equal(clean.school.return_to_school_yes_percentage, 0);

  const T = setup({ answer: yearDb(null) });
  const all = (await get(profile, "http://x/api/view-school/3?year=all")).body;
  assert.equal(all.selected_year, "all");
  assert.equal(all.school.rating_avg, 4.5);
  assert.deepEqual(yearFilters(T), [undefined, undefined, undefined, undefined]);
  assert.ok(!T.log.some((q) => q.table === "school_year_stats"));
});

test("school profile: before set-up nothing changes; reports follow the selected year", async () => {
  for (const years of [[], [{ id: 20, start_year: 2027, is_current: false }]]) {
    const T = setup({ answer: yearDb(null, years) });
    const { body } = await get(profile, "http://x/api/view-school/3?year=2027");
    assert.deepEqual([body.selected_year, body.school_years, body.school.rating_avg], ["all", [], 4.5]);
    assert.deepEqual(yearFilters(T), [undefined, undefined, undefined, undefined]);
  }
  for (const [query, expected] of [["", 10], ["?year=2027", 20], ["?year=all", undefined], ["?year=1900", 10]]) {
    const T = setup({ answer: yearDb(null) });
    assert.equal((await get(schoolReports, `http://x/api/view-school/3/reports${query}`)).status, 200);
    assert.deepEqual(yearFilters(T), [expected], query);
  }
});

const patch = async (body) => {
  const res = await PATCH({ json: async () => body }, { params: Promise.resolve({ id: "7" }) });
  return { status: res.status, body: await res.json() };
};

test("link correction: admins only, explicit removal, reason required", async () => {
  for (const [session, status] of [[null, 401], [guest, 403]]) {
    const T = setup({ session, rpc: () => ok({}) });
    assert.equal((await patch({ expectedTeacherId: 1, teacherId: null, note: "x" })).status, status);
    assert.equal((await get(history, "http://x", "7")).status, status);
    assert.equal(T.rpcLog.length + T.log.length, 0);
  }
  const T = setup({ rpc: () => ok({}) });
  for (const body of [{ teacherId: null, note: "x" }, { expectedTeacherId: 1, note: "x" }, { expectedTeacherId: 1, teacherId: null, note: " " }]) {
    assert.equal((await patch(body)).status, 400);
  }
  assert.equal(T.rpcLog.length, 0);
});

test("link correction: the removed summary is rewritten for the previous teacher at once", async () => {
  const T = setup({ rpc: () => ok({ counted: true, summaries_removed: true, previous_teacher_total_reports: 3 }) });
  const res = await patch({ expectedTeacherId: 4, teacherId: null, note: "wrong person" });
  assert.equal(res.status, 200);
  assert.equal(T.rpcLog[0].args.p_new_teacher_id, null);
  for (const task of T.bgTasks) await task.run();
  assert.equal(T.summaryCalls.length, 1);
  assert.deepEqual(
    [T.summaryCalls[0].teacherId, T.summaryCalls[0].schoolId, T.summaryCalls[0].force, T.summaryCalls[0].teacherTotalReports],
    [4, null, true, 3]
  );
});

test("link correction: database refusals become readable answers", async () => {
  for (const [code, status] of [["GTL05", 409], ["GTL08", 409], ["GTL03", 404], ["PGRST202", 503], ["XX000", 500]]) {
    setup({ rpc: () => ({ data: null, error: { code, message: "internal detail" } }) });
    const res = await patch({ expectedTeacherId: 4, teacherId: 5, note: "x" });
    assert.equal(res.status, status, code);
    assert.doesNotMatch(res.body.message, /internal detail/);
  }
});

const { generateRatingSummaries } = await import("../lib/ratingSummaries.ts");

const teacherSummary = async ({ events, saved = 1 }) => {
  const T = setup({
    correctionsInstalled: true,
    rpc: () => ok(saved),
    answer: (q) => {
      if (q.table === "report_teacher_link_events") return events;
      if (q.table === "reports") return ok([{ feedback: "TEXT", rating_version: 2 }]);
      if (has(q, "update")) return ok([{ id: 2 }]);
      return ok({ ai_summary: null });
    },
  });
  const { teacher } = await generateRatingSummaries({ schoolId: null, teacherId: 2, schoolTotalReports: null, teacherTotalReports: 2 });
  return { T, teacher };
};

test("teacher summary save: the correction mark is read before the reviews and checked on save", async () => {
  const { T, teacher } = await teacherSummary({ events: ok([{ id: 41 }]) });
  assert.equal(teacher.status, "written");
  assert.equal(T.log[0].table, "report_teacher_link_events");
  assert.deepEqual(T.rpcLog.map((c) => [c.name, c.args.p_seen_correction, c.args.p_year_id]), [["save_teacher_summary", 41, null]]);
  assert.ok(!T.log.some((q) => has(q, "update")), "no unchecked write");

  assert.equal((await teacherSummary({ events: ok([{ id: 41 }]), saved: -1 })).teacher.status, "skipped");
});

test("teacher summary save: unchanged before the migration; nothing written if the check fails", async () => {
  const before_ = await teacherSummary({ events: { data: null, error: { code: "PGRST205", message: "no table" } } });
  assert.equal(before_.teacher.status, "written");
  assert.equal(before_.T.rpcLog.length, 0);

  const broken = await teacherSummary({ events: down });
  assert.equal(broken.teacher.status, "failed");
  assert.equal(broken.T.openaiCalls.length, 0);
});
