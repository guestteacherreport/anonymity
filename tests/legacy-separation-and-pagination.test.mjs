// Run with: node --experimental-strip-types --test tests/legacy-separation-and-pagination.test.mjs
//
// 1. Version-2 reports are the only source of ratings and Rating Reviews: no
//    legacy fallback (avg_rating, display_avg_rating, Yes / Maybe / No) is read
//    or displayed anywhere; Total Reports (V1 + V2) is a separate metric.
// 2. Stable report-list ordering (created_at, then id) and safe page / limit
//    parsing with out-of-range pages returning an empty page and the real total.
// Routes run against the recording FAKE Supabase client.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { register } from "node:module";

register("./helpers/alias-loader.mjs", import.meta.url);

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const walk = (dir) => readdirSync(new URL(`../${dir}`, import.meta.url), { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
const noComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\{\/\*[\s\S]*?\*\/\}/g, "");
const req = (url) => Object.assign(new Request(url), { nextUrl: new URL(url) });
const ctx = (id) => ({ params: Promise.resolve({ id: String(id) }) });

const rq = await import("../lib/reviewQuestions.ts");

// ── 1. Legacy separation ────────────────────────────────────────────────────

const LEGACY_ONLY = { avg_rating: 4.6, total_reports: 8, rating_review_count: 0, rating_avg: null, teacher_yes: 8, school_yes: 8 };
const MIXED = { avg_rating: 4.9, total_reports: 10, rating_review_count: 2, rating_avg: 3.1 };

test("legacy-only teacher / school: no rating, no Rating Reviews, Total Reports untouched", () => {
  assert.equal(rq.aggregateRatingValue(LEGACY_ONLY), null);
  assert.equal(rq.aggregateRatingText(LEGACY_ONLY, "N/A"), "N/A");
  assert.equal(rq.aggregateReviewCount(LEGACY_ONLY), 0);
  assert.equal(rq.hasNewRatings(LEGACY_ONLY), false);
  assert.equal(LEGACY_ONLY.total_reports, 8); // the all-versions metric is its own field
});

test("legacy reports do not change the version-2 rating or its review count", () => {
  assert.equal(rq.aggregateRatingValue(MIXED), 3.1);
  assert.equal(rq.aggregateReviewCount(MIXED), 2);
  assert.equal(rq.aggregateRatingValue({ ...MIXED, avg_rating: 1, total_reports: 99 }), 3.1);
  assert.equal(rq.aggregateReviewCount({ ...MIXED, total_reports: 99 }), 2);
  // display is one-decimal TRUNCATION (never rounding)
  assert.equal(rq.formatAggregateRating(3.86), "3.8");
  assert.equal(rq.aggregateRatingText({ rating_review_count: 3, rating_avg: 3.86 }), "3.8");
});

test("no page or component reads the legacy rating columns", () => {
  const files = [...walk("app"), ...walk("lib")].filter((f) => /\.(ts|tsx)$/.test(f));
  // Legacy publishers (they WRITE avg_rating) and the helper that documents it are the only places.
  const allowed = new Set(["lib/incrementSchoolAnalytics.ts", "lib/updateTeacherAnalytics.ts", "lib/reviewQuestions.ts"]);
  for (const f of files) {
    if (allowed.has(f)) continue;
    const src = noComments(read(f));
    assert.ok(!/\bdisplay_avg_rating\b/.test(src), `${f} reads display_avg_rating`);
    if (/\bavg_rating\b/.test(src.replace(/rating_avg/g, ""))) console.log("AVG_RATING:", f);
    assert.ok(!/\.avg_rating\b|["'`,\s]avg_rating["'`,\s]/.test(src.replace(/\n\s*avg_rating\??: [^;]+;/g, "")), `${f} reads avg_rating`);
  }
});

test("pages that show a rating: N/A without a version-2 review, 'Rating Reviews' labels, no legacy 'Earlier reviews'", () => {
  for (const f of ["app/browse-school/page.tsx", "app/browse-teacher/page.tsx"]) {
    const s = read(f);
    assert.ok(s.includes('aggregateRatingText(') && s.includes('"N/A"'), f);
    assert.ok(s.includes("Rating Reviews"), f);
    assert.ok(!s.includes("earlierReviewsText") && !s.includes('"New reviews"'), f);
  }
  for (const f of ["app/school/[id]/page.tsx", "app/teacher/[id]/page.tsx"]) {
    const s = read(f);
    assert.ok(/aggregateRatingText\([^)]*"N\/A"\)/.test(s), f);
    assert.ok(!s.includes("earlierReviewsText"), f);
    assert.ok(s.includes("Total Reports"), f); // V1 + V2, labelled as such
  }
  const tab = read("app/(protected)/admin/(other pages)/schools/[id]/TeachersTab.tsx");
  assert.ok(tab.includes('hasNewRatings(teacher) ? <>{formatAggregateRating(aggregateRatingValue(teacher))}'));
  assert.ok(tab.includes(">Rating Reviews</th>")); // the column shows rating_review_count (V2), not Total Reports
  assert.ok(!tab.includes(">Total Reports</th>"));
  // A legacy-only teacher shows no risk badge (its stored risk came from the legacy formula).
  assert.ok(tab.includes("{hasNewRatings(teacher) ? <td"));
  const school = read("app/(protected)/admin/(other pages)/schools/[id]/page.tsx");
  assert.ok(school.includes('hasNewRatings(schoolData) ? formatAggregateRating(aggregateRatingValue(schoolData)) : "N/A"'));
});

test("the dashboard card that counts published reports is labelled Published Reports", () => {
  const dash = read("app/(protected)/admin/(other pages)/dashboard/page.tsx");
  assert.ok(dash.includes(">Published Reports</span>"));
  assert.ok(!dash.includes(">Total Reports</span>"));
  const stats = read("app/api/admin/dashboard-stats/route.ts");
  assert.equal((stats.match(/\.not\("published_at", "is", null\)/g) || []).length >= 9, true);
});

test("public profile APIs do not return the legacy rating", () => {
  for (const f of ["app/api/view-teacher/[id]/route.ts", "app/api/view-school/[id]/route.ts", "app/api/browse-teachers/route.ts", "app/api/browse-schools/route.ts"]) {
    assert.ok(!/\bavg_rating\b|display_avg_rating/.test(noComments(read(f)).replace(/rating_avg/g, "")), f);
  }
});

test("Admin Reports total counts every report (V1 and V2, all statuses) unless a filter is chosen", async () => {
  const { GET } = await import("../app/api/reports/route.ts");
  globalThis.__t = { log: [], session: { user: { id: "1", role: "admin" } }, answer: () => ({ data: [], count: 7, error: null }) };
  const res = await GET(new Request("http://x/api/reports"));
  const body = await res.json();
  const q = globalThis.__t.log.find((x) => x.table === "reports");
  assert.equal(body.total, 7);
  assert.ok(!q.steps.some((s) => ["eq", "not", "is"].includes(s[0]) && /status|feedback_only|published_at|rating_version/.test(s[1])), "no eligibility filter on the unfiltered total");
});

// ── 2. Pagination ───────────────────────────────────────────────────────────

const A = (n) => ({ ...n });

async function call(GET, url, answer, args = []) {
  globalThis.__t = { log: [], session: { user: { id: "1", role: "admin" } }, answer };
  const res = await GET(req(url), ...args);
  return { res, body: await res.json(), log: globalThis.__t.log };
}
const rangeOf = (q) => [...q.steps].reverse().find((s) => s[0] === "range").slice(1);
const orders = (q) => q.steps.filter((s) => s[0] === "order").map((s) => [s[1], s[2]?.ascending]);

// An in-memory table of 25 reports sharing only 3 distinct timestamps.
const TABLE = Array.from({ length: 25 }, (_, i) => ({ id: i + 1, created_at: `2026-12-0${(i % 3) + 1}T00:00:00Z` }));
function tableAnswer(q) {
  let rows = [...TABLE];
  const ord = orders(q);
  rows.sort((a, b) => {
    for (const [c, asc] of ord) if (a[c] !== b[c]) return (a[c] < b[c] ? -1 : 1) * (asc === false ? -1 : 1);
    return 0;
  });
  if (!q.steps.some((s) => s[0] === "range")) return { data: null, count: rows.length, error: null }; // out-of-range count query
  const [from, to] = rangeOf(q);
  if (from >= rows.length) return { data: null, count: null, error: { code: "PGRST103", message: "range" } };
  return { data: rows.slice(from, to + 1), count: rows.length, error: null };
}

const REPORT_LISTS = [
  ["app/api/view-teacher/[id]/reports/route.ts", "http://x/api/view-teacher/5/reports", [ctx(5)], "reports", (b) => b.pagination],
  ["app/api/view-school/[id]/reports/route.ts", "http://x/api/view-school/5/reports", [ctx(5)], "reports", (b) => b.pagination],
  ["app/api/schools/[id]/route.ts", "http://x/api/schools/5", [ctx(5)], "reports", (b) => b.pagination],
  ["app/api/reports/route.ts", "http://x/api/reports", [], "data", (b) => ({ total: b.total, totalPages: b.totalPages, page: b.page, limit: b.limit })],
];

for (const [file, base, args, key, pag] of REPORT_LISTS) {
  const load = () => import(`../${file}`);
  const withAnswer = (extra) => (q) => (q.table === "reports" ? tableAnswer(q) : extra?.(q) ?? { data: { id: 5, school_name: "S" }, count: 0, error: null });

  test(`${file}: orders by created_at desc then id desc (equal timestamps are stable)`, async () => {
    const { GET } = await load();
    const { log } = await call(GET, `${base}?limit=5`, withAnswer(), args);
    const q = log.find((x) => x.table === "reports" && x.steps.some((s) => s[0] === "range"));
    assert.deepEqual(orders(q), [["created_at", false], ["id", false]]);
  });

  test(`${file}: pages neither duplicate nor skip records when timestamps tie`, async () => {
    const { GET } = await load();
    const seen = [];
    for (let page = 1; page <= 5; page++) {
      const { body } = await call(GET, `${base}?limit=5&page=${page}`, withAnswer(), args);
      seen.push(...body[key].map((r) => r.id));
    }
    assert.equal(seen.length, 25);
    assert.equal(new Set(seen).size, 25);
  });

  test(`${file}: invalid page / limit values fall back safely and limits are capped`, async () => {
    const { GET } = await load();
    for (const [qs, expected] of [
      ["page=-3&limit=10", [0, 9]], ["page=0", [0, 9]], ["page=abc&limit=xyz", [0, 9]], ["page=2.5&limit=10", [0, 9]], ["page=1e3", [0, 9]],
      ["limit=-1", [0, 9]], ["limit=0", [0, 9]], ["limit=1.5", [0, 9]], ["limit=5000", [0, 99]],
    ]) {
      const { log } = await call(GET, `${base}?${qs}`, withAnswer(), args);
      const q = log.find((x) => x.table === "reports" && x.steps.some((s) => s[0] === "range"));
      assert.deepEqual(rangeOf(q), expected, qs);
    }
  });

  test(`${file}: a page past the last record is an empty page with the real total`, async () => {
    const { GET } = await load();
    const { res, body } = await call(GET, `${base}?limit=10&page=9`, withAnswer(), args);
    assert.equal(res.status, 200);
    assert.deepEqual(body[key], []);
    const p = pag(body);
    assert.equal(p.total, 25);
    assert.equal(p.totalPages, 3);
  });
}

test("browse lists: default 10, invalid values safe, cap 100, past-the-end page is empty with the total", async () => {
  for (const [file, url, key, table] of [
    ["app/api/browse-teachers/route.ts", "http://x/api/browse-teachers", "teachers", "teachers"],
    ["app/api/browse-schools/route.ts", "http://x/api/browse-schools", "schools", "schools"],
  ]) {
    const { GET } = await import(`../${file}`);
    const rows = Array.from({ length: 12 }, (_, i) => ({ id: i + 1 }));
    const answer = (q) => {
      if (q.table === "school_years") return { data: null, error: null }; // not set up
      const [from, to] = rangeOf(q);
      return from >= rows.length ? { data: null, count: null, error: { code: "PGRST103" } } : { data: rows.slice(from, to + 1), count: rows.length, error: null };
    };
    for (const [qs, expected] of [["", [0, 9]], ["page=-1&limit=-5", [0, 9]], ["page=x&limit=y", [0, 9]], ["limit=100000", [0, 99]], ["page=2&limit=10", [10, 19]]]) {
      const { log } = await call(GET, `${url}?${qs}`, answer);
      assert.deepEqual(rangeOf(log.find((x) => x.table === table)), expected, `${file} ${qs}`);
    }
    const { res, body } = await call(GET, `${url}?page=7&limit=10`, answer);
    assert.equal(res.status, 200, file);
    assert.deepEqual(body[key], []);
    assert.equal(body.pagination.total, 12);
    assert.equal(body.pagination.totalPages, 2);
  }
});

test("my-reports list (/api/reports/search): safe parsing, id tie-breaker, empty past-the-end page", async () => {
  const { GET } = await import("../app/api/reports/search/route.ts");
  const answer = (q) => tableAnswer(q);
  const ok = await call(GET, "http://x/api/reports/search?page=-2&limit=999999", answer);
  assert.deepEqual(rangeOf(ok.log[0]), [0, 99]);
  assert.deepEqual(orders(ok.log[0]), [["created_at", false], ["id", false]]);
  const past = await call(GET, "http://x/api/reports/search?page=9&limit=10", answer);
  assert.deepEqual(past.body.data, []);
  assert.equal(past.body.total, 25);
});

test("every paginated list route parses page / limit with the shared helpers", () => {
  for (const f of [
    "app/api/view-teacher/[id]/reports/route.ts", "app/api/view-school/[id]/reports/route.ts", "app/api/schools/[id]/route.ts",
    "app/api/reports/search/route.ts", "app/api/data-export/reports-history/route.ts", "app/api/admin/users/route.ts",
    "app/api/admin/users/[userId]/school-access/route.ts", "app/api/browse-teachers/route.ts", "app/api/browse-schools/route.ts",
    "app/api/admin/schools/list/route.ts",
  ]) {
    const s = noComments(read(f));
    assert.ok(s.includes("parseLimitParam"), f);
    assert.ok(!/parseInt\(\s*(req\.nextUrl\.)?searchParams\.get\("(page|limit)"\)/.test(s), `${f} still parses page/limit by hand`);
  }
});

test("pagination helpers: defaults and maximums", async () => {
  const { parsePageParam, parseLimitParam, MAX_PAGE_SIZE, DEFAULT_PAGE_SIZE } = await import("../lib/pagination.ts");
  assert.equal(DEFAULT_PAGE_SIZE, 10);
  assert.equal(MAX_PAGE_SIZE, 100);
  for (const bad of [null, "", "-1", "0", "abc", "1.5", "1e3", " ", "+2"]) assert.equal(parsePageParam(bad), 1, String(bad));
  for (const bad of [null, "", "-1", "0", "abc", "1.5"]) assert.equal(parseLimitParam(bad), 10, String(bad));
  assert.equal(parseLimitParam("100"), 100);
  assert.equal(parseLimitParam("101"), 100);
  assert.equal(parseLimitParam("50"), 50);
});

// ── 3. Legacy (rating_version 1) reports are shown only on the admin Reports listing page ──

const hasV2 = (q) => q.steps.some((s) => s[0] === "eq" && s[1] === "rating_version" && s[2] === 2);

test("dashboard: every report statistic counts version-2 reports only", () => {
  const stats = noComments(read("app/api/admin/dashboard-stats/route.ts"));
  assert.equal((stats.match(/\.eq\("rating_version", 2\)/g) || []).length, (stats.match(/\.from\("reports"\)/g) || []).length);
});

test("/api/view-teacher: total and sentiment counts are live version-2 counts; Total Reports ignores the stored counter", async () => {
  const { GET } = await import("../app/api/view-teacher/[id]/route.ts");
  const answer = (q) => (q.table === "teachers"
    ? { data: { id: 7, name: "T", school_id: 3, total_reports: 50, rating_avg: 3.5, rating_review_count: 2, teacher_yes: 1, teacher_no: 0, teacher_maybe: 0, schools: { school_name: "S" } }, error: null }
    : { count: 2, data: null, error: null });
  const { body, log } = await call(GET, "http://x/api/view-teacher/7", answer, [ctx(7)]);
  const reports = log.filter((q) => q.table === "reports");
  assert.equal(reports.length, 4);
  for (const q of reports) assert.ok(hasV2(q));
  assert.equal(body.teacher.total_reports, 2);
  assert.equal(body.teacher.total_reviews, 2);
});

test("/api/view-school: Total Reports and the Positive/Neutral/Negative counts are live version-2 counts", async () => {
  const { GET } = await import("../app/api/view-school/[id]/route.ts");
  const answer = (q) => {
    if (q.table === "schools") return { data: { id: 3, school_name: "S", total_reports: 40, total_reviews: 40, positive_reports: 30, neutral_reports: 5, negative_reports: 5, rating_avg: 3.5, rating_review_count: 3, school_yes: 1, school_no: 0, school_maybe: 0, teacher_yes: 1, teacher_no: 0, teacher_maybe: 0 }, error: null };
    const sentiment = q.steps.find((s) => s[0] === "eq" && s[1] === "AI_sentiment")?.[2];
    return { count: { Positive: 2, Neutral: 1, Negative: 0 }[sentiment] ?? 3, data: null, error: null };
  };
  const { body, log } = await call(GET, "http://x/api/view-school/3", answer, [ctx(3)]);
  for (const q of log.filter((x) => x.table === "reports")) assert.ok(hasV2(q));
  const s = body.school;
  assert.deepEqual([s.total_reports, s.total_reviews, s.positive_reports, s.neutral_reports, s.negative_reports], [3, 3, 2, 1, 0]);
});

test("public and admin-school report lists show version-2 reports only", async () => {
  for (const [file, url, args] of [
    ["app/api/view-teacher/[id]/reports/route.ts", "http://x/api/view-teacher/5/reports", [ctx(5)]],
    ["app/api/view-school/[id]/reports/route.ts", "http://x/api/view-school/5/reports", [ctx(5)]],
    ["app/api/schools/[id]/route.ts", "http://x/api/schools/5", [ctx(5)]],
  ]) {
    const { GET } = await import(`../${file}`);
    const { log } = await call(GET, url, (q) => (q.table === "reports" ? { data: [], count: 0, error: null } : { data: { id: 5, school_name: "S" }, count: 0, error: null }), args);
    const reportQueries = log.filter((q) => q.table === "reports");
    assert.ok(reportQueries.length >= 1, file);
    for (const q of reportQueries) assert.ok(hasV2(q), `${file} must filter rating_version = 2`);
  }
});

test("the admin Reports listing page is the one place legacy reports remain (no rating_version filter)", () => {
  assert.ok(!noComments(read("app/api/reports/route.ts")).includes("rating_version"));
});

test("browse, admin school list, admin school teachers and High-Risk cards report Total Reports as the version-2 count", async () => {
  const stored = 77; // the stored all-versions counter must never reach the page
  {
    const { GET } = await import("../app/api/browse-teachers/route.ts");
    const { body, log } = await call(GET, "http://x/api/browse-teachers", () => ({ data: [{ id: 1, rating_review_count: 4, rating_avg: 3.2, total_reports: stored }], count: 1, error: null }));
    assert.equal(body.teachers[0].total_reports, 4);
    assert.ok(!/total_reports/.test(log[0].steps.find((s) => s[0] === "select")[1]));
  }
  {
    const { GET } = await import("../app/api/browse-schools/route.ts");
    const { body, log } = await call(GET, "http://x/api/browse-schools", () => ({ data: [{ id: 1, rating_review_count: 0, rating_avg: null, total_reports: stored }], count: 1, error: null }));
    assert.equal(body.schools[0].total_reports, 0); // legacy-only school: 0 Total Reports, no rating
    assert.ok(!/total_reports/.test(log[0].steps.find((s) => s[0] === "select")[1]));
  }
  {
    const { GET } = await import("../app/api/schools/route.ts");
    const { body } = await call(GET, "http://x/api/schools", () => ({ data: [{ id: 1, rating_review_count: 2, total_reports: stored, teachers: [{ count: 3 }] }], count: 1, error: null }));
    assert.equal(body.schools[0].total_reports, 2);
  }
  {
    const { GET } = await import("../app/api/admin/schools/[id]/teachers/route.ts");
    const { body, log } = await call(GET, "http://x/api/admin/schools/3/teachers", () => ({ data: [{ id: 1, rating_review_count: 5, rating_avg: 3 }], count: 1, error: null }), [ctx(3)]);
    assert.equal(body.teachers[0].total_reports, 5);
    assert.ok(!/total_reports/.test(log[0].steps.find((s) => s[0] === "select")[1]));
  }
  {
    const { GET } = await import("../app/api/admin/high-risk-teachers/route.ts");
    const { body } = await call(GET, "http://x/api/admin/high-risk-teachers", () => ({ data: [{ id: 1, name: "T", school_id: 2, risk: "High", rating_avg: 2, rating_review_count: 3, total_reports: stored, schools: { school_name: "S" } }], count: 1, error: null }));
    assert.equal(body.data[0].total_reports, 3);
  }
});
