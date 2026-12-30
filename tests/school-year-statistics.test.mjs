// Milestone 2 Phase 3: per-year statistics, teacher history across schools and
// linking an unlinked review. Same in-memory engine as school-years-db.test.mjs
// (PGLITE_DIR); no server, env vars or network.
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

const one = async (db, sql, params) => (await db.query(sql, params)).rows[0];
const all = async (db, sql, params) => (await db.query(sql, params)).rows;
const school = async (db, name) => (await one(db, "insert into schools (school_name) values ($1) returning id", [name])).id;
const teacher = async (db, schoolId) =>
  (await one(db, "insert into teachers (name, school_id, status) values ('T', $1, 1) returning id", [schoolId])).id;
const rejects = (promise, code) => assert.rejects(promise, (e) => (assert.equal(e.code, code, e.message), true));

// A published new-format report. stars = every answer; back = return_to_*.
async function review(db, schoolId, teacherId, date, { stars = 5, back = 1, count = true } = {}) {
  const ten = Array(10).fill(stars).join(",");
  const { id } = await one(
    db,
    `insert into reports (school_id, teacher_id, date_of_assignment, status, published_at, rating_version,
       return_to_school, return_to_teacher, "AI_sentiment", "AI_riskLevel",
       rating_classroom_behavior, rating_lesson_preparedness, rating_classroom_management, rating_classroom_tidiness,
       rating_student_engagement, rating_staff_friendliness, rating_school_cleanliness, rating_support_level,
       rating_school_leadership, rating_welcoming_school_environment)
     values ($1, $2, $3, 2, now(), 2, $4, $4, 'Positive', 'Low', ${ten}) returning id`,
    [schoolId, teacherId, date, back]
  );
  if (count) await db.query("select apply_report_aggregates($1, '2026-10-01')", [id]);
  return id;
}

const COUNTERS =
  "total_reports, rating_review_count, rating_sum::float8 as rating_sum, rating_avg::float8 as rating_avg, risk, " +
  "return_to_teacher_percentage::float8 as pct, teacher_yes, teacher_no, teacher_maybe, high_risk_reports, high_risk_percentage";
const lifetime = (db, id) => one(db, `select ${COUNTERS} from teachers where id = $1`, [id]);
const teacherYears = (db, id) =>
  all(db, `select y.start_year, ${COUNTERS} from teacher_year_stats s join school_years y on y.id = s.school_year_id
            where teacher_id = $1 order by y.start_year`, [id]);
const schoolYears = (db, id) =>
  all(db, `select y.start_year, s.total_reports, s.rating_sum::float8 as rating_sum, s.calculated_risk, s.school_yes, s.school_no
             from school_year_stats s join school_years y on y.id = s.school_year_id
            where school_id = $1 order by y.start_year`, [id]);
const link = async (db, reportId, teacherId, note = null) =>
  (await one(db, "select link_report_teacher($1, $2, null, $3) as r", [reportId, teacherId, note])).r;

let db, a, b, t;

before(async () => {
  if (skip) return;
  db = new PGlite();
  await db.exec(read("tests/helpers/school-year-base-schema.sql"));
  for (const file of EARLIER) await db.exec(read(file));
  a = await school(db, "A");
  b = await school(db, "B");
  t = await teacher(db, a);
  await db.exec(read(MIGRATION));
});

test("ratings counted before set-up get their year's statistics during set-up", { skip }, async () => {
  await review(db, a, t, "2026-09-01", { stars: 5, back: 1 });
  assert.equal((await one(db, "select count(*)::int as n from teacher_year_stats")).n, 0);
  await db.query("select initialize_school_years(2026)");
  const [year] = await teacherYears(db, t);
  const { start_year, ...stats } = year;
  assert.equal(start_year, 2026);
  assert.deepEqual(stats, await lifetime(db, t));
});

test("teacher statistics combine schools; school statistics stay their own", { skip }, async () => {
  await db.query("update teachers set school_id = $1 where id = $2", [b, t]);
  await review(db, b, t, "2026-10-01", { stars: 3, back: 2 });
  const [year] = await teacherYears(db, t);
  const { start_year, ...stats } = year;
  assert.equal(stats.total_reports, 2);
  assert.deepEqual(stats, await lifetime(db, t));
  assert.deepEqual(await schoolYears(db, a), [{ start_year: 2026, total_reports: 1, rating_sum: 5, calculated_risk: "Low", school_yes: 1, school_no: 0 }]);
  assert.deepEqual(await schoolYears(db, b), [{ start_year: 2026, total_reports: 1, rating_sum: 3, calculated_risk: "Medium", school_yes: 0, school_no: 1 }]);
});

test("an uncounted or feedback-only report is in no statistics", { skip }, async () => {
  const before_ = [await teacherYears(db, t), await schoolYears(db, a)];
  await review(db, a, t, "2026-10-02", { count: false });
  const guest = (await one(db, "insert into users (role) values ('guest_teacher') returning id")).id;
  const feedbackOnly = (await one(db,
    "insert into reports (school_id, teacher_id, date_of_assignment, feedback_only, user_id) values ($1, $2, '2026-10-03', true, $3) returning id",
    [a, t, guest])).id;
  assert.deepEqual([await teacherYears(db, t), await schoolYears(db, a)], before_);
  await db.query("update reports set teacher_id = null where id = $1", [feedbackOnly]);
  await rejects(link(db, feedbackOnly, t, "x"), "GTL02");
});

let late;
test("an unlinked late review counts for its school and year only", { skip }, async () => {
  // Set-up already added the previous year, so it takes late reviews.
  assert.ok((await one(db, "select 1 as y from school_years where start_year = 2025")).y);
  const teacherBefore = await lifetime(db, t);
  late = await review(db, a, null, "2025-11-01", { stars: 1, back: 2 });
  assert.deepEqual(await lifetime(db, t), teacherBefore);
  assert.equal((await teacherYears(db, t)).length, 1);
  assert.deepEqual((await schoolYears(db, a)).map((r) => [r.start_year, r.total_reports]), [[2025, 1], [2026, 1]]);
});

test("linking needs a record or written evidence, then counts exactly once", { skip }, async () => {
  const schoolBefore = await schoolYears(db, a);
  await rejects(link(db, late, t), "GTL04");
  await rejects(link(db, late, t, "   "), "GTL04");
  await rejects(link(db, late, 999999, "x"), "GTL03");
  await rejects(link(db, 999999, t, "x"), "GTL00");

  const result = await link(db, late, t, "Signed timesheet");
  assert.deepEqual(result, { linked: true, counted: true, had_employment_record: false, teacher_total_reports: 3 });
  await rejects(link(db, late, t, "again"), "GTL01");

  const total = await lifetime(db, t);
  assert.equal(total.total_reports, 3);
  assert.equal(total.rating_sum, 9);
  assert.equal(total.risk, "Medium");
  assert.equal(total.teacher_no, 2);
  assert.equal(Math.round(total.pct * 100) / 100, 33.33);
  const years = await teacherYears(db, t);
  assert.deepEqual(years.map((y) => [y.start_year, y.total_reports, y.risk]), [[2025, 1, "High"], [2026, 2, "Low"]]);
  assert.deepEqual(await schoolYears(db, a), schoolBefore);
  assert.equal((await one(db, "select note from report_teacher_link_events where report_id = $1", [late])).note, "Signed timesheet");
  // No employment history is invented.
  assert.equal((await one(db, "select count(*)::int as n from teacher_school_years where school_year_id = (select id from school_years where start_year = 2025)")).n, 0);
});

test("linking an uncounted report leaves counting to approval", { skip }, async () => {
  const other = await teacher(db, a);
  const pending = await review(db, a, null, "2026-11-01", { count: false });
  const result = await link(db, pending, other);
  assert.deepEqual(result, { linked: true, counted: false, had_employment_record: true, teacher_total_reports: null });
  assert.equal((await lifetime(db, other)).total_reports, null);
  await db.query("select apply_report_aggregates($1, '2026-11-01')", [pending]);
  assert.equal((await lifetime(db, other)).total_reports, 1);
  assert.equal((await teacherYears(db, other))[0].total_reports, 1);

  await db.query("delete from reports where id = $1", [pending]);
  assert.deepEqual(await teacherYears(db, other), []);
});

test("linking and statistics are closed to the public API roles", { skip }, async () => {
  for (const role of ["anon", "authenticated"]) {
    await db.exec(`set role ${role}`);
    await rejects(db.query("select link_report_teacher(1, 1)"), "42501");
    await rejects(db.query("select refresh_school_year_stats(1, 1)"), "42501");
    await rejects(db.query("select * from report_teacher_link_events"), "42501");
    await db.exec("reset role");
  }
  const free = await review(db, a, null, "2026-12-01", { count: false });
  // The test base schema grants the API role nothing on the old tables.
  await db.exec("set role service_role");
  assert.equal((await link(db, free, t, "x")).linked, true);
  await db.exec("reset role");
});

const correct = async (db, reportId, expected, next, note = "Checked the timesheet") =>
  (await one(db, "select correct_report_teacher_link($1, $2, $3, null, $4) as r", [reportId, expected, next, note])).r;
const figures = async (id) => [await lifetime(db, id), await teacherYears(db, id)];
const events = (reportId) =>
  all(db, `select action, previous_teacher_id as previous, new_teacher_id as next, note, removed_summary
             from report_teacher_link_events where report_id = $1 order by id`, [reportId]);

test("removing a wrong link restores the teacher's figures and removes their summary", { skip }, async () => {
  const wrong = await teacher(db, a);
  await review(db, a, wrong, "2026-09-05", { stars: 4, back: 3 });
  const report = await review(db, a, null, "2026-09-06", { stars: 1, back: 2 });
  const before_ = await figures(wrong);
  const schoolBefore = await schoolYears(db, a);
  await link(db, report, wrong);
  await db.query("update teachers set ai_summary = 'ABOUT BOTH' where id = $1", [wrong]);
  await db.query("update teacher_year_stats set ai_summary = 'YEAR BOTH' where teacher_id = $1", [wrong]);

  const result = await correct(db, report, wrong, null);
  assert.equal(result.summaries_removed, true);
  assert.deepEqual(await figures(wrong), before_);
  assert.deepEqual(await schoolYears(db, a), schoolBefore);
  assert.equal((await one(db, "select teacher_id from reports where id = $1", [report])).teacher_id, null);
  const texts = await one(db, `select t.ai_summary as lifetime, s.ai_summary as year from teachers t
                                 join teacher_year_stats s on s.teacher_id = t.id where t.id = $1`, [wrong]);
  assert.deepEqual(texts, { lifetime: null, year: null });
  assert.deepEqual(await events(report), [
    { action: "linked", previous: null, next: wrong, note: null, removed_summary: null },
    { action: "unlinked", previous: wrong, next: null, note: "Checked the timesheet",
      removed_summary: { lifetime: "ABOUT BOTH", year: "YEAR BOTH" } },
  ]);

  await rejects(correct(db, report, wrong, null), "GTL05");
  assert.equal((await link(db, report, wrong)).linked, true, "can be linked again");
});

test("moving a link gives the review to the right teacher once", { skip }, async () => {
  const from = await teacher(db, a);
  const to = await teacher(db, b);
  const report = await review(db, a, null, "2026-09-07", { stars: 2, back: 2 });
  await link(db, report, from);

  await rejects(correct(db, report, to, to), "GTL08");
  await rejects(correct(db, report, from, from), "GTL07");
  await rejects(correct(db, report, from, to, "  "), "GTL06");
  await rejects(correct(db, report, from, 999999), "GTL03");

  const result = await correct(db, report, from, to);
  assert.equal(result.new_teacher_total_reports, 1);
  const old = await lifetime(db, from);
  assert.deepEqual([old.total_reports, old.rating_sum, old.risk, old.pct, old.teacher_no], [0, 0, null, 0, 0]);
  assert.deepEqual(await teacherYears(db, from), []);
  const fresh = await lifetime(db, to);
  assert.deepEqual([fresh.total_reports, fresh.rating_sum, fresh.risk, fresh.teacher_no], [1, 2, "High", 1]);
  assert.equal((await teacherYears(db, to))[0].total_reports, 1);
});

test("a summary started before a correction is not saved", { skip }, async () => {
  const from = await teacher(db, a);
  const report = await review(db, a, null, "2026-09-09");
  await link(db, report, from);
  const save = async (year, text, seen) =>
    (await one(db, "select save_teacher_summary($1, $2, $3, $4) as n", [from, year, text, seen])).n;
  const mark = async () =>
    Number((await one(db, "select coalesce(max(id), 0) as m from report_teacher_link_events where previous_teacher_id = $1", [from])).m);
  const y = (await one(db, "select id from school_years where start_year = 2026")).id;

  const before_ = await mark();
  await db.exec("set role service_role");
  assert.equal(await save(null, "CURRENT", before_), 1);
  await db.exec("reset role");
  await correct(db, report, from, null);
  assert.equal(await save(null, "OLD TEXT", before_), -1);
  assert.equal(await save(y, "OLD TEXT", before_), -1);
  assert.equal((await one(db, "select ai_summary from teachers where id = $1", [from])).ai_summary, null);
  // Written from what is left: saved.
  assert.equal(await save(null, "REMAINING", await mark()), 1);
  await db.exec("set role anon");
  await rejects(db.query("select save_teacher_summary(1, null, 'x', 0)"), "42501");
  await db.exec("reset role");
});

test("only an administrator's link can be corrected, and the audit trail cannot be rewritten", { skip }, async () => {
  const chosen = await teacher(db, a);
  const submitted = await review(db, a, chosen, "2026-09-08");
  await rejects(correct(db, submitted, chosen, null), "GTL05");
  await db.exec("set role service_role");
  assert.ok((await all(db, "select * from report_teacher_link_events")).length > 0);
  for (const sql of [
    "update report_teacher_link_events set note = 'x'",
    "delete from report_teacher_link_events",
    "insert into report_teacher_link_events (report_id, action) values (1, 'linked')",
    "select teacher_remove_report(1, 1::smallint, 1)",
  ]) await rejects(db.query(sql), "42501");
  await db.exec("reset role");
  for (const role of ["anon", "authenticated"]) {
    await db.exec(`set role ${role}`);
    await rejects(db.query("select correct_report_teacher_link(1, 1, null, null, 'x')"), "42501");
    await db.exec("reset role");
  }
});

test("rollback is refused while a teacher link is recorded", { skip }, async () => {
  await assert.rejects(db.exec(read(ROLLBACK)), /teacher link record/);
  await db.exec("rollback");
});
