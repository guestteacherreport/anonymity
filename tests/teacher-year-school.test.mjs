// The teacher profile names the school of the year shown. Fake client only; the
// rule inside teachers_by_year is tested against a database in
// school-year-rollover.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { readFileSync } from "node:fs";

register("./helpers/alias-loader.mjs", import.meta.url);

const { GET } = await import("../app/api/view-teacher/[id]/route.ts");

const ok = (data, extra = {}) => ({ data, error: null, ...extra });
const eqValue = (q, column) => q.steps.find((s) => s[0] === "eq" && s[1] === column)?.[2];

const YEARS = [
  { id: 30, start_year: 2027, label: "2027-2028", is_current: true },
  { id: 20, start_year: 2026, label: "2026-2027", is_current: false },
  { id: 10, start_year: 2025, label: "2025-2026", is_current: false },
  { id: 5, start_year: 2024, label: "2024-2025", is_current: false },
];
// A in 2025, B in 2026, C now; nothing in 2024.
const BY_YEAR = { 10: { school_id: 1, school_name: "A" }, 20: { school_id: 2, school_name: "B" } };
const guest = { user: { id: "5", role: "guest_teacher" } };
const admin = { user: { id: "1", role: "admin" } };

const db = (byYear) => (q) => {
  if (q.table === "school_years") return ok(YEARS);
  if (q.table === "teachers") {
    return ok({ id: 7, name: "T", school_id: 3, teacher_yes: 0, teacher_no: 0, teacher_maybe: 0, schools: { school_name: "C" } });
  }
  if (q.table === "teachers_by_year") return byYear(q);
  if (q.table === "teacher_year_stats") return ok(q.steps.some((s) => s[0] === "maybeSingle") ? null : []);
  return ok([], { count: 0 });
};
const recorded = (q) => ok(BY_YEAR[eqValue(q, "school_year_id")] ?? null);

async function profile(session, query = "", byYear = recorded) {
  const T = (globalThis.__t = { log: [], rpcLog: [], useRealAuth: true, session, answer: db(byYear) });
  const url = `http://x/api/view-teacher/7${query}`;
  const res = await GET({ url, nextUrl: new URL(url) }, { params: Promise.resolve({ id: "7" }) });
  const body = await res.json();
  return { status: res.status, body, asked: T.log.filter((q) => q.table === "teachers_by_year") };
}

test("guest teacher: a past year names that year's school, for every school in a chain of transfers", async () => {
  for (const [year, id, expected] of [[2025, 10, { id: 1, school_name: "A" }], [2026, 20, { id: 2, school_name: "B" }]]) {
    const { body, asked } = await profile(guest, `?year=${year}`);
    assert.deepEqual(body.teacher.year_school, expected);
    assert.deepEqual([eqValue(asked[0], "id"), eqValue(asked[0], "school_year_id")], ["7", id]);
    // Report access still goes by the current school.
    assert.deepEqual([body.teacher.school_id, body.teacher.schools.school_name], [3, "C"]);
  }
});

test("guest teacher: the current year (direct link or chosen) is the current school, as before", async () => {
  for (const query of ["", "?year=2027", "?year=all", "?year=1999"]) {
    const { body, asked } = await profile(guest, query);
    assert.equal("year_school" in body.teacher, false, query);
    assert.equal(body.teacher.schools.school_name, "C");
    assert.equal(asked.length, 0);
  }
});

test("admin: the same past and current schools, and the history is still sent", async () => {
  const past = (await profile(admin, "?year=2025")).body;
  assert.deepEqual(past.teacher.year_school, { id: 1, school_name: "A" });
  assert.equal(past.teacher.schools.school_name, "C"); // the admin page's "Now at"
  assert.ok(Array.isArray(past.history));
  const now = (await profile(admin)).body;
  assert.equal("year_school" in now.teacher, false);
  assert.equal(now.teacher.school_id, 3);
});

test("a year with no school says none, never the current school", async () => {
  assert.equal((await profile(guest, "?year=2024")).body.teacher.year_school, null);
  const noSchool = () => ok({ school_id: null, school_name: null });
  assert.equal((await profile(guest, "?year=2025", noSchool)).body.teacher.year_school, null);
});

test("signed-out visitors cannot ask for a past year's school", async () => {
  const { body, asked } = await profile(null, "?year=2025");
  assert.equal(body.selected_year, "2027");
  assert.equal("year_school" in body.teacher, false);
  assert.equal(asked.length, 0);
});

test("a failed lookup is an error, not a wrong school", async () => {
  const { status } = await profile(guest, "?year=2025", () => ({ data: null, error: { code: "XX000", message: "down" } }));
  assert.equal(status, 500);
});

test("the profile page names the shown year's school", () => {
  const page = readFileSync(new URL("../app/teacher/[id]/page.tsx", import.meta.url), "utf8");
  assert.match(page, /teacherData\?\.year_school !== undefined/);
  assert.match(page, /href=\{`\/school\/\$\{shownSchool\.id\}`\}/);
  assert.match(page, /No school recorded for/);
});
