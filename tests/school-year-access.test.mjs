// Who sees which school year (server side), the pages' data for a selected year,
// the current-year public lists and the rollover API. Fake client only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { readFileSync } from "node:fs";

register("./helpers/alias-loader.mjs", import.meta.url);

const load = async (p) => await import(`../app/api/${p}/route.ts`);
const schoolProfile = (await load("view-school/[id]")).GET;
const teacherProfile = (await load("view-teacher/[id]")).GET;
const teacherReports = (await load("view-teacher/[id]/reports")).GET;
const adminSchool = (await load("schools/[id]")).GET;
const roster = (await load("admin/schools/[id]/roster")).GET;
const adminTeacherList = (await load("admin/schools/[id]/teachers")).GET;
const browseSchools = (await load("browse-schools")).GET;
const browseTeachers = (await load("browse-teachers")).GET;
const rollover = await load("admin/school-years/rollover");
const { updateTeacher } = await import("../lib/adminTeachers.ts");

const ok = (data, extra = {}) => ({ data, error: null, ...extra });
const down = { data: null, error: { code: "XX000", message: "down" } };
const eqValue = (q, column) => q.steps.find((s) => s[0] === "eq" && s[1] === column)?.[2];

const YEARS = [
  { id: 20, start_year: 2027, label: "2027-2028", is_current: false },
  { id: 10, start_year: 2026, label: "2026-2027", is_current: true },
  { id: 5, start_year: 2025, label: "2025-2026", is_current: false },
];
const admin = { user: { id: "1", role: "admin" } };
const guest = { user: { id: "5", role: "guest_teacher" } };
const VISITORS = [null, { user: { id: "9", role: null } }];

const db = (q) => {
  if (q.table === "school_years") {
    return ok(q.steps.some((s) => s[0] === "maybeSingle") ? YEARS[1] : YEARS);
  }
  if (q.table === "teachers") return ok({ id: 7, name: "T", school_id: 3, rating_avg: 4.9, rating_review_count: 80, teacher_yes: 9, teacher_no: 0, teacher_maybe: 0, schools: { school_name: "B" } });
  if (q.table === "schools") {
    if (q.steps.some((s) => s[0] === "in")) return ok([{ id: 3, school_name: "B" }, { id: 2, school_name: "A" }]);
    return ok({ id: 3, school_name: "B", rating_avg: 4.9 });
  }
  if (q.table === "teacher_school_years") {
    return ok([
      { school_id: 2, school_year_id: 5 },
      { school_id: 3, school_year_id: 10 },
    ]);
  }
  if (q.table === "teacher_year_stats") {
    const one = q.steps.some((s) => s[0] === "maybeSingle");
    const row = { teacher_id: 7, school_year_id: 5, rating_avg: 3, rating_review_count: 1, teacher_yes: 0, teacher_no: 1, teacher_maybe: 0 };
    return ok(one ? (eqValue(q, "school_year_id") === 5 ? row : null) : [row]);
  }
  if (q.table === "school_year_stats") return ok(null);
  return ok([], { count: 0 });
};
const setup = (session, answer = db, extra = {}) => {
  globalThis.__t = { log: [], rpcLog: [], useRealAuth: true, session, answer, ...extra };
  return globalThis.__t;
};
const get = async (handler, url, id = "7") => {
  const res = await handler({ url, nextUrl: new URL(url) }, { params: Promise.resolve({ id }) });
  return { status: res.status, body: await res.json() };
};
// The year(s) each reports query is limited to (undefined = not limited).
const reportYears = (T) =>
  T.log
    .filter((q) => q.table === "reports")
    .map((q) => eqValue(q, "school_year_id") ?? q.steps.find((s) => s[0] === "in" && s[1] === "school_year_id")?.[2].join());

test("signed-out visitors get the current year on school and teacher pages, whatever they ask", async () => {
  for (const session of VISITORS) {
    for (const asked of ["", "?year=2025", "?year=all", "?year=2027"]) {
      for (const [handler, table] of [[schoolProfile, "school_year_stats"], [teacherProfile, "teacher_year_stats"]]) {
        const T = setup(session);
        const { body } = await get(handler, `http://x/api/p${asked}`);
        assert.equal(body.selected_year, "2026", asked);
        assert.equal(body.can_view_past_years, false);
        assert.deepEqual(body.school_years.map((y) => y.start_year), [2026]);
        // Every report read is limited to the current year, and no lifetime figure leaks.
        assert.ok(reportYears(T).every((id) => String(id) === "10"), `${asked}: ${reportYears(T)}`);
        assert.ok(T.log.filter((q) => q.table === table && eqValue(q, "school_year_id")).every((q) => eqValue(q, "school_year_id") === 10));
        assert.equal((body.school ?? body.teacher).rating_avg, null);
        if (body.history) assert.deepEqual(body.history.map((y) => y.start_year), [2026]);
      }
    }
  }
});

test("registered guest teachers and admins can view past years and all years", async () => {
  for (const session of [guest, admin]) {
    let T = setup(session);
    const past = (await get(teacherProfile, "http://x/api/p?year=2025")).body;
    assert.deepEqual([past.selected_year, past.can_view_past_years, past.teacher.rating_avg], ["2025", true, 3]);
    assert.ok(reportYears(T).filter((id) => typeof id === "number").every((id) => id === 5));
    assert.equal(past.school_years.length, 3);

    T = setup(session);
    const all = (await get(teacherProfile, "http://x/api/p?year=all")).body;
    assert.deepEqual([all.selected_year, all.teacher.rating_avg], ["all", 4.9]);
    assert.ok(!T.log.some((q) => q.table === "teacher_year_stats" && eqValue(q, "school_year_id")));
    assert.equal((await get(schoolProfile, "http://x/api/p?year=2025")).body.selected_year, "2025");
  }
});

test("teacher history lists every school, year by year, newest first", async () => {
  setup(guest);
  const { body } = await get(teacherProfile, "http://x/api/p");
  assert.deepEqual(
    body.history.map((y) => [y.label, y.schools.map((s) => s.school_name), y.rating_review_count]),
    [
      ["2026-2027", ["B"], 0],
      ["2025-2026", ["A"], 1],
    ]
  );
});

test("teacher reviews follow the selected year; visitors get none", async () => {
  let T = setup(guest, db);
  await get(teacherReports, "http://x/api/p/reports?year=2025");
  assert.ok(reportYears(T).includes(5));
  T = setup(guest, db);
  await get(teacherReports, "http://x/api/p/reports");
  assert.ok(reportYears(T).includes(10));
  setup(null);
  assert.equal((await get(teacherReports, "http://x/api/p/reports?year=2025")).status, 403);
});

test("admin school page: current year by default, a chosen year on request", async () => {
  let T = setup(admin);
  let body = (await get(adminSchool, "http://x/api/schools/3", "3")).body;
  assert.equal(body.selected_year, "2026");
  assert.ok(reportYears(T).length >= 3 && reportYears(T).every((id) => id === 10));
  T = setup(admin);
  body = (await get(adminSchool, "http://x/api/schools/3?year=2025", "3")).body;
  assert.equal(body.selected_year, "2025");
  assert.ok(reportYears(T).every((id) => id === 5));
});

test("past-year roster: admin only, that school and year only", async () => {
  const answer = (q) =>
    q.table === "teacher_school_years"
      ? ok([{ teacher_id: 7, ended_at: "2026-01-01", teachers: { name: "T" } }], { count: 1 })
      : db(q);
  const T = setup(admin, answer);
  const { body } = await get(roster, "http://x/api/r?year=2025", "3");
  assert.deepEqual(body.teachers, [{ id: 7, name: "T", moved_away: true, rating_avg: 3, rating_review_count: 1, risk: null }]);
  const q = T.log.find((x) => x.table === "teacher_school_years");
  assert.deepEqual([eqValue(q, "school_id"), eqValue(q, "school_year_id")], [3, 5]);
  assert.equal((await get(roster, "http://x/api/r?year=1999", "3")).status, 400);
  setup(guest, answer);
  assert.equal((await get(roster, "http://x/api/r?year=2025", "3")).status, 403);
});

test("lists use the current-year views once set up, and fail closed if the year can't be read", async () => {
  for (const [handler, table, base] of [[browseSchools, "schools_current_year", "schools"], [browseTeachers, "teachers_current_year", "teachers"]]) {
    const T = setup(null, (q) => (q.table === "school_years" ? db(q) : ok([{ id: 1, rating_review_count: 2, school_name: "A" }], { count: 1 })));
    const { body } = await get(handler, "http://x/api/browse?rating=4&risk=Low");
    assert.equal(body.success, true);
    assert.ok(T.log.some((q) => q.table === table) && !T.log.some((q) => q.table === base));
    if (body.teachers) assert.deepEqual(body.teachers[0].schools, { school_name: "A" });
    setup(null, (q) => (q.table === "school_years" ? down : ok([], { count: 0 })));
    assert.equal((await get(handler, "http://x/api/browse")).status, 500);
  }
  const T = setup(admin, (q) => (q.table === "school_years" ? db(q) : ok([], { count: 0 })));
  await get(adminTeacherList, "http://x/api/list", "3");
  assert.ok(T.log.some((q) => q.table === "teachers_current_year"));
});

test("a teacher with reviews can be transferred once school years are set up", async () => {
  const run = async (yearAnswer) => {
    const writes = [];
    const fake = {
      from(table) {
        const steps = [];
        const chain = new Proxy(function () {}, {
          get(_t, prop) {
            if (prop === "then") {
              return (resolve, reject) => {
                const has = (n) => steps.some((s) => s[0] === n);
                if (has("update")) writes.push(steps.find((s) => s[0] === "update")[1]);
                const data =
                  table === "school_years" ? yearAnswer
                  : table === "reports" ? ok([{ id: 1 }])
                  : table === "schools" ? ok({ id: 2 })
                  : table === "teachers" && has("maybeSingle") ? ok({ id: 7, name: "T", status: 1, school_id: 1 })
                  : ok([]);
                return Promise.resolve(data).then(resolve, reject);
              };
            }
            return (...args) => (steps.push([prop, ...args]), chain);
          },
        });
        return chain;
      },
    };
    const res = await updateTeacher(fake, 7, { name: "T", status: 1, school_id: 2 }, () => 1);
    return [res.status, writes.length];
  };
  assert.deepEqual(await run(ok({ id: 10 })), [200, 1]);
  assert.deepEqual(await run(ok(null)), [409, 0]);
  assert.deepEqual(await run({ data: null, error: { code: "PGRST205" } }), [409, 0]);
  assert.deepEqual(await run(down), [500, 0]);
});

const body = { fromYear: 2026, toYear: 2027, confirmation: "2027-2028", expectedSchools: 3, expectedTeachers: 2, backupConfirmed: true };
const post = async (payload) => {
  const res = await rollover.POST(new Request("http://x", { method: "POST", body: JSON.stringify(payload) }));
  return { status: res.status, body: await res.json() };
};
const SUMMARY = { from_start_year: 2026, to_start_year: 2027, performed_at: "2027-08-02T00:00:00Z", schools: 3, teachers: 2, inactive_teachers: 1 };

test("rollover API: admins only, gated, confirmed, and honest about failures", async () => {
  for (const session of [null, guest]) {
    const T = setup(session, db, { setupOpen: true, rpc: () => ok(SUMMARY) });
    assert.ok([401, 403].includes((await post(body)).status));
    assert.equal(T.rpcLog.length, 0);
  }
  let T = setup(admin, db, { rpc: () => ok(SUMMARY) });
  assert.equal((await post(body)).status, 403); // not switched on
  assert.equal(T.rpcLog.length, 0);

  T = setup(admin, db, { setupOpen: true, rpc: () => ok(SUMMARY) });
  assert.equal((await post({ ...body, confirmation: "2027" })).status, 400);
  assert.equal((await post({ ...body, expectedTeachers: undefined })).status, 400);
  for (const backupConfirmed of [undefined, false, "true"]) assert.equal((await post({ ...body, backupConfirmed })).status, 400);
  assert.equal(T.rpcLog.length, 0);
  assert.deepEqual((await post(body)).body.summary, SUMMARY);
  assert.deepEqual(T.rpcLog[0], { name: "rollover_school_year", args: { p_from_start_year: 2026, p_to_start_year: 2027, p_user_id: 1, p_expected_schools: 3, p_expected_teachers: 2 } });

  for (const [error, status, message] of [
    [{ code: "GTV02" }, 409, /already changed.*Nothing was changed/],
    [{ code: "GTV05" }, 409, /changed since the preview.*Nothing was changed/],
    [{ code: "XX000" }, 500, /failed\. Nothing was changed/],
    [{ code: "", message: "fetch failed" }, 500, /could not be confirmed/],
  ]) {
    setup(admin, db, { setupOpen: true, rpc: () => ({ data: null, error }) });
    const result = await post(body);
    assert.equal(result.status, status);
    assert.match(result.body.message, message);
  }
});

test("public detail pages have no year dropdown; they show the year opened from Browse", () => {
  for (const page of ["app/school/[id]/page.tsx", "app/teacher/[id]/page.tsx"]) {
    const source = readFileSync(new URL(`../${page}`, import.meta.url), "utf8");
    assert.doesNotMatch(source, /<YearSelect/);
    assert.match(source, /yearFromList\(\)/);
    assert.match(source, />School Year<\/span>[\s\S]*\{yearLabel\}/);
  }
});
