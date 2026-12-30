// Run with: node --experimental-strip-types --test tests/school-year-records.test.mjs
// School-year data layer. The client is a recording fake: no database, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  assignmentStartYear,
  createSchoolYear,
  deleteSchoolYear,
  getCurrentSchoolYearRecord,
  initializeSchoolYears,
  isPastYearAssignment,
  listSchoolYears,
  parseSchoolYearStart,
  resolveViewYear,
} from "../lib/schoolYearRecords.ts";

function fakeDb(result) {
  const calls = [];
  const builder = new Proxy(
    {},
    {
      get: (_, name) =>
        name === "then"
          ? (resolve) => resolve(result)
          : (...args) => (calls.push([name, ...args]), builder),
    }
  );
  return { calls, from: (t) => (calls.push(["from", t]), builder), rpc: (...args) => (calls.push(["rpc", ...args]), builder) };
}

test("year input: a start year or a consecutive label, in range", () => {
  assert.equal(parseSchoolYearStart("2027-2028"), 2027);
  assert.equal(parseSchoolYearStart(" 2027 "), 2027);
  assert.equal(parseSchoolYearStart(2027), 2027);
  for (const bad of ["2027-2029", "27-28", "", null, 1999, 2101, 2027.5, "2027/2028"]) {
    assert.equal(parseSchoolYearStart(bad), null, String(bad));
  }
});

test("assignment date -> school year, August to July", () => {
  assert.equal(assignmentStartYear("2027-07-31"), 2026);
  assert.equal(assignmentStartYear("2027-08-01"), 2027);
  assert.equal(assignmentStartYear("2027-05-15"), 2026);
  assert.equal(assignmentStartYear("2028-02-29"), 2027);
  for (const bad of ["2027-02-29", "2027-13-01", "05/15/2027", "", undefined]) {
    assert.equal(assignmentStartYear(bad), null, String(bad));
  }
});

test("past-year assignments are recognised only when a current year exists", () => {
  const current = { start_year: 2027 };
  assert.equal(isPastYearAssignment("2027-05-15", current), true);
  assert.equal(isPastYearAssignment("2027-09-01", current), false);
  assert.equal(isPastYearAssignment("2027-05-15", null), false);
  assert.equal(isPastYearAssignment("not a date", current), false);
});

test("visitors get the current year; guest teachers and admins may choose", () => {
  const years = [{ id: 2, is_current: true }, { id: 1, is_current: false }];
  for (const role of [undefined, null, "other"]) assert.equal(resolveViewYear(role, 1, years).id, 2);
  for (const role of ["guest_teacher", "admin"]) {
    assert.equal(resolveViewYear(role, "1", years).id, 1);
    assert.equal(resolveViewYear(role, 99, years).id, 2);
    assert.equal(resolveViewYear(role, undefined, years).id, 2);
  }
  assert.equal(resolveViewYear("admin", 1, []), null);
});

test("missing table means not set up; other errors are failures", async () => {
  for (const code of ["42P01", "PGRST205"]) {
    const db = fakeDb({ data: null, error: { code } });
    assert.deepEqual(await getCurrentSchoolYearRecord(db), { ok: true, value: null });
    assert.deepEqual(await listSchoolYears(db), { ok: true, value: [] });
  }
  const broken = fakeDb({ data: null, error: { code: "08006" } });
  assert.equal((await getCurrentSchoolYearRecord(broken)).ok, false);
  assert.equal((await listSchoolYears(broken)).ok, false);
});

test("adding a year needs the confirmed report count and goes through the one function", async () => {
  const db = fakeDb({ data: { start_year: 2027, reports_assigned: 2 }, error: null });
  assert.equal((await createSchoolYear(db, "2027-2028", 7, 2)).ok, true);
  assert.deepEqual(db.calls[0], ["rpc", "add_school_year", { p_start_year: 2027, p_user_id: 7, p_expected_reports: 2 }]);
  for (const [code, status] of [["23505", 409], ["GTY04", 409], ["57014", 500], ["", 500]]) {
    assert.equal((await createSchoolYear(fakeDb({ error: { code } }), 2027, 7, 0)).status, status, code);
  }
  for (const [raw, expected] of [["soon", 0], [2027, undefined], [2027, -1], [2027, "2"]]) {
    const untouched = fakeDb({});
    assert.equal((await createSchoolYear(untouched, raw, 7, expected)).status, 400);
    assert.deepEqual(untouched.calls, []);
  }
});

test("delete excludes the current year and explains a year in use", async () => {
  const db = fakeDb({ data: [{ id: 3 }], error: null });
  assert.equal((await deleteSchoolYear(db, 3)).ok, true);
  assert.ok(db.calls.some((c) => c[0] === "eq" && c[1] === "is_current" && c[2] === false));
  assert.equal((await deleteSchoolYear(fakeDb({ data: [], error: null }), 3)).status, 409);
  assert.equal((await deleteSchoolYear(fakeDb({ error: { code: "23503" } }), 3)).status, 409);
});

test("set-up calls the one database function", async () => {
  const db = fakeDb({ data: { school_year_id: 1 }, error: null });
  assert.equal((await initializeSchoolYears(db, "2026-2027", 7)).ok, true);
  assert.deepEqual(db.calls[0], ["rpc", "initialize_school_years", { p_start_year: 2026, p_user_id: 7 }]);
  assert.equal((await initializeSchoolYears(fakeDb({ error: { code: "GTY01" } }), 2026, 7)).status, 409);
});

test("submit route creates a teacher only on the current-roster path", () => {
  const src = readFileSync(new URL("../app/api/submit-report/route.ts", import.meta.url), "utf8");
  const guard = src.indexOf("typedName && useCurrentRoster");
  assert.ok(guard > 0 && guard < src.indexOf(".insert({ name: typedName"));
});

test("report CSV does not export the internal school_year_id", async () => {
  const { buildReportsCsv } = await import("../lib/reportsCsv.ts");
  const header = buildReportsCsv([{ id: 1, school_year_id: 4 }]).split("\r\n")[0];
  assert.doesNotMatch(header, /School Year/);
});

// The real submit route against the recording fake client and fake OpenAI.
// teacher: the row a selected teacherId resolves to; members: recorded
// teacher_school_years rows; named: what a name lookup in memberships finds.
async function submit({ date, years, teacher, teacherId, member, named, roster, extra = {} }) {
  const { register } = await import("node:module");
  register("./helpers/alias-loader.mjs", import.meta.url);
  const { POST } = await import("../app/api/submit-report/route.ts");
  const { RATING_KEYS, RATING_VERSION_CURRENT } = await import("../lib/reviewQuestions.ts");

  const has = (q, n) => q.steps.some((s) => s[0] === n);
  globalThis.__t = {
    log: [],
    openaiCalls: [],
    session: { user: { id: "5", role: "guest_teacher" } },
    answer: (q) => {
      if (q.table === "schools") return { data: { id: 1 }, error: null };
      if (q.table === "school_years") return years;
      if (q.table === "teacher_school_years") {
        if (has(q, "ilike")) return { data: named ?? [], error: null };
        return { data: member ?? null, error: null };
      }
      if (q.table === "teachers") {
        if (has(q, "insert")) return { data: { id: 9 }, error: null };
        return { data: has(q, "ilike") ? (roster ?? []) : (teacher ?? null), error: null };
      }
      if (q.table === "users") return { data: [], error: null };
      return { data: has(q, "insert") ? [{ id: 1 }] : null, error: null };
    },
  };

  const response = await POST(
    new Request("http://test/api/submit-report", {
      method: "POST",
      body: JSON.stringify({
        ratingVersion: RATING_VERSION_CURRENT,
        ratings: Object.fromEntries(RATING_KEYS.map((k) => [k, 4])),
        schoolId: 1,
        teacherId,
        teacherName: "New Name",
        date,
        jobId: "J1",
        publishImmediately: 1,
        ...extra,
      }),
    })
  );

  const inserts = (table) =>
    globalThis.__t.log.filter((q) => q.table === table).flatMap((q) => q.steps.filter((s) => s[0] === "insert"));
  return {
    status: response.status,
    body: await response.json(),
    teachersCreated: inserts("teachers").length,
    membershipWrites: inserts("teacher_school_years").length,
    reportInsert: inserts("reports")[0]?.[1][0],
    aiCalls: globalThis.__t.openaiCalls.length,
  };
}

// Current year 2025-2026, so every date used here is already in the past
// whenever the tests run (except the deliberately future ones).
const year = (start_year, is_current = false) => ({ id: start_year, start_year, is_current });
const setUp = { data: [year(2026), year(2025, true), year(2024)], error: null };
const PREVIOUS = "2025-05-15"; // configured, 2024-2025
const CURRENT = "2025-10-01";
const feedback = { jobId: "", feedbackOnly: true };
const at = (schoolId) => ({ id: 4, name: "Pat", school_id: schoolId });

const refused = (r, field, label) => {
  assert.equal(r.status, 400, label);
  assert.equal(r.body.field, field, label);
  assert.equal(r.reportInsert, undefined, label);
  assert.equal(r.teachersCreated, 0, label);
  assert.equal(r.aiCalls, 0, label);
};
const saved = (r, teacherId, created = 0) => {
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.reportInsert.teacher_id, teacherId);
  assert.equal(r.teachersCreated, created);
  assert.equal(r.membershipWrites, 0); // the route never writes memberships itself
};

test("submit: unconfigured past or future years and invalid dates are refused before anything happens", async () => {
  const dates = ["2024-07-31", "2019-01-01", "2027-09-01", "2099-01-01", "2025-02-30", "05/15/2025", "", undefined];
  for (const date of dates) {
    for (const extra of [{}, feedback]) {
      refused(await submit({ date, years: setUp, extra }), "date", `${date} ${extra.feedbackOnly ?? ""}`);
    }
  }
});

test("submit: a current-year report may create a teacher; a late one never does", async () => {
  saved(await submit({ date: CURRENT, years: setUp }), 9, 1);
  const late = await submit({ date: PREVIOUS, years: setUp });
  saved(late, null);
  assert.equal(late.reportInsert.teacher_name, "New Name");
  assert.equal(late.reportInsert.date_of_assignment, PREVIOUS);
  saved(await submit({ date: PREVIOUS, years: setUp, extra: feedback }), null);
});

test("submit: a typed name links to whoever was recorded at that school that year", async () => {
  saved(await submit({ date: PREVIOUS, years: setUp, named: [{ teacher_id: 7 }] }), 7);
  saved(await submit({ date: CURRENT, years: setUp, named: [{ teacher_id: 7 }] }), 7);
  // Two teachers of that name that year: no guess.
  saved(await submit({ date: PREVIOUS, years: setUp, named: [{ teacher_id: 7 }, { teacher_id: 8 }] }), null);
});

test("submit: a selected teacher is linked only if they were at the school then", async () => {
  // Stayed at the school, recorded for that year.
  saved(await submit({ date: PREVIOUS, years: setUp, teacherId: 4, teacher: at(1), member: { id: 1 } }), 4);
  // Has since transferred away, recorded at this school that year.
  saved(await submit({ date: PREVIOUS, years: setUp, teacherId: 4, teacher: at(2), member: { id: 1 } }), 4);
  // At the school now but nothing shows they were then (joined later, or no
  // records for that year): the name is kept, no relationship is invented.
  const unverified = await submit({ date: PREVIOUS, years: setUp, teacherId: 4, teacher: at(1), extra: { teacherName: "" } });
  saved(unverified, null);
  assert.equal(unverified.reportInsert.teacher_name, "Pat");
  // Current year: at the school now is enough.
  saved(await submit({ date: CURRENT, years: setUp, teacherId: 4, teacher: at(1) }), 4);
});

test("submit: a teacher unrelated to the selected school is rejected", async () => {
  for (const date of [CURRENT, PREVIOUS]) {
    refused(await submit({ date, years: setUp, teacherId: 4, teacher: at(2) }), "teacherId", date);
  }
  // Also before set-up.
  refused(await submit({ date: CURRENT, years: { data: [], error: null }, teacherId: 4, teacher: at(2) }), "teacherId");
});

test("submit: databases without school years, or not yet set up, behave as before", async () => {
  for (const years of [{ data: [], error: null }, { data: [year(2027)], error: null }, { data: null, error: { code: "PGRST205" } }]) {
    saved(await submit({ date: "2019-05-15", years }), 9, 1);
    saved(await submit({ date: "2019-05-15", years, teacherId: 4, teacher: at(1) }), 4);
  }
});

// A year that has been added and has begun, before the rollover into it.
const UPCOMING = "2026-08-15";

test("submit: a year added but not rolled into yet links a selected teacher on today's roster", async () => {
  saved(await submit({ date: UPCOMING, years: setUp, teacherId: 4, teacher: at(1) }), 4);
  saved(await submit({ date: UPCOMING, years: setUp, teacherId: 4, teacher: at(1), extra: feedback }), 4);
  refused(await submit({ date: UPCOMING, years: setUp, teacherId: 4, teacher: at(2) }), "teacherId");
});

test("submit: for that year a typed name is matched on the roster, or added to it", async () => {
  saved(await submit({ date: UPCOMING, years: setUp, roster: [{ id: 6 }] }), 6);
  saved(await submit({ date: UPCOMING, years: setUp }), 9, 1);
  saved(await submit({ date: UPCOMING, years: setUp, extra: feedback }), null);
});

test("submit: an ambiguous typed name links and creates nobody, whatever the year", async () => {
  for (const date of [CURRENT, UPCOMING, PREVIOUS]) {
    saved(await submit({ date, years: setUp, roster: [{ id: 6 }, { id: 8 }] }), null);
    // Ambiguous among that year's records: the roster is not used to break the tie.
    const tie = await submit({ date, years: setUp, named: [{ teacher_id: 7 }, { teacher_id: 8 }], roster: [{ id: 7 }] });
    saved(tie, null);
    assert.equal(tie.reportInsert.teacher_name, "New Name");
  }
});

test("submit: unreadable school years save nothing", async () => {
  const r = await submit({ date: CURRENT, years: { data: null, error: { code: "08006" } } });
  assert.equal(r.status, 500);
  assert.equal(r.teachersCreated, 0);
  assert.equal(r.reportInsert, undefined);
});
