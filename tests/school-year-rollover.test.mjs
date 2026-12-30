// The annual rollover and the current-year list views, on an in-memory Postgres
// (PGlite). Never reaches a real database. One connection only, so two requests
// running at the same moment are NOT exercised here; a repeated request is.
import { test } from "node:test";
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
const FILES = [
  "tests/helpers/school-year-base-schema.sql",
  ...[
    "20260817_create_school_access_requests",
    "20261028000000_feedback_only_reports",
    "20261216000000_new_review_ratings",
    "20261222000000_ai_summary_failures",
    "20261228000000_drop_v1_rating_columns",
    "20261229000000_school_year_foundation",
  ].map((n) => `supabase/migrations/${n}.sql`),
];

const one = async (db, sql, params) => (await db.query(sql, params)).rows[0];
const all = async (db, sql, params) => (await db.query(sql, params)).rows;
const rejects = (promise, code) => assert.rejects(promise, (e) => (assert.equal(e.code, code, e.message), true));

// Set up with 2026 as current, 2027 added: two schools with teachers (one of
// them inactive), one empty school, one teacher with no school.
async function world() {
  const db = new PGlite();
  for (const file of FILES) await db.exec(read(file));
  const id = async (sql, params) => (await one(db, sql, params)).id;
  const school = (name) => id("insert into schools (school_name) values ($1) returning id", [name]);
  const teacher = (s, status = 1) => id("insert into teachers (name, school_id, status) values ('T', $1, $2) returning id", [s, status]);
  const a = await school("A");
  const b = await school("B");
  await school("Empty");
  const active = await teacher(a);
  const inactive = await teacher(b, 0);
  const homeless = await teacher(null);
  await db.query("select initialize_school_years(2026)");
  await db.query("select add_school_year(2027, null, 0)");
  return { db, a, b, active, inactive, homeless, teacher };
}

const preview = async (db, to) => (await one(db, "select preview_school_year_rollover($1) as p", [to])).p;
const roll = async (db, from = 2026, to = 2027, schools = 3, teachers = 2) =>
  (await one(db, "select rollover_school_year($1, $2, null, $3, $4) as r", [from, to, schools, teachers])).r;
const state = async (db) =>
  JSON.stringify(
    await Promise.all(
      ["school_years", "teacher_school_years", "school_year_rollovers", "schools", "teachers", "reports", "school_year_stats", "teacher_year_stats"].map(
        (t) => all(db, `select to_jsonb(x) as x from ${t} x order by x::text`)
      )
    )
  );
const members = (db, start) =>
  all(
    db,
    `select a.teacher_id, a.school_id from teacher_school_years a join school_years y on y.id = a.school_year_id
      where y.start_year = $1 and a.ended_at is null order by a.teacher_id`,
    [start]
  );

test("set-up opens the previous year for late reviews", { skip }, async () => {
  const { db, a } = await world();
  assert.deepEqual((await all(db, "select start_year, is_current from school_years order by start_year")).map((y) => [y.start_year, y.is_current]), [
    [2025, false],
    [2026, true],
    [2027, false],
  ]);
  const r = await one(db, "insert into reports (school_id, date_of_assignment) values ($1, '2026-07-31') returning school_year_id", [a]);
  assert.equal(r.school_year_id, (await one(db, "select id from school_years where start_year = 2025")).id);
});

test("preview: counts, inactive teachers included, writes nothing", { skip }, async () => {
  const { db } = await world();
  const before = await state(db);
  assert.deepEqual(await preview(db, 2027), {
    from_start_year: 2026,
    to_start_year: 2027,
    problem: null,
    schools: 3,
    teachers: 2,
    inactive_teachers: 1,
    teachers_without_school: 1,
    reports_in_new_year: 0,
    unlinked_reports_in_new_year: 0,
  });
  assert.equal((await preview(db, 2030)).problem, "not_added");
  assert.equal((await preview(db, 2025)).problem, "not_later");
  assert.equal(await state(db), before);
});

test("rollover moves everyone at once, keeps the past and records the date", { skip }, async () => {
  const { db, a, b, active, inactive } = await world();
  const before = await members(db, 2026);
  await db.exec("set role service_role");
  const result = await roll(db);
  await db.exec("reset role");
  assert.deepEqual([result.schools, result.teachers, result.inactive_teachers, result.to_start_year], [3, 2, 1, 2027]);
  assert.ok(result.performed_at);
  assert.deepEqual(await members(db, 2027), [
    { teacher_id: active, school_id: a },
    { teacher_id: inactive, school_id: b },
  ]);
  assert.deepEqual(await members(db, 2026), before);
  assert.equal((await one(db, "select start_year from school_years where is_current")).start_year, 2027);
  const record = await one(
    db,
    `select f.start_year as f, t.start_year as t, r.performed_at, r.schools_count, r.teachers_count, r.inactive_teachers_count
       from school_year_rollovers r join school_years f on f.id = r.from_year_id join school_years t on t.id = r.to_year_id`
  );
  assert.deepEqual([record.f, record.t, record.schools_count, record.teachers_count, record.inactive_teachers_count], [2026, 2027, 3, 2, 1]);
  assert.ok(record.performed_at);
});

test("a failure part-way changes nothing at all", { skip }, async () => {
  const { db, inactive } = await world();
  // Fails on the SECOND teacher, after the first has been written.
  await db.exec(`create function boom() returns trigger language plpgsql as $$
    begin if new.teacher_id = ${inactive} then raise exception 'boom'; end if; return new; end $$;
    create trigger boom before insert on teacher_school_years for each row execute function boom();`);
  const before = await state(db);
  await rejects(roll(db), "P0001");
  assert.equal(await state(db), before);
  // And a failure at the very last statement, after the current year was switched.
  await db.exec("drop trigger boom on teacher_school_years; alter table school_year_rollovers add constraint boom check (from_year_id is null)");
  await rejects(roll(db), "23514");
  assert.equal(await state(db), before);
});

test("repeated, stale and invalid requests are refused without a change", { skip }, async () => {
  const { db, a, teacher } = await world();
  let before = await state(db);
  await rejects(roll(db, 2026, 2030), "GTV03");
  await rejects(roll(db, 2026, 2026), "GTV04");
  await rejects(roll(db, 2026, 2025), "GTV04");
  await rejects(roll(db, 2025, 2027), "GTV02");
  await rejects(roll(db, 2026, 2027, 3, 1), "GTV05");
  await rejects(roll(db, 2026, 2027, 2, 2), "GTV05");
  assert.equal(await state(db), before);

  // A teacher added after the preview: the confirmed numbers no longer hold.
  await teacher(a);
  before = await state(db);
  await rejects(roll(db), "GTV05");
  assert.equal(await state(db), before);

  await roll(db, 2026, 2027, 3, 3);
  before = await state(db);
  await rejects(roll(db, 2026, 2027, 3, 3), "GTV02"); // the same request again
  await rejects(roll(db, 2027, 2027, 3, 3), "GTV04");
  assert.equal((await preview(db, 2027)).problem, "not_later");
  assert.equal(await state(db), before);
});

test("before set-up there is nothing to roll over", { skip }, async () => {
  const db = new PGlite();
  for (const file of FILES) await db.exec(read(file));
  await db.query("insert into school_years (start_year) values (2027)");
  assert.equal((await preview(db, 2027)).problem, "not_set_up");
  await rejects(roll(db, 2026, 2027, 0, 0), "GTV01");
});

test("a new year starts clean; late reviews and transfers stay in their own year", { skip }, async () => {
  const { db, a, b, active } = await world();
  const review = (date) =>
    db.query(
      `insert into reports (school_id, teacher_id, date_of_assignment, rating_version,
         rating_classroom_behavior, rating_lesson_preparedness, rating_classroom_management, rating_classroom_tidiness,
         rating_student_engagement, rating_staff_friendliness, rating_school_cleanliness, rating_support_level,
         rating_school_leadership, rating_welcoming_school_environment,
         return_to_school, return_to_teacher, status, published_at, rating_aggregated_at)
       values ($1, $2, $3, 2, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 1, 1, 2, now(), now())`,
      [a, active, date]
    );
  const views = async () => [
    await one(db, "select rating_review_count as n, rating_avg as r from schools_current_year where id = $1", [a]),
    await one(db, "select rating_review_count as n, rating_avg as r from teachers_current_year where id = $1", [active]),
  ];
  const yearCounts = async (table, column, id) =>
    (await all(db, `select y.start_year, s.total_reports::int as n from ${table} s join school_years y on y.id = s.school_year_id where s.${column} = $1 order by 1`, [id]))
      .map((r) => [r.start_year, r.n]);

  await review("2026-10-01");
  assert.deepEqual((await views()).map((v) => v.n), [1, 1]);
  await roll(db);
  assert.deepEqual(await views(), [{ n: 0, r: null }, { n: 0, r: null }]);

  await review("2027-05-01"); // late review for the year just closed
  assert.deepEqual((await views()).map((v) => v.n), [0, 0]);
  assert.deepEqual(await yearCounts("school_year_stats", "school_id", a), [[2026, 2]]);
  assert.deepEqual(await yearCounts("teacher_year_stats", "teacher_id", active), [[2026, 2]]);

  await db.query("update teachers set school_id = $1 where id = $2", [b, active]);
  assert.deepEqual((await members(db, 2026)).find((m) => m.teacher_id === active), { teacher_id: active, school_id: a });
  assert.deepEqual((await members(db, 2027)).find((m) => m.teacher_id === active), { teacher_id: active, school_id: b });
  assert.equal((await one(db, "select count(*)::int as n from reports where school_id = $1", [b])).n, 0);
});

test("a review linked before the rollover counts for its year and shows once rolled over", { skip }, async () => {
  const { db, a, active } = await world();
  const add = (teacher, name) =>
    db.query(
      `insert into reports (school_id, teacher_id, teacher_name, date_of_assignment, rating_version,
         rating_classroom_behavior, rating_lesson_preparedness, rating_classroom_management, rating_classroom_tidiness,
         rating_student_engagement, rating_staff_friendliness, rating_school_cleanliness, rating_support_level,
         rating_school_leadership, rating_welcoming_school_environment,
         return_to_school, return_to_teacher, status, published_at, rating_aggregated_at)
       values ($1, $2, $3, '2027-08-15', 2, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 1, 1, 2, now(), now())`,
      [a, teacher, name]
    );
  await add(active, "T");
  await add(null, "Two Of Us");

  const p = await preview(db, 2027);
  assert.deepEqual([p.reports_in_new_year, p.unlinked_reports_in_new_year], [2, 1]);

  const shown = () => one(db, "select rating_review_count::int as n from teachers_current_year where id = $1", [active]);
  const stats = () =>
    all(db, `select y.start_year, s.total_reports::int as n from teacher_year_stats s
       join school_years y on y.id = s.school_year_id where s.teacher_id = $1`, [active]);
  assert.equal((await shown()).n, 0); // not the current year yet
  assert.deepEqual(await stats(), [{ start_year: 2027, n: 1 }]);

  await roll(db);
  assert.equal((await shown()).n, 1);
  assert.deepEqual(await stats(), [{ start_year: 2027, n: 1 }]);
  // The rollover guesses nobody for the unlinked one.
  assert.equal((await one(db, "select count(*)::int as n from reports where teacher_id is null")).n, 1);
});

test("the list views are closed to the public API roles", { skip }, async () => {
  const { db } = await world();
  await db.exec("set role anon");
  await rejects(db.query("select 1 from schools_current_year"), "42501");
  await rejects(db.query("select 1 from teachers_current_year"), "42501");
  await rejects(db.query("select preview_school_year_rollover(2027)"), "42501");
  await rejects(db.query("select rollover_school_year(2026, 2027, null, 3, 2)"), "42501");
  // Supabase grants the service role these by default; the test schema does not.
  await db.exec("reset role; grant select on schools, teachers to service_role; set role service_role");
  assert.equal((await all(db, "select id from schools_current_year")).length, 3);
});

test("H3: only the very next year can be rolled into", { skip }, async () => {
  const { db } = await world();
  await db.query("select add_school_year(2028, null, 0)");
  const before = await state(db);
  assert.equal((await preview(db, 2028)).problem, "not_next");
  assert.equal((await preview(db, 2027)).problem, null);
  await rejects(roll(db, 2026, 2028), "GTV04");
  assert.equal(await state(db), before);
});

test("H1: the current-year teacher search reads the current year only", { skip }, async () => {
  const { db, a, active } = await world();
  await db.query("update teachers set name = 'Rated', risk = 'High', rating_review_count = 9, rating_sum = 9 where id = $1", [active]);
  const search = async (risk) =>
    (await one(db, "select admin_search_teachers_current_year('Rated', null, null, $1, 1, 10) as r", [risk])).r;
  // All-years figures say High; this year has no reviews yet.
  assert.equal((await search("High")).pagination.total, 0);
  const [clean] = (await search(null)).teachers;
  assert.deepEqual([clean.risk, clean.total_reports, clean.rating_avg], [null, 0, null]);

  await db.query(
    `insert into teacher_year_stats (teacher_id, school_year_id, risk, rating_sum, rating_review_count)
     select $1, id, 'High', 6, 3 from school_years where is_current`,
    [active]
  );
  const [row] = (await search("High")).teachers;
  assert.deepEqual([row.id, row.total_reports, Number(row.rating_avg), row.schools.id], [active, 3, 2, a]);
});

test("H4: a wrongly entered school is replaced, with a copy kept", { skip }, async () => {
  const { db, a, b, active, inactive } = await world();
  await db.query("update teachers set name = 'Namesake' where id = $1", [inactive]); // already at B
  await db.exec("set role service_role");
  await db.query("select correct_teacher_school($1, $2, $3, null, 'typo')", [active, a, b]);
  await db.exec("reset role");
  assert.deepEqual(await all(db, "select school_id, ended_at from teacher_school_years where teacher_id = $1 and school_year_id = (select id from school_years where is_current)", [active]), [
    { school_id: b, ended_at: null },
  ]);
  assert.equal((await one(db, "select school_id from teachers where id = $1", [active])).school_id, b);
  const copy = await one(db, "select from_school_id, to_school_id, reason, removed_record->>'school_id' as removed from teacher_school_corrections");
  assert.deepEqual(copy, { from_school_id: a, to_school_id: b, reason: "typo", removed: String(a) });
});

test("H4: undoing a mistaken transfer keeps the genuine school's record", { skip }, async () => {
  const { db, a, b, active } = await world();
  await db.query("update teachers set school_id = $1 where id = $2", [b, active]); // the mistake
  await db.query("select correct_teacher_school($1, $2, $3, null, 'wrong pick')", [active, b, a]);
  const rows = await all(db, "select school_id, ended_at from teacher_school_years where teacher_id = $1 and school_year_id = (select id from school_years where is_current)", [active]);
  assert.deepEqual(rows, [{ school_id: a, ended_at: null }]);
});

test("H4: refused, changing nothing, when anything depends on the school", { skip }, async () => {
  const { db, a, b, active, inactive, teacher } = await world();
  await db.query("update teachers set name = 'Other' where id = $1", [inactive]);
  const run = (from = a, to = b, reason = "r") => db.query("select correct_teacher_school($1, $2, $3, null, $4)", [active, from, to, reason]);
  const refused = async (code, ...args) => {
    const before = await state(db);
    await rejects(run(...args), code);
    assert.equal(await state(db), before, code);
  };
  await refused("GTC02", a, b, "  ");
  await refused("GTC03", b, a);
  await refused("GTC08", a, a);

  const twin = await teacher(b);
  await refused("GTC07");
  await db.query("update teachers set name = 'Other' where id = $1", [twin]);

  await db.query("insert into calendar_event (teacher_id, school_id) values ($1, $2)", [active, a]);
  await refused("GTC05");
  await db.query("delete from calendar_event");

  await db.query("insert into reports (school_id, teacher_id, date_of_assignment) values ($1, $2, '2026-10-01')", [a, active]);
  await refused("GTC04");
});

test("H4: works on a database without the Calendar table", { skip }, async () => {
  const { db, a, b, active, inactive } = await world();
  await db.query("update teachers set name = 'Namesake' where id = $1", [inactive]);
  await db.exec("drop table calendar_event cascade");
  await db.query("select correct_teacher_school($1, $2, $3, null, 'typo')", [active, a, b]);
  assert.equal((await one(db, "select school_id from teachers where id = $1", [active])).school_id, b);
});

test("H4: a school carried over from an earlier year is not removed", { skip }, async () => {
  const { db, a, b, active } = await world();
  await roll(db);
  await rejects(db.query("select correct_teacher_school($1, $2, $3, null, 'r')", [active, a, b]), "GTC06");
});

test("browse teachers: a past year lists that year's school and figures", { skip }, async () => {
  const { db, a, b, active, inactive } = await world();
  await roll(db);
  await db.query("update teachers set school_id = $1 where id = $2", [b, active]);
  const rows = async (start) =>
    all(db, "select id, school_id from teachers_by_year where school_year_id = (select id from school_years where start_year = $1) order by id", [start]);
  const at = (list, id) => list.find((r) => r.id === id)?.school_id;
  assert.equal(at(await rows(2026), active), a); // the year before the transfer
  assert.equal(at(await rows(2027), active), b);
  assert.equal((await rows(2027)).length, 2);
  assert.equal(at(await rows(2025), inactive), undefined); // no record that year
});

test("browse: the by-year list shows each year's own figures", { skip }, async () => {
  const { db, a } = await world();
  await db.query(
    `insert into school_year_stats (school_id, school_year_id, rating_sum, rating_review_count)
     select $1, id, 8, 2 from school_years where start_year = 2025`,
    [a]
  );
  const rows = async (start) =>
    all(db, "select rating_review_count as n, rating_avg from schools_by_year where id = $1 and school_year_id = (select id from school_years where start_year = $2)", [a, start]);
  assert.deepEqual((await rows(2025)).map((r) => [r.n, Number(r.rating_avg)]), [[2, 4]]);
  assert.deepEqual((await rows(2026)).map((r) => [r.n, r.rating_avg]), [[0, null]]);
});

test("by-year school: several transfers across and within years, and a year without one", { skip }, async () => {
  const { db, a, b, active, homeless } = await world();
  const c = (await one(db, "insert into schools (school_name) values ('C') returning id")).id;
  const move = (to) => db.query("update teachers set school_id = $1 where id = $2", [to, active]);
  await roll(db, 2026, 2027, 4); // 2026 at A; C makes four schools
  await move(b);
  await move(c); // two moves inside 2027: the school they ended up at
  const at = async (id, start) =>
    (await one(db, "select school_id from teachers_by_year where id = $1 and school_year_id = (select id from school_years where start_year = $2)", [id, start]))?.school_id;
  assert.equal(await at(active, 2026), a);
  assert.equal(await at(active, 2027), c);
  assert.equal(await at(active, 2025), undefined);
  assert.equal(await at(homeless, 2026), undefined);
});
