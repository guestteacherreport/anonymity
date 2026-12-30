// Runs the school-year migration on a real Postgres engine, in memory (PGlite).
// No server, no env vars, no network: it cannot reach any real database.
//
// PGlite is not a project dependency. Point PGLITE_DIR at any folder where
// `npm install @electric-sql/pglite` has been run; otherwise these are skipped:
//   PGLITE_DIR=/path/to/folder node --experimental-strip-types --test tests/school-years-db.test.mjs
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

let PGlite = null;
try {
  const from = process.env.PGLITE_DIR ? join(process.env.PGLITE_DIR, "noop.js") : import.meta.url;
  PGlite = (await import(pathToFileURL(createRequire(from).resolve("@electric-sql/pglite")).href)).PGlite;
} catch {
  // not installed: skipped below
}
const skip = PGlite ? false : "set PGLITE_DIR to run the database tests";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const MIGRATION = "supabase/migrations/20261229000000_school_year_foundation.sql";
const ROLLBACK = "supabase/rollback/20261229000000_school_year_foundation_down.sql";
const EARLIER = [
  "20260817_create_school_access_requests",
  "20261028000000_feedback_only_reports",
  "20261216000000_new_review_ratings",
  "20261222000000_ai_summary_failures",
  "20261228000000_drop_v1_rating_columns",
].map((n) => `supabase/migrations/${n}.sql`);

async function freshDb() {
  const db = new PGlite();
  await db.exec(read("tests/helpers/school-year-base-schema.sql"));
  for (const file of EARLIER) await db.exec(read(file));
  return db;
}

const one = async (db, sql, params) => (await db.query(sql, params)).rows[0];
const all = async (db, sql, params) => (await db.query(sql, params)).rows;
const school = async (db, name = "S") => (await one(db, "insert into schools (school_name) values ($1) returning id", [name])).id;
const teacher = async (db, schoolId, status = 1) =>
  (await one(db, "insert into teachers (name, school_id, status) values ('T', $1, $2) returning id", [schoolId, status])).id;
const report = async (db, schoolId, teacherId, date) =>
  one(db, "insert into reports (school_id, teacher_id, date_of_assignment) values ($1, $2, $3) returning id, school_year_id", [schoolId, teacherId, date]);
const history = (db, teacherId) =>
  all(
    db,
    `select a.school_id, y.start_year, a.ended_at is null as open from teacher_school_years a
       join school_years y on y.id = a.school_year_id where a.teacher_id = $1 order by y.start_year, a.id`,
    [teacherId]
  );
const yearId = async (db, start) => (await one(db, "select id from school_years where start_year = $1", [start])).id;
const snapshot = async (db) =>
  JSON.stringify([
    await all(db, "select * from schools order by id"),
    await all(db, "select * from teachers order by id"),
    await all(db, "select to_jsonb(r) - 'school_year_id' as r from reports r order by id"),
  ]);
const rejects = (promise, code) => assert.rejects(promise, (e) => (assert.equal(e.code, code, e.message), true));

// One database shared by the tests below; they run in order.
let db, a, b, active, inactive, oldReport;

before(async () => {
  if (skip) return;
  db = await freshDb();
  a = await school(db, "A");
  b = await school(db, "B");
  await school(db, "Empty");
  active = await teacher(db, a, 1);
  inactive = await teacher(db, a, 0);
  oldReport = (await one(db, "insert into reports (school_id, teacher_id, date_of_assignment) values ($1, $2, '2026-12-28') returning id", [a, active])).id;
});

test("migration keeps every existing row, can be re-run, and sets up no year", { skip }, async () => {
  const before_ = await snapshot(db);
  await db.exec(read(MIGRATION));
  await db.exec(read(MIGRATION));
  assert.equal(await snapshot(db), before_);
  assert.equal((await one(db, "select count(*)::int as n from school_years")).n, 0);
  assert.equal((await one(db, "select school_year_id from reports where id = $1", [oldReport])).school_year_id, null);
});

test("before set-up, teacher and report writes behave as before", { skip }, async () => {
  const t = await teacher(db, a);
  await db.query("update teachers set school_id = $1 where id = $2", [b, t]);
  assert.deepEqual(await history(db, t), []);
  assert.equal((await report(db, a, null, "2026-10-01")).school_year_id, null);
  await db.query("delete from teachers where id = $1", [t]);
});

test("set-up records every teacher, inactive included, and runs only once", { skip }, async () => {
  const before_ = await snapshot(db);
  const { r } = await one(db, "select initialize_school_years(2026) as r");
  assert.equal(r.schools, 3);
  assert.equal(r.teachers, 2);
  assert.equal(r.inactive_teachers, 1);
  // Both earlier reports are dated inside 2026-2027.
  assert.equal(r.reports_assigned, 2);
  assert.equal(r.reports_unassigned, 0);
  assert.equal(await snapshot(db), before_);
  assert.ok((await one(db, "select school_year_id from reports where id = $1", [oldReport])).school_year_id);
  assert.deepEqual(await history(db, inactive), [{ school_id: a, start_year: 2026, open: true }]);
  assert.equal((await one(db, "select count(*)::int as n from school_year_rollovers where from_year_id is null")).n, 1);
  await rejects(db.query("select initialize_school_years(2027)"), "GTY01");
});

test("years: generated label and dates, unique, only one current", { skip }, async () => {
  await db.query("insert into school_years (start_year) values (2027)");
  const y = await one(db, "select label, start_date::text as s, end_date::text as e from school_years where start_year = 2027");
  assert.deepEqual(y, { label: "2027-2028", s: "2027-08-01", e: "2028-07-31" });
  await rejects(db.query("insert into school_years (start_year) values (2027)"), "23505");
  await rejects(db.query("update school_years set is_current = true where start_year = 2027"), "23505");
});

test("a report's year comes from the assignment date, not the submission date", { skip }, async () => {
  const y2025 = await yearId(db, 2025);
  const y2026 = await yearId(db, 2026);
  assert.equal((await report(db, a, active, "2026-07-31")).school_year_id, y2025);
  assert.equal((await report(db, a, active, "2026-08-01")).school_year_id, y2026);
  assert.equal((await report(db, a, active, "2027-05-15")).school_year_id, y2026);
  // Set up: no report without a configured year - not a date, impossible date,
  // no date, or a past or future year nobody added.
  for (const bad of ["", "05/15/2027", "2027-02-30", "2019-01-01", "2099-01-01", null]) {
    await rejects(report(db, a, active, bad), "GTY03");
  }
  // A client-supplied year is ignored on insert.
  const forced = await one(db, "insert into reports (school_id, date_of_assignment, school_year_id) values ($1, '2026-07-01', $2) returning school_year_id", [a, y2026]);
  assert.equal(forced.school_year_id, y2025);
});

test("transfer keeps both schools; moving back reopens the old row", { skip }, async () => {
  const t = await teacher(db, a);
  await db.query("update teachers set school_id = $1 where id = $2", [b, t]);
  assert.deepEqual(await history(db, t), [
    { school_id: a, start_year: 2026, open: false },
    { school_id: b, start_year: 2026, open: true },
  ]);
  await db.query("update teachers set school_id = $1 where id = $2", [a, t]);
  assert.deepEqual(await history(db, t), [
    { school_id: a, start_year: 2026, open: true },
    { school_id: b, start_year: 2026, open: false },
  ]);
});

test("a transfer never changes an earlier year or an old report", { skip }, async () => {
  const t = await teacher(db, a);
  await db.query("insert into teacher_school_years (teacher_id, school_id, school_year_id) values ($1, $2, $3)", [t, a, await yearId(db, 2025)]);
  const r = await report(db, a, t, "2026-03-01");
  await db.query("update teachers set school_id = $1 where id = $2", [b, t]);
  assert.deepEqual((await history(db, t))[0], { school_id: a, start_year: 2025, open: true });
  assert.equal((await one(db, "select school_id from reports where id = $1", [r.id])).school_id, a);
});

test("two open schools in one year are impossible", { skip }, async () => {
  await rejects(
    db.query("insert into teacher_school_years (teacher_id, school_id, school_year_id) values ($1, $2, $3)", [active, b, await yearId(db, 2026)]),
    "23505"
  );
});

test("delete: a mistake can go; anything with history cannot", { skip }, async () => {
  const mistake = await teacher(db, b);
  await db.query("delete from teachers where id = $1", [mistake]);
  assert.deepEqual(await history(db, mistake), []);

  const reported = await teacher(db, b);
  await report(db, b, reported, "2026-10-01");
  await rejects(db.query("delete from teachers where id = $1", [reported]), "23503");
  assert.equal((await history(db, reported)).length, 1);

  const moved = await teacher(db, a);
  await db.query("update teachers set school_id = $1 where id = $2", [b, moved]);
  await rejects(db.query("delete from teachers where id = $1", [moved]), "23503");

  // A school that only appears in history is still protected.
  const c = await school(db, "C");
  const t = await teacher(db, c);
  await db.query("update teachers set school_id = $1 where id = $2", [b, t]);
  await rejects(db.query("delete from schools where id = $1", [c]), "23503");

  // An unused school still deletes.
  await db.query("delete from schools where id = $1", [await school(db, "Unused")]);
});

test("a year with records cannot be deleted; an unused one can", { skip }, async () => {
  await rejects(db.query("delete from school_years where start_year = 2025"), "23503");
  await db.query("delete from school_years where start_year = 2027");
});

test("rating aggregation still works, and a counted report keeps its year", { skip }, async () => {
  const s = await school(db, "Rated");
  const t = await teacher(db, s);
  const { id } = await one(
    db,
    `insert into reports (school_id, teacher_id, date_of_assignment, status, published_at, rating_version,
       return_to_school, return_to_teacher,
       rating_classroom_behavior, rating_lesson_preparedness, rating_classroom_management, rating_classroom_tidiness,
       rating_student_engagement, rating_staff_friendliness, rating_school_cleanliness, rating_support_level,
       rating_school_leadership, rating_welcoming_school_environment)
     values ($1, $2, '2026-10-01', 2, now(), 2, 1, 1, 5,5,4,4,4, 3,3,3,3,3) returning id`,
    [s, t]
  );
  assert.equal((await one(db, "select apply_report_aggregates($1, '2026-10-01') as r", [id])).r.applied, true);
  assert.equal(Number((await one(db, "select rating_avg from teachers where id = $1", [t])).rating_avg), 4.4);
  await rejects(db.query("update reports set date_of_assignment = '2026-07-01' where id = $1", [id]), "GTY02");
  await db.query("update reports set date_of_assignment = '2026-11-01' where id = $1", [id]);
});

test("deleting the admin who set up years keeps the records", { skip }, async () => {
  const u = (await one(db, "insert into users (role) values ('admin') returning id")).id;
  await db.query("insert into school_years (start_year, created_by) values (2030, $1)", [u]);
  await db.query("delete from users where id = $1", [u]);
  assert.equal((await one(db, "select created_by from school_years where start_year = 2030")).created_by, null);
});

test("public API roles get no access; the service role does", { skip }, async () => {
  for (const role of ["anon", "authenticated"]) {
    await db.exec(`set role ${role}`);
    await rejects(db.query("select * from school_years"), "42501");
    await rejects(db.query("select * from teacher_school_years"), "42501");
    await rejects(db.query("select initialize_school_years(2040)"), "42501");
    await rejects(db.query("select preview_school_year_setup(2040)"), "42501");
    await rejects(db.query("select preview_add_school_year(2040)"), "42501");
    await rejects(db.query("select add_school_year(2040, null, 0)"), "42501");
    await db.exec("reset role");
  }
  await db.exec("set role service_role");
  assert.ok((await all(db, "select * from school_years")).length > 0);
  await db.exec("reset role");
});

// ---- rollback: allowed only while nothing has been stored ------------------

async function migratedDb() {
  const d = await freshDb();
  const s = await school(d);
  const t = await teacher(d, s);
  await d.query("insert into reports (school_id, teacher_id, date_of_assignment) values ($1, $2, '2026-10-01')", [s, t]);
  await d.exec(read(MIGRATION));
  return { d, s, t };
}
const refusesRollback = async (d, pattern) => {
  const before_ = await everything(d);
  await assert.rejects(d.exec(read(ROLLBACK)), pattern);
  await d.exec("rollback");
  assert.equal(await everything(d), before_);
};

test("rollback before set-up removes only what the migration added, and cannot be repeated", { skip }, async () => {
  const { d, s } = await migratedDb();
  const before_ = await snapshot(d);
  await d.exec(read(ROLLBACK));
  assert.equal(await snapshot(d), before_);
  assert.equal((await one(d, "select to_regclass('public.school_years') as t")).t, null);
  const left = await all(d, "select proname from pg_proc where proname like '%school_year%' or proname like 'teachers_%' or proname = 'parse_assignment_date'");
  assert.deepEqual(left, []);
  await teacher(d, s);
  await assert.rejects(d.exec(read(ROLLBACK)), /Nothing to roll back/);
  await d.exec("rollback");
});

test("rollback is refused after set-up, naming what would be lost", { skip }, async () => {
  const { d } = await migratedDb();
  await d.query("select initialize_school_years(2026)");
  await refusesRollback(d, /Rollback refused.*2 school year.*1 teacher-school record.*1 set-up or rollover record.*1 report/);
});

test("rollback is refused for an added year, a past membership or an audit record alone", { skip }, async () => {
  const year = await migratedDb();
  await year.d.query("insert into school_years (start_year) values (2027)");
  await refusesRollback(year.d, /1 school year/);

  const member = await migratedDb();
  await member.d.query("insert into school_years (start_year) values (2024)");
  await member.d.query("insert into teacher_school_years (teacher_id, school_id, school_year_id) values ($1, $2, $3)", [member.t, member.s, await yearId(member.d, 2024)]);
  await refusesRollback(member.d, /1 teacher-school record/);

  const audit = await migratedDb();
  await audit.d.query("select initialize_school_years(2026)");
  // Everything else undone by hand: the set-up record alone still blocks it.
  await audit.d.exec("delete from teacher_school_years; update reports set school_year_id = null");
  await refusesRollback(audit.d, /set-up or rollover record/);
});

test("a failed set-up changes nothing", { skip }, async () => {
  const d = await freshDb();
  await teacher(d, await school(d));
  await d.exec(read(MIGRATION));
  // Force a failure at the last step, after the year and memberships are written.
  await d.exec("alter table school_year_rollovers add constraint boom check (schools_count < 0)");
  await rejects(d.query("select initialize_school_years(2026)"), "23514");
  assert.equal((await one(d, "select count(*)::int as n from school_years")).n, 0);
  assert.equal((await one(d, "select count(*)::int as n from teacher_school_years")).n, 0);
});

// ---- Phase 2: preview, set-up of existing data, later-added years ----------

// Two schools, four teachers, and one report of every kind, not yet set up.
async function preSetupDb() {
  const d = await freshDb();
  const s = await school(d, "A");
  await school(d, "B");
  const t = await teacher(d, s, 1);
  await teacher(d, s, 0);
  await teacher(d, s, 1);
  await teacher(d, null, 1);
  await d.exec(read(MIGRATION));
  await d.query("insert into school_years (start_year) values (2025)");
  const u = (await one(d, "insert into users (role) values ('guest_teacher') returning id")).id;
  // Written with the year trigger off, as reports that predate the migration are.
  await d.exec("alter table reports disable trigger reports_set_school_year");
  const dates = {
    selected: "2026-10-01",
    selectedEdge: "2027-07-31",
    other: "2026-07-31",
    outside: "2019-05-01",
    newer: "2027-08-01",
    impossible: "2026-02-30",
    text: "05/15/2026",
    missing: null,
  };
  const ids = {};
  for (const [key, date] of Object.entries(dates)) {
    ids[key] = (await report(d, s, key === "outside" ? null : t, date)).id;
  }
  ids.feedback = (
    await one(d, "insert into reports (school_id, user_id, date_of_assignment, feedback_only) values ($1, $2, '2026-09-01', true) returning id", [s, u])
  ).id;
  await d.exec("alter table reports enable trigger reports_set_school_year");
  return { d, ids, u };
}

const everything = async (d) =>
  JSON.stringify(
    await Promise.all(
      ["schools", "teachers", "reports", "school_years", "teacher_school_years", "school_year_rollovers", "school_year_stats", "teacher_year_stats"].map(
        (table) => all(d, `select to_jsonb(x) as x from ${table} x order by x::text`)
      )
    )
  );

test("preview counts every category and writes nothing", { skip }, async () => {
  const { d } = await preSetupDb();
  const before_ = await everything(d);
  await d.exec("set role service_role");
  const { p } = await one(d, "select preview_school_year_setup(2026) as p");
  await d.exec("reset role");
  assert.deepEqual(p, {
    start_year: 2026,
    already_set_up: false,
    schools: 2,
    teachers: { total: 4, with_school: 3, without_school: 1, inactive: 1 },
    reports: { total: 9, selected_year: 3, other_years: 1, outside_years: 2, invalid_date: 3, feedback_only: 1, without_teacher: 2 },
  });
  assert.equal(await everything(d), before_);
  assert.equal((await one(d, "select provolatile from pg_proc where proname = 'preview_school_year_setup'")).provolatile, "s");
});

test("set-up assigns exactly what the preview promised, run as the API role", { skip }, async () => {
  const { d, ids, u } = await preSetupDb();
  const before_ = await snapshot(d);
  await d.exec("set role service_role");
  const { r } = await one(d, "select initialize_school_years(2026, $1) as r", [u]);
  const { p } = await one(d, "select preview_school_year_setup(2026) as p");
  await d.exec("reset role");
  assert.deepEqual(
    { assigned: r.reports_assigned, unassigned: r.reports_unassigned, teachers: r.teachers, inactive: r.inactive_teachers },
    { assigned: 4, unassigned: 5, teachers: 3, inactive: 1 }
  );
  assert.equal(p.already_set_up, true);
  assert.equal(await snapshot(d), before_); // nothing but school_year_id changed

  const yearOf = async (id) =>
    (await one(d, "select y.start_year from reports r left join school_years y on y.id = r.school_year_id where r.id = $1", [id])).start_year;
  for (const [key, expected] of Object.entries({
    selected: 2026, selectedEdge: 2026, feedback: 2026, other: 2025,
    outside: null, newer: null, impossible: null, text: null, missing: null,
  })) {
    assert.equal(await yearOf(ids[key]), expected, key);
  }
  const record = await one(d, "select performed_by, performed_at, reports_assigned_count, reports_unassigned_count from school_year_rollovers");
  assert.equal(record.performed_by, u);
  assert.ok(record.performed_at);
  assert.deepEqual([record.reports_assigned_count, record.reports_unassigned_count], [4, 5]);
  await rejects(d.query("select initialize_school_years(2026)"), "GTY01");

});

test("adding a year after set-up: previewed, recounted, atomic, never reassigns", { skip }, async () => {
  const { d, ids, u } = await preSetupDb();
  await d.query("select initialize_school_years(2026, $1)", [u]);
  const preview = async (start) => (await one(d, "select preview_add_school_year($1) as p", [start])).p;
  const add = (start, expected) => d.query("select add_school_year($1, $2, $3) as r", [start, u, expected]);

  const before_ = await everything(d);
  assert.deepEqual(await preview(2018), { start_year: 2018, already_added: false, set_up: true, assignable: 1, left_unassigned: 4, invalid_date: 3 });
  assert.equal((await preview(2025)).already_added, true);
  assert.equal(await everything(d), before_);

  // Wrong or stale count, duplicate year, or a failure part-way: nothing changes.
  await rejects(add(2018, 0), "GTY04");
  await rejects(add(2018, 2), "GTY04");
  await rejects(add(2025, 0), "23505");
  await d.exec("alter table reports add constraint boom check (school_year_id is null) not valid");
  await rejects(add(2018, 1), "23514");
  await d.exec("alter table reports drop constraint boom");
  assert.equal(await everything(d), before_);

  const assigned = await all(d, "select id, school_year_id from reports where school_year_id is not null order by id");
  await d.exec("set role service_role");
  assert.equal((await add(2018, 1)).rows[0].r.reports_assigned, 1);
  await d.exec("reset role");
  const after = await all(d, "select id, school_year_id from reports where school_year_id is not null order by id");
  assert.equal(after.length, assigned.length + 1);
  for (const row of assigned) assert.deepEqual(after.find((r) => r.id === row.id), row);
  assert.equal((await one(d, "select start_year from reports r join school_years y on y.id = r.school_year_id where r.id = $1", [ids.outside])).start_year, 2018);
  assert.equal((await one(d, "select reports_assigned_count from school_years where start_year = 2018")).reports_assigned_count, 1);
  assert.equal((await one(d, "select count(*)::int as n from school_years where is_current")).n, 1);

  // A raw insert assigns nothing by itself.
  await d.query("insert into school_years (start_year) values (2027)");
  assert.equal((await one(d, "select school_year_id from reports where id = $1", [ids.newer])).school_year_id, null);
});

test("adding a year before set-up writes to no report", { skip }, async () => {
  const { d } = await preSetupDb();
  const before_ = JSON.stringify(await all(d, "select * from reports order by id"));
  await d.query("insert into school_years (start_year) values (2018), (2026)");
  assert.equal(JSON.stringify(await all(d, "select * from reports order by id")), before_);
});

test("a failed set-up also leaves report years untouched", { skip }, async () => {
  const { d } = await preSetupDb();
  const before_ = await everything(d);
  await d.exec("alter table school_year_rollovers add constraint boom check (schools_count < 0)");
  await rejects(d.query("select initialize_school_years(2026)"), "23514");
  assert.equal(await everything(d), before_);
});

test("locks and embeds: the write paths take the shared lock; no new table is a teacher-school junction", { skip }, async () => {
  const { d } = await preSetupDb();
  const held = async (sql) => {
    await d.exec("begin");
    await d.exec(sql);
    const rows = await all(d, "select mode from pg_locks where locktype = 'advisory'");
    await d.exec("rollback");
    return rows.map((r) => r.mode).sort();
  };
  assert.deepEqual(await held("insert into reports (date_of_assignment) values ('2026-10-01')"), ["ShareLock"]);
  assert.deepEqual(await held("update teachers set school_id = school_id"), ["ShareLock"]);
  assert.deepEqual(await held("insert into school_years (start_year) values (2040)"), ["ExclusiveLock"]);
  // PostgREST treats a table as many-to-many only when both keys are in its
  // primary key; if that happened, teachers<->schools embeds would be ambiguous.
  const keys = await all(
    d,
    `select c.conrelid::regclass::text as t, array_agg(a.attname::text) as cols
       from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
      where c.contype = 'p' group by c.conrelid`
  );
  for (const { t, cols } of keys) assert.ok(!(cols.includes("teacher_id") && cols.includes("school_id")), t);
});

// Production-sized volumes. Slow, so opt in: GTR_SCALE_TESTS=1
test(
  "set-up and preview at production size",
  { skip: skip || (process.env.GTR_SCALE_TESTS ? false : "set GTR_SCALE_TESTS=1 to run"), timeout: 600000 },
  async (t) => {
    const d = await freshDb();
    await d.exec("insert into schools (school_name) select 'S' || g from generate_series(1, 131329) g");
    await d.exec(
      "insert into teachers (name, school_id, status) select 'T', 1 + (g % 131329), case when g % 10 = 0 then 0 else 1 end from generate_series(1, 128866) g"
    );
    await d.exec(read(MIGRATION));
    let started = performance.now();
    const { p } = await one(d, "select preview_school_year_setup(2026) as p");
    t.diagnostic(`preview: ${Math.round(performance.now() - started)} ms`);
    started = performance.now();
    const { r } = await one(d, "select initialize_school_years(2026) as r");
    t.diagnostic(`set-up: ${Math.round(performance.now() - started)} ms`);
    assert.equal(p.teachers.with_school, 128866);
    assert.deepEqual([r.schools, r.teachers, r.inactive_teachers], [131329, 128866, 12886]);
  }
);

// PGlite has one connection, so a real deadlock cannot be produced here. This
// checks the locks set-up ends up holding: EXCLUSIVE on reports blocks the
// rating aggregation (which locks a report first) for the whole set-up.
test("set-up holds the reports table and the school-year lock until it commits", { skip }, async () => {
  const { d } = await preSetupDb();
  await d.exec("begin");
  await d.query("select initialize_school_years(2026)");
  const locks = await all(
    d,
    "select coalesce(relation::regclass::text, locktype) as what, mode from pg_locks where (relation = 'reports'::regclass and mode = 'ExclusiveLock') or locktype = 'advisory'"
  );
  await d.exec("rollback");
  assert.deepEqual(locks.map((l) => `${l.what}:${l.mode}`).sort(), ["advisory:ExclusiveLock", "reports:ExclusiveLock"]);

  // Same order in the source: table lock first, then the advisory lock.
  const sql = read(MIGRATION);
  const body = sql.slice(sql.indexOf("function public.initialize_school_years("));
  assert.ok(body.indexOf("lock table public.reports in exclusive mode") > 0);
  assert.ok(body.indexOf("lock table public.reports in exclusive mode") < body.indexOf("pg_advisory_xact_lock"));
});

test("a teacher with reports cannot be deleted, even with no school", { skip }, async () => {
  const d = await freshDb();
  await d.exec(read(MIGRATION));
  const t = await teacher(d, null);
  await report(d, await school(d), t, "2026-10-01");
  await rejects(d.query("delete from teachers where id = $1", [t]), "23503");
  await d.query("delete from teachers where id = $1", [await teacher(d, null)]);
});

test("blocked schools are identified with their reasons", { skip }, async () => {
  const d = await freshDb();
  const [a, b, c] = [await school(d, "Alpha"), await school(d, "Beta"), await school(d, "Empty")];
  await teacher(d, a);
  await d.query("insert into reports (school_id, date_of_assignment) values ($1, '2026-10-01')", [b]);
  await d.exec(read(MIGRATION));
  await d.query("select initialize_school_years(2026)");
  await d.exec("set role service_role");
  const rows = await all(d, "select * from schools_blocking_delete($1)", [[a, b, c]]);
  await d.exec("reset role");
  assert.deepEqual(rows.map((r) => [r.school_name, r.teachers, r.reports, r.history, r.total_blocked]), [
    ["Alpha", 1, 0, 1, 2],
    ["Beta", 0, 1, 0, 2],
  ]);
});
