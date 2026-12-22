// Run with: node --experimental-strip-types --test tests/public-api-exposure.test.mjs
//
// Public (unauthenticated) endpoints return only the columns their pages use:
// no internal counters (rating_sum, high_risk_*, yes/no/maybe counters), no
// AI-summary failure details, no admin-only data. Routes run against the
// recording FAKE Supabase client; the requested column lists are checked, and
// the profile routes' response shape is checked against a full database row.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";

register("./helpers/alias-loader.mjs", import.meta.url);

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const req = (url) => Object.assign(new Request(url), { nextUrl: new URL(url) });
const ctx = (id) => ({ params: Promise.resolve({ id: String(id) }) });

// Everything the database could hold, including every internal column.
const FULL_TEACHER = {
  id: 7, name: "Ms. Rivera", school_id: 3, city: "Austin", state: "TX", zipcode: "78701", subject: "Math", status: 1,
  avg_rating: 4.5, total_reports: 5, rating_avg: 3.86, rating_review_count: 3, display_avg_rating: 3.86, risk: "Medium",
  rating_sum: 11.6, high_risk_reports: 2, high_risk_percentage: 40, return_to_teacher_percentage: 70,
  teacher_yes: 3, teacher_no: 1, teacher_maybe: 1, ai_summary: "Admin-facing risk summary", calculated_risk: "Medium",
  schools: { school_name: "Oak Elementary" },
};
const FULL_SCHOOL = {
  id: 3, school_name: "Oak Elementary", city: "Austin", state: "TX", zipcode: "78701", street_address: "1 Main", grade_level: ["Elementary"],
  school_association: "School District", school_district_name: "Austin ISD", avg_rating: 4.2, total_reports: 5, total_reviews: 5,
  rating_avg: 3.6, rating_review_count: 2, positive_reports: 3, neutral_reports: 1, negative_reports: 1, rating_sum: 7.2,
  school_yes: 3, school_no: 1, school_maybe: 1, teacher_yes: 2, teacher_no: 2, teacher_maybe: 1, high_risk_reports: 1,
  calculated_risk: "Medium", ai_summary: "School summary", rating_aggregation_attempts: 0,
};

// Internal columns that no public response may request.
const FORBIDDEN = ["rating_sum", "high_risk_reports", "high_risk_percentage", "ai_summary_school_error", "ai_summary_teacher_error", "ai_summary_failed_at", "rating_aggregated_at", "rating_aggregation_attempts", "rating_aggregation_last_attempt_at", "user_id"];

const selectOf = (q) => q.steps.find((s) => s[0] === "select")?.[1];
const cols = (sel) => sel.replace(/\s+/g, " ").replace(/schools\s*\(\s*school_name\s*\)/, "schools").split(",").map((c) => c.trim()).filter(Boolean);

// The fake cannot project columns, so rows are cut down here exactly as the
// database would, from the select list the route actually asked for.
function project(row, sel) {
  const wanted = cols(sel);
  return Object.fromEntries(Object.entries(row).filter(([k]) => wanted.includes(k)));
}

async function run(GET, url, answer, args = []) {
  globalThis.__t = { log: [], answer };
  const res = await GET(req(url), ...args);
  return { res, body: await res.json(), log: globalThis.__t.log };
}

// ── /api/teachers (GET) ─────────────────────────────────────────────────────

test("/api/teachers GET (public pickers) asks only for id, name, school_id", async () => {
  const { GET, TEACHER_LIST_COLUMNS } = await import("../app/api/teachers/route.ts");
  const { log } = await run(GET, "http://x/api/teachers?school_id=3", () => ({ data: [], count: 0, error: null }));
  const sel = selectOf(log.find((q) => q.table === "teachers"));
  assert.equal(sel, TEACHER_LIST_COLUMNS);
  assert.deepEqual(cols(sel), ["id", "name", "school_id"]);
  for (const c of [...FORBIDDEN, "risk", "avg_rating", "rating_avg", "rating_review_count", "ai_summary", "teacher_yes", "return_to_teacher_percentage"]) assert.ok(!cols(sel).includes(c), c);
});

test("/api/teachers GET keeps search, status, ordering, range and response shape; the risk filter is ignored", async () => {
  const { GET } = await import("../app/api/teachers/route.ts");
  const { body, log } = await run(GET, "http://x/api/teachers?school_id=3&search=ri&status=Active&risk=High&page=2&limit=5", () => ({ data: [{ id: 1 }], count: 11, error: null }));
  const q = log.find((x) => x.table === "teachers");
  const has = (n, ...a) => q.steps.some((s) => s[0] === n && a.every((v, i) => JSON.stringify(s[i + 1]) === JSON.stringify(v)));
  assert.ok(has("eq", "school_id", "3") && has("ilike", "name", "%ri%") && has("eq", "status", 1));
  assert.ok(!q.steps.some((s) => s[0] === "eq" && s[1] === "risk"), "public endpoint must not filter by risk");
  assert.ok(has("order", "name", { ascending: true }) && has("order", "id", { ascending: true }) && has("range", 5, 9));
  assert.deepEqual(Object.keys(body).sort(), ["hasMore", "pagination", "success", "teachers"]);
  assert.deepEqual(body.pagination, { page: 2, limit: 5, total: 11, totalPages: 3 });
  assert.equal(body.hasMore, true);
});

test("/api/teachers GET still requires school_id and never leaks risk through a projected row", async () => {
  const { GET } = await import("../app/api/teachers/route.ts");
  const missing = await run(GET, "http://x/api/teachers", () => ({ data: [], count: 0, error: null }));
  assert.equal(missing.res.status, 400);
  const { body } = await run(GET, "http://x/api/teachers?school_id=3", (q) => ({ data: [project(FULL_TEACHER, selectOf(q))], count: 1, error: null }));
  assert.deepEqual(Object.keys(body.teachers[0]).sort(), ["id", "name", "school_id"]);
});

// ── /api/schoolSearch ───────────────────────────────────────────────────────

test("/api/schoolSearch asks only for picker columns and keeps its behaviour", async () => {
  const { GET, SCHOOL_SEARCH_COLUMNS } = await import("../app/api/schoolSearch/route.ts");
  const { body, log } = await run(GET, "http://x/api/schoolSearch?search=oak&state=TX", () => ({ data: [{ id: 3 }], count: 1, error: null }));
  const q = log.find((x) => x.table === "schools");
  assert.equal(selectOf(q), SCHOOL_SEARCH_COLUMNS);
  for (const c of ["id", "school_name", "city", "state", "street_address", "zipcode", "school_association", "school_district_name", "grade_level"]) assert.ok(cols(SCHOOL_SEARCH_COLUMNS).includes(c), c);
  for (const c of [...FORBIDDEN, "ai_summary", "calculated_risk", "school_yes", "teacher_yes", "sentiment"]) assert.ok(!cols(SCHOOL_SEARCH_COLUMNS).includes(c), c);
  assert.ok(q.steps.some((s) => s[0] === "ilike" && s[1] === "school_name") && q.steps.some((s) => s[0] === "eq" && s[1] === "state" && s[2] === "TX"));
  assert.equal(body.success, true);
  assert.deepEqual(body.schools, [{ id: 3 }]);
});

// ── /api/view-teacher/[id] ──────────────────────────────────────────────────

test("/api/view-teacher: explicit columns; response has what the profile and prefill use, nothing internal", async () => {
  const { GET } = await import("../app/api/view-teacher/[id]/route.ts");
  const answer = (q) => (q.table === "teachers" ? { data: project(FULL_TEACHER, selectOf(q)), error: null } : { count: 2, data: null, error: null });
  const { body, log } = await run(GET, "http://x/api/view-teacher/7", answer, [ctx(7)]);
  const sel = selectOf(log.find((q) => q.table === "teachers"));
  assert.notEqual(sel.trim(), "*");
  assert.ok(!/\*/.test(sel));
  for (const c of FORBIDDEN) assert.ok(!cols(sel).includes(c), c);
  const t = body.teacher;
  // consumed by app/teacher/[id]/page.tsx and the Submit Report prefill
  for (const k of ["id", "name", "school_id", "schools", "city", "state", "total_reports", "rating_avg", "rating_review_count", "total_reviews",
    "return_to_teacher_yes_percentage", "return_to_teacher_no_percentage", "return_to_teacher_maybe_percentage", "positive_reports", "negative_reports", "neutral_reports"]) assert.ok(k in t, k);
  assert.equal(t.rating_avg, 3.86);
  assert.equal(t.rating_review_count, 3);
  // Total Reports is the live published version-2 count, not the stored all-versions counter (5).
  assert.equal(t.total_reports, 2);
  assert.equal(t.total_reviews, 2);
  assert.equal(t.schools.school_name, "Oak Elementary");
  assert.deepEqual([t.return_to_teacher_yes_percentage, t.return_to_teacher_no_percentage, t.return_to_teacher_maybe_percentage], [60, 20, 20]);
  // avg_rating is the legacy rating: never part of the public profile response.
  for (const k of [...FORBIDDEN, "avg_rating", "display_avg_rating", "teacher_yes", "teacher_no", "teacher_maybe", "ai_summary", "risk"]) assert.ok(!(k in t), `leaked ${k}`);
});

test("/api/view-teacher: a teacher with no answers still gets 0% and the report counts stay live published counts", async () => {
  const { GET } = await import("../app/api/view-teacher/[id]/route.ts");
  const answer = (q) => (q.table === "teachers" ? { data: project({ ...FULL_TEACHER, teacher_yes: null, teacher_no: null, teacher_maybe: null }, selectOf(q)), error: null } : { count: 4, data: null, error: null });
  const { body, log } = await run(GET, "http://x/api/view-teacher/7", answer, [ctx(7)]);
  assert.equal(body.teacher.return_to_teacher_yes_percentage, 0);
  const reports = log.filter((q) => q.table === "reports");
  assert.equal(reports.length, 4);
  for (const q of reports) {
    assert.ok(q.steps.some((s) => s[0] === "eq" && s[1] === "status" && s[2] === 2));
    assert.ok(q.steps.some((s) => s[0] === "eq" && s[1] === "feedback_only" && s[2] === false));
    assert.ok(q.steps.some((s) => s[0] === "not" && s[1] === "published_at"));
  }
});

// ── /api/view-school/[id] ───────────────────────────────────────────────────

test("/api/view-school: explicit columns; response has what the profile and prefill use, nothing internal", async () => {
  const { GET } = await import("../app/api/view-school/[id]/route.ts");
  const { body, log } = await run(GET, "http://x/api/view-school/3", (q) => ({ data: project(FULL_SCHOOL, selectOf(q)), error: null }), [ctx(3)]);
  const sel = selectOf(log.find((q) => q.table === "schools"));
  assert.ok(!/\*/.test(sel));
  for (const c of FORBIDDEN) assert.ok(!cols(sel).includes(c), c);
  assert.ok(!cols(sel).includes("ai_summary") && !cols(sel).includes("calculated_risk"));
  const s = body.school;
  for (const k of ["id", "school_name", "city", "state", "grade_level", "school_association", "school_district_name", "total_reports", "total_reviews", "rating_avg", "rating_review_count",
    "positive_reports", "neutral_reports", "negative_reports", "return_to_school_yes_percentage", "return_to_school_no_percentage", "return_to_school_maybe_percentage",
    "return_to_teacher_yes_percentage", "return_to_teacher_no_percentage", "return_to_teacher_maybe_percentage"]) assert.ok(k in s, k);
  assert.deepEqual([s.return_to_school_yes_percentage, s.return_to_school_no_percentage, s.return_to_school_maybe_percentage], [60, 20, 20]);
  assert.deepEqual([s.return_to_teacher_yes_percentage, s.return_to_teacher_no_percentage, s.return_to_teacher_maybe_percentage], [40, 40, 20]);
  assert.equal(s.rating_avg, 3.6);
  assert.equal(s.rating_review_count, 2);
  for (const k of [...FORBIDDEN, "school_yes", "school_no", "school_maybe", "teacher_yes", "teacher_no", "teacher_maybe", "ai_summary", "calculated_risk", "high_risk_reports"]) assert.ok(!(k in s), `leaked ${k}`);
});

test("/api/view-school: unknown school is still a 404", async () => {
  const { GET } = await import("../app/api/view-school/[id]/route.ts");
  const { res } = await run(GET, "http://x/api/view-school/9", () => ({ data: null, error: { message: "none" } }), [ctx(9)]);
  assert.equal(res.status, 404);
});

// ── /api/browse-teachers and /api/browse-schools ────────────────────────────

test("/api/browse-teachers asks only for the card's columns; filters, sort, range unchanged", async () => {
  const { GET } = await import("../app/api/browse-teachers/route.ts");
  const { log } = await run(GET, "http://x/api/browse-teachers?rating=4&state=TX&page=2&limit=10", () => ({ data: [], count: 0, error: null }));
  const q = log.find((x) => x.table === "teachers");
  const sel = selectOf(q);
  assert.ok(!/\*/.test(sel));
  for (const c of ["id", "name", "school_id", "city", "state", "risk", "rating_avg", "rating_review_count", "return_to_teacher_percentage", "ai_summary", "schools"]) assert.ok(cols(sel).includes(c), c);
  for (const c of [...FORBIDDEN, "avg_rating", "display_avg_rating", "teacher_yes", "teacher_no", "teacher_maybe", "calculated_risk"]) assert.ok(!cols(sel).includes(c), c);
  assert.ok(q.steps.some((s) => s[0] === "gte" && s[1] === "rating_avg" && s[2] === 4));
  assert.ok(q.steps.some((s) => s[0] === "gt" && s[1] === "rating_review_count" && s[2] === 0));
  assert.deepEqual(q.steps.filter((s) => s[0] === "order").map((s) => s[1]), ["name", "rating_avg", "rating_review_count", "id"]);
  assert.deepEqual(q.steps.find((s) => s[0] === "range").slice(1), [10, 19]);
});

test("/api/browse-schools already lists explicit columns, none internal", () => {
  const src = read("app/api/browse-schools/route.ts");
  const sel = src.slice(src.indexOf('.select(\n'), src.indexOf("{ count"));
  assert.ok(!/select\("\*"\)/.test(src));
  for (const c of FORBIDDEN) assert.ok(!sel.includes(c), c);
  assert.ok(!sel.includes("school_yes") && !sel.includes("high_risk"));
});

// ── no select("*") left on the listed public routes; consumers' fields exist ─

test("no select(\"*\") remains on the public endpoints", () => {
  for (const f of ["app/api/teachers/route.ts", "app/api/schoolSearch/route.ts", "app/api/view-teacher/[id]/route.ts", "app/api/view-school/[id]/route.ts", "app/api/browse-teachers/route.ts", "app/api/browse-schools/route.ts"]) {
    const src = read(f).replace(/\/\/.*$/gm, "");
    // Row selects on teachers / schools only. (The reports queries that only
    // COUNT use select("*") with limit(0) and return no rows.)
    assert.ok(!/from\("(teachers|schools)"\)\s*\.select\(\s*(`\s*\*|"\*")/.test(src), f);
  }
});

// ── public report lists ─────────────────────────────────────────────────────

test("public report lists keep an explicit column list with no internal or failure fields, and the eligibility filters", () => {
  for (const f of ["app/api/view-teacher/[id]/reports/route.ts", "app/api/view-school/[id]/reports/route.ts"]) {
    const src = read(f);
    const sel = src.slice(src.indexOf('"id, your_name'), src.indexOf('",', src.indexOf('"id, your_name')));
    assert.ok(sel.length > 100, f);
    for (const c of [...FORBIDDEN, "ai_summary", "job_id", "feedback_only", "status"]) assert.ok(!new RegExp(`\\b${c}\\b`).test(sel), `${f} ${c}`);
    for (const c of ["rating_teacher_average", "rating_school_average", "rating_version", "AI_sentiment", "feedback", "teacher_comment", "school_comment", "return_to_teacher"]) assert.ok(sel.includes(c), `${f} ${c}`);
    assert.match(src, /\.eq\("status", 2\)/);
    assert.match(src, /\.eq\("feedback_only", false\)/);
    assert.match(src, /\.not\("published_at", "is", null\)/);
  }
});

test("the submitter's own report list hides the AI summary failure columns", () => {
  const src = read("app/api/reports/search/route.ts");
  assert.match(src, /ai_summary_school_error, ai_summary_teacher_error, ai_summary_failed_at/);
});

// ── admin endpoints are unchanged ───────────────────────────────────────────

test("admin report and school endpoints still return full rows (incl. AI Summary Error data) to admins only", () => {
  const reports = read("app/api/reports/route.ts");
  assert.match(reports, /session\?\.user\?\.role !== "admin"/);
  assert.match(reports, /\.select\("\*", \{ count: "exact" \}\)/);
  const school = read("app/api/schools/[id]/route.ts");
  assert.match(school, /requireAdmin\(\)/);
  assert.match(school, /\.select\("\*"\)/);
  const retry = read("app/api/reports/[id]/regenerate-summaries/route.ts");
  assert.match(retry, /ai_summary_school_error, ai_summary_teacher_error, ai_summary_failed_at/);
  assert.match(read("app/api/admin/recent-reports/route.ts"), /\.select\("\*"\)/);
});

// ── CSV export ──────────────────────────────────────────────────────────────

test("CSV export never includes the failure columns", async () => {
  const { buildReportsCsv } = await import("../lib/reportsCsv.ts");
  const csv = buildReportsCsv([{ id: 1, created_at: "2026-12-01T00:00:00Z", feedback: "ok", ai_summary_school_error: "boom", ai_summary_teacher_error: "bang", ai_summary_failed_at: "2026-12-02T00:00:00Z" }]);
  assert.ok(!/boom|bang|ai_summary|Ai Summary/i.test(csv));
});
