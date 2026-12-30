// Regression tests for the Milestone 2 §3.1.2 review findings on the server
// routes: who may call /api/schools (H2), current-year figures (H1) and removing
// a wrongly added year (H3). Fake client only; authorization is the real code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

register("./helpers/alias-loader.mjs", import.meta.url);

const load = async (p) => await import(`../app/api/${p}/route.ts`);
const schools = (await load("schools")).GET;
const highRisk = (await load("admin/high-risk-teachers")).GET;
const teachers = (await load("admin/teachers")).GET;
const browse = (await load("browse-schools")).GET;
const removeYear = (await load("admin/school-years")).DELETE;

const ok = (data, extra = {}) => ({ data, error: null, ...extra });
const YEAR = { id: 10, start_year: 2026, label: "2026-2027", is_current: true };
const admin = { user: { id: "1", role: "admin" } };
const guest = { user: { id: "5", role: "guest_teacher" } };
const arrange = (session, answer, extra = {}) =>
  (globalThis.__t = { log: [], rpcLog: [], useRealAuth: true, session, answer, ...extra });
const get = async (handler, url) => {
  const res = await handler({ url, nextUrl: new URL(url) });
  return { status: res.status, body: await res.json() };
};
const has = (q, name, ...args) =>
  q.steps.some((s) => s[0] === name && args.every((a, i) => s[i + 1] === a));
const query = (t, table) => t.log.find((q) => q.table === table);

// A school whose all-years figures differ from its current-year ones.
const STORED = {
  id: 3, school_name: "B", rating_avg: 4.9, rating_review_count: 80, calculated_risk: "Low",
  teacher_yes: 50, total_reports: 90, teachers: [{ count: 4 }],
};
const answerWith = (stats, yearRow = YEAR) => (q) => {
  if (q.table === "school_years") return ok(yearRow);
  if (q.table === "schools") return ok([STORED], { count: 1 });
  if (q.table === "school_year_stats") return ok(stats);
  return ok([], { count: 0 });
};

test("H2: /api/schools answers admins only and reads nothing for anyone else", async () => {
  for (const [session, status] of [[null, 401], [guest, 403], [{ user: { id: "9", role: null } }, 403]]) {
    const t = arrange(session, answerWith([]));
    const res = await get(schools, "http://x/api/schools");
    assert.equal(res.status, status);
    assert.equal(res.body.schools, undefined);
    assert.equal(t.log.length, 0);
  }
  arrange(admin, answerWith([]));
  assert.equal((await get(schools, "http://x/api/schools")).body.schools.length, 1);
});

test("H1: the admin school list shows current-year figures, a clean record without activity", async () => {
  arrange(admin, answerWith([]));
  const [clean] = (await get(schools, "http://x/api/schools")).body.schools;
  assert.deepEqual(
    [clean.rating_avg, clean.rating_review_count, clean.calculated_risk, clean.teacher_yes, clean.total_reports, clean.teacher_count, clean.school_year],
    [null, 0, null, 0, 0, 4, "2026-2027"]
  );

  const t = arrange(admin, answerWith([{ school_id: 3, rating_avg: 2, rating_review_count: 2, calculated_risk: "High" }]));
  const [row] = (await get(schools, "http://x/api/schools?risk=High")).body.schools;
  assert.deepEqual([row.rating_avg, row.total_reports, row.calculated_risk], [2, 2, "High"]);
  const q = query(t, "schools");
  assert.ok(has(q, "eq", "school_year_stats.school_year_id", 10) && has(q, "eq", "school_year_stats.calculated_risk", "High"));
  assert.ok(!has(q, "eq", "calculated_risk"), "the all-years risk must not filter");
});

test("H1: before set-up the admin school list is unchanged", async () => {
  const t = arrange(admin, answerWith([], null));
  const [row] = (await get(schools, "http://x/api/schools?risk=Low")).body.schools;
  assert.deepEqual([row.rating_avg, row.total_reports, row.school_year], [4.9, 80, undefined]);
  assert.ok(has(query(t, "schools"), "eq", "calculated_risk", "Low"));
  assert.ok(!query(t, "school_year_stats"));
});

test("H1: High Risk Teachers lists the current year only", async () => {
  const row = {
    teacher_id: 7, risk: "High", rating_avg: 2, rating_review_count: 3, high_risk_reports: 1, high_risk_percentage: 33,
    teachers: { name: "T", school_id: 3, ai_summary: "s", schools: { school_name: "B" } },
  };
  const t = arrange(admin, (q) => (q.table === "school_years" ? ok(YEAR) : ok([row], { count: 1 })));
  const { body } = await get(highRisk, "http://x/api/h");
  assert.deepEqual([body.school_year, body.total, body.data[0].total_reports, body.data[0].ai_summary], ["2026-2027", 1, 3, "s"]);
  assert.ok(has(query(t, "teacher_year_stats"), "eq", "school_year_id", 10));
  assert.ok(!query(t, "teachers"));
});

test("H1: the admin teacher list uses the current-year function once set up", async () => {
  for (const [yearRow, name] of [[YEAR, "admin_search_teachers_current_year"], [null, "admin_search_teachers"]]) {
    const t = arrange(admin, () => ok(yearRow), { rpc: () => ok({ teachers: [], pagination: {} }) });
    const { body } = await get(teachers, "http://x/api/admin/teachers");
    assert.deepEqual(t.rpcLog.map((c) => c.name), [name]);
    assert.equal(body.school_year, yearRow?.label ?? null);
  }
});

test("H1: the old school-year text no longer filters the public list once set up", async () => {
  for (const [yearRow, table, filtered] of [[YEAR, "schools_current_year", false], [null, "schools", true]]) {
    const t = arrange(null, (q) => (q.table === "school_years" ? ok(yearRow) : ok([], { count: 0 })));
    await get(browse, "http://x/api/browse?year=2019-2020");
    assert.equal(has(query(t, table), "eq", "school_year"), filtered, table);
  }
});

test("browse teachers: a past year for guest teachers and admins only", async () => {
  const years = [{ id: 5, start_year: 2025, label: "2025-2026", is_current: false }, YEAR];
  const answer = (q) => {
    if (q.table !== "school_years") return ok([], { count: 0 });
    return ok(has(q, "maybeSingle") ? YEAR : years);
  };
  const { GET: teachers } = await import("../app/api/browse-teachers/route.ts");
  for (const [session, table] of [[guest, "teachers_by_year"], [admin, "teachers_by_year"], [null, "teachers_current_year"]]) {
    const t = arrange(session, answer);
    const { body } = await get(teachers, "http://x/api/browse?year=2025-2026");
    assert.ok(query(t, table), table);
    assert.equal(has(query(t, table), "eq", "school_year_id", 5), table === "teachers_by_year");
    assert.equal(body.school_years?.length, session ? 2 : undefined);
  }
});

test("browse: guest teachers and admins can list a past year, visitors cannot", async () => {
  const years = [{ id: 5, start_year: 2025, label: "2025-2026", is_current: false }, YEAR];
  const answer = (q) => {
    if (q.table !== "school_years") return ok([], { count: 0 });
    return ok(has(q, "maybeSingle") ? YEAR : years);
  };
  for (const [session, table] of [[guest, "schools_by_year"], [admin, "schools_by_year"], [null, "schools_current_year"]]) {
    const t = arrange(session, answer);
    const { body } = await get(browse, "http://x/api/browse?year=2025-2026");
    assert.ok(query(t, table), table);
    assert.equal(has(query(t, table), "eq", "school_year_id", 5), table === "schools_by_year");
    assert.equal(body.school_years?.length, session ? 2 : undefined);
  }
});

test("H3: removing a year is admin-only, confirmed, and refused when it has records", async () => {
  const send = async (body) => {
    const res = await removeYear(new Request("http://x", { method: "DELETE", body: JSON.stringify(body) }));
    return { status: res.status, body: await res.json() };
  };
  const good = { startYear: 2027, confirmation: "2027-2028" };
  const answer = (deleted) => (q) => (has(q, "delete") ? deleted : ok({ id: 20 }));
  for (const session of [null, guest]) {
    const t = arrange(session, answer(ok([{ id: 20 }])));
    assert.ok([401, 403].includes((await send(good)).status));
    assert.equal(t.log.length, 0);
  }
  let t = arrange(admin, answer(ok([{ id: 20 }])));
  assert.equal((await send({ ...good, confirmation: "2027" })).status, 400);
  assert.equal(t.log.length, 0);
  assert.equal((await send(good)).status, 200);
  assert.ok(has(t.log.find((q) => has(q, "delete")), "eq", "is_current", false));

  for (const deleted of [{ data: null, error: { code: "23503" } }, ok([])]) {
    arrange(admin, answer(deleted));
    assert.equal((await send(good)).status, 409);
  }
});

const correctSchool = (await load("admin/teachers/[id]/correct-school")).POST;

test("H4: correcting a school is admin-only, needs a reason, and reports refusals", async () => {
  const good = { expectedSchoolId: 3, schoolId: 2, reason: "typo" };
  const send = async (body) => {
    const res = await correctSchool(new Request("http://x", { method: "POST", body: JSON.stringify(body) }), {
      params: Promise.resolve({ id: "7" }),
    });
    return { status: res.status, body: await res.json() };
  };
  const done = { rpc: () => ok({}) };
  for (const session of [null, guest]) {
    const t = arrange(session, () => ok([]), done);
    assert.ok([401, 403].includes((await send(good)).status));
    assert.equal(t.rpcLog.length, 0);
  }
  let t = arrange(admin, () => ok([]), done);
  for (const bad of [{ ...good, reason: " " }, { ...good, schoolId: undefined }, { ...good, expectedSchoolId: "x" }]) {
    assert.equal((await send(bad)).status, 400);
  }
  assert.equal(t.rpcLog.length, 0);
  assert.equal((await send(good)).status, 200);
  assert.deepEqual(t.rpcLog[0], {
    name: "correct_teacher_school",
    args: { p_teacher_id: 7, p_expected_school_id: 3, p_new_school_id: 2, p_user_id: 1, p_reason: "typo" },
  });
  arrange(admin, () => ok([]), { rpc: () => ({ data: null, error: { code: "GTC04" } }) });
  const refused = await send(good);
  assert.equal(refused.status, 409);
  assert.match(refused.body.message, /Reviews link this teacher/);
});
