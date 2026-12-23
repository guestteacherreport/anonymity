// Run with: node --experimental-strip-types --test tests/review-ratings.test.mjs
//
// Pure checks for Feature 2.3 (new review questions and ratings). Nothing here
// touches a database, the network or any credential; source-level checks only
// read files in the repository. Three checks compare against the ORIGINAL
// committed files via `git show HEAD:`; they are skipped unless the environment
// variable GTR_GIT_TESTS=1 is set, so the default run never invokes Git.
// SQL behaviour is covered by supabase/tests/review_ratings.sql, which must be
// run against an isolated database only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import {
  REVIEW_QUESTIONS,
  validateRatings,
  isStaleRatingPayload,
  parsePositiveId,
  sectionAverage,
  classifyRisk,
  classifyRiskFromTotals,
  truncatedAverage,
  formatAggregateRating,
  formatAggregateRatingForPrompt,
  formatReviewRating,
  getRatingGroups,
  ratingsToColumns,
  reviewDetailItems,
  aggregateRatingText,
  aggregateRatingValue,
  aggregateReviewCount,
  aggregateReviewCountText,
  earlierReviewsText,
  legacyReviewCount,
  legacyRatingValue,
  hasNewRatings,
  ratingUpdateState,
  AUTO_RETRY_LIMIT,
  buildOverallPrompt,
  summaryRatingsText,
} from "../lib/reviewQuestions.ts";
import { buildReportsCsv } from "../lib/reportsCsv.ts";
import { isLegacyReportBlocked, isLegacyPublishingPaused } from "../lib/legacyReportGate.ts";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const GIT_TESTS = process.env.GTR_GIT_TESTS === "1";
const gitTest = (name, fn) => test(name, { skip: GIT_TESTS ? false : "set GTR_GIT_TESTS=1 to compare with the committed originals" }, fn);
const gitShow = (p) => execFileSync("git", ["show", `HEAD:${p}`], { encoding: "utf8", cwd: new URL("..", import.meta.url) });

const all = (n) => Object.fromEntries(REVIEW_QUESTIONS.map((q) => [q.key, n]));
const full = { ...all(3), classroomBehavior: 5, lessonPreparedness: 4, classroomManagement: 3, classroomTidiness: 4, studentEngagement: 4 };

// ── Validation ──────────────────────────────────────────────────────────────

test("ten questions, five per group, with the client's names", () => {
  assert.equal(REVIEW_QUESTIONS.length, 10);
  assert.deepEqual(REVIEW_QUESTIONS.filter((q) => q.section === "teacher").map((q) => q.label),
    ["Classroom Behavior", "Lesson Preparedness", "Classroom Management", "Classroom Tidiness", "Student Engagement"]);
  assert.deepEqual(REVIEW_QUESTIONS.filter((q) => q.section === "school").map((q) => q.label),
    ["Staff Friendliness", "School Cleanliness", "Support Level", "School Leadership", "Welcoming School Environment"]);
});

test("validateRatings accepts exactly ten whole stars 1-5", () => {
  assert.equal(validateRatings(all(1)).ok, true);
  assert.equal(validateRatings(all(5)).ok, true);
});

test("validateRatings rejects missing, 0, 6, fractional, string, extra and non-object input", () => {
  const missing = { ...all(3) }; delete missing.schoolLeadership;
  for (const bad of [missing, { ...all(3), supportLevel: 0 }, { ...all(3), supportLevel: 6 },
    { ...all(3), supportLevel: 3.5 }, { ...all(3), supportLevel: "3" }, { ...all(3), extra: 1 },
    { ...all(3), supportLevel: null }, null, undefined, [], "x"]) {
    assert.equal(validateRatings(bad).ok, false);
  }
  const r = validateRatings(missing);
  assert.equal(r.field, "schoolLeadership");
});

test("stale payloads (no ratingVersion or another version) are detected", () => {
  assert.equal(isStaleRatingPayload({}), true);
  assert.equal(isStaleRatingPayload({ ratingVersion: 1 }), true);
  assert.equal(isStaleRatingPayload({ ratingVersion: "2" }), true);
  assert.equal(isStaleRatingPayload({ ratingVersion: 2 }), false);
});

test("parsePositiveId", () => {
  assert.equal(parsePositiveId(5), 5);
  assert.equal(parsePositiveId("7"), 7);
  for (const bad of [0, -1, 1.5, "", "abc", null, undefined, NaN]) assert.equal(parsePositiveId(bad), null);
});

// ── Averages, risk, display ─────────────────────────────────────────────────

test("Teacher and School Rating are independent means of their own five answers", () => {
  assert.equal(sectionAverage(full, "teacher"), 4);
  assert.equal(sectionAverage(full, "school"), 3);
});

test("risk thresholds are exact and inclusive, decided on the exact average", () => {
  assert.equal(classifyRisk(4), "Low");
  assert.equal(classifyRisk(3.99), "Medium");
  assert.equal(classifyRisk(3), "Medium");
  assert.equal(classifyRisk(2.99), "High");
  assert.equal(classifyRiskFromTotals(4 * 7, 7), "Low");
  assert.equal(classifyRiskFromTotals(4 * 7 - 0.2, 7), "Medium");
  assert.equal(classifyRiskFromTotals(3 * 7, 7), "Medium");
  assert.equal(classifyRiskFromTotals(3 * 7 - 0.2, 7), "High");
  assert.equal(classifyRiskFromTotals(0, 0), "High");
});

// total / count = the exact average; the totals are exact multiples of 0.2.
test("risk boundaries use the exact average: 4.000 Low, 3.999 Medium, 3.000 Medium, 2.999 High", () => {
  assert.equal(classifyRiskFromTotals(4000, 1000), "Low"); // 4.000
  assert.equal(classifyRiskFromTotals(3999, 1000), "Medium"); // 3.999
  assert.equal(classifyRiskFromTotals(3000, 1000), "Medium"); // 3.000
  assert.equal(classifyRiskFromTotals(2999, 1000), "High"); // 2.999
  // The three examples from the product decision.
  assert.equal(classifyRiskFromTotals(4126, 1000), "Low"); // 4.126 -> 4.12
  assert.equal(classifyRiskFromTotals(3996, 1000), "Medium"); // 3.996 -> 3.99
  assert.equal(classifyRiskFromTotals(2999, 1000), "High"); // 2.999 -> 2.99
  // 3.995 and 2.995 sit on the old rounding ties; exact values decide.
  assert.equal(classifyRiskFromTotals(3995, 1000), "Medium");
  assert.equal(classifyRiskFromTotals(2995, 1000), "High");
});

test("risk is never decided on the truncated display value", () => {
  // 3.999 truncates to 3.99 (Medium) and 3.9999 to 3.99, never to a Low figure;
  // but the sharper check is that classification takes totals, not the display.
  const src = read("lib/reviewQuestions.ts");
  const fn = src.slice(src.indexOf("export function classifyRiskFromTotals"), src.indexOf("// ── Display"));
  assert.ok(!/truncatedAverage|formatAggregateRating|toFixed|Math\.round\(\s*\w+\s*\*\s*100/.test(fn));
  assert.ok(!/roundedAverage/.test(src));
});

test("truncatedAverage truncates sum / count to two decimals and never rounds up", () => {
  assert.equal(truncatedAverage(4126, 1000), 4.12);
  assert.equal(truncatedAverage(3996, 1000), 3.99);
  assert.equal(truncatedAverage(3999, 1000), 3.99);
  assert.equal(truncatedAverage(3995, 1000), 3.99);
  assert.equal(truncatedAverage(2999, 1000), 2.99);
  assert.equal(truncatedAverage(2995, 1000), 2.99);
  assert.equal(truncatedAverage(4000, 1000), 4);
  assert.equal(truncatedAverage(3000, 1000), 3);
  assert.equal(truncatedAverage(4, 3), 1.33);
  assert.equal(truncatedAverage(5, 3), 1.66); // 1.666... truncates, rounding would give 1.67
  assert.equal(truncatedAverage(4.2 + 3.8, 2), 4);
  assert.equal(truncatedAverage(0, 0), null);
  for (let count = 1; count <= 40; count++) {
    for (let fifths = 5 * count; fifths <= 25 * count; fifths += 7) {
      const total = fifths / 5;
      const avg = truncatedAverage(total, count);
      const exact = total / count;
      assert.ok(avg <= exact + 1e-9 && exact - avg < 0.01 + 1e-9, `${total}/${count}`);
    }
  }
});

test("aggregate display: one decimal by TRUNCATION, never rounding", () => {
  const cases = [
    // the agreed examples
    [3.96, "3.9"], [3.99, "3.9"], [4.0, "4.0"], [4, "4.0"],
    // the second digit never rounds the first decimal up
    [3.84, "3.8"], [3.85, "3.8"], [3.86, "3.8"], [3.89, "3.8"], [3.866, "3.8"], [4.05, "4.0"], [4.06, "4.0"], [4.96, "4.9"],
    [3.6, "3.6"], [3.2, "3.2"], [0, "0.0"], [5, "5.0"], [3.8, "3.8"], [3.81, "3.8"],
    // more than two decimals: everything after the first decimal is dropped
    [3.9999, "3.9"], [3.999, "3.9"], [4.0001, "4.0"], [4.001, "4.0"], [4.0599, "4.0"],
    // below 3 is truncated too (the High-Risk card needs no special case)
    [2.96, "2.9"], [2.99, "2.9"], [2.95, "2.9"], [3, "3.0"],
    // exact two-decimal values the database stores (truncated 2dp)
    [3.86, "3.8"], [3.93, "3.9"], [4.06, "4.0"], [2.93, "2.9"], [3.06, "3.0"],
  ];
  for (const [v, t] of cases) {
    assert.equal(formatAggregateRating(v), t, String(v));
    assert.equal(formatAggregateRating(String(v)), t, `"${v}"`);
  }
  assert.equal(formatAggregateRating("3.60"), "3.6");
  assert.equal(formatAggregateRating("4.00"), "4.0");
  // A value below 4 is never shown as 4.0, and 4.0 appears only from exactly 4.00.
  for (let h = 300; h < 400; h++) assert.notEqual(formatAggregateRating(h / 100), "4.0", String(h / 100));
  assert.equal(formatAggregateRating(4), "4.0");
  // Floating point noise must not push a clean value down a tenth.
  for (const [v, t] of [[2.9, "2.9"], [1.1, "1.1"], [0.7, "0.7"], [4.1, "4.1"], [3.3, "3.3"], [2.3, "2.3"], [3.85, "3.8"], [1.15, "1.1"], [0.35, "0.3"]]) {
    assert.equal(formatAggregateRating(v), t, String(v));
  }
  // Missing values keep their existing (empty) result.
  assert.equal(formatAggregateRating(null), "");
  assert.equal(formatAggregateRating(undefined), "");
});

test("the formatter truncates: no rounding step and no cap in its source", () => {
  const src = read("lib/reviewQuestions.ts");
  const fn = src.slice(src.indexOf("export function formatAggregateRating("), src.indexOf("export function formatAggregateRatingForPrompt"));
  const code = fn.replace(/\/\/.*$/gm, "");
  assert.ok(!/Math\.round|Math\.ceil|% 10|tenths \+= 1|= 39/.test(code), "no rounding up and no cap");
  assert.ok(code.includes("Math.floor(hundredths / 10)"));
});

test("aggregateRatingText and earlierReviewsText use the same display rule", () => {
  assert.equal(aggregateRatingText({ rating_review_count: 3, rating_avg: 3.86, total_reports: 3 }), "3.8");
  assert.equal(aggregateRatingText({ rating_review_count: 2, rating_avg: 3.99, total_reports: 2 }), "3.9");
  assert.ok(earlierReviewsText({ rating_review_count: 1, rating_avg: 4, total_reports: 3, avg_rating: 3.86 }).includes("3.8"));
});

test("the AI prompt keeps its own two-decimal truncation, separate from the display", () => {
  assert.equal(formatAggregateRatingForPrompt(3.96), "3.96");
  assert.equal(formatAggregateRatingForPrompt("4.00"), "4.00");
  assert.equal(formatAggregateRatingForPrompt(3.999), "3.99");
  assert.equal(formatAggregateRatingForPrompt(null), "");
  const summaries = read("lib/ratingSummaries.ts");
  assert.ok(summaries.includes("formatAggregateRatingForPrompt(teacher?.rating_avg"));
  assert.ok(!/\bformatAggregateRating\(/.test(summaries));
});

test("display formatting changes no stored value, total, count or risk", () => {
  // The same totals give the same stored figure and risk as before.
  assert.equal(truncatedAverage(10.8, 3), 3.6);
  assert.equal(truncatedAverage(9.6, 3), 3.2);
  assert.equal(truncatedAverage(3996, 1000), 3.99);
  // 3.99 DISPLAYS as 3.9 but is still Medium, and 3.999 (shown 3.9) is Medium:
  // risk comes from the exact totals.
  assert.equal(classifyRiskFromTotals(3999, 1000), "Medium");
  assert.equal(classifyRiskFromTotals(4000, 1000), "Low");
  assert.equal(classifyRiskFromTotals(2999, 1000), "High");
  assert.equal(classifyRiskFromTotals(3000, 1000), "Medium");
  assert.equal(formatAggregateRating(truncatedAverage(3999, 1000)), "3.9");
  // The formatter is not used by the risk or aggregation code.
  const src = read("lib/reviewQuestions.ts");
  const risk = src.slice(src.indexOf("export function classifyRiskFromTotals"), src.indexOf("// ── Display"));
  assert.ok(!/formatAggregateRating/.test(risk));
  const agg = read("lib/ratedReportAggregation.ts");
  assert.ok(!/formatAggregateRating/.test(agg));
});

test("every aggregate rating display goes through the shared one-decimal formatter", () => {
  const admin = read("app/(protected)/admin/(other pages)/schools/[id]/page.tsx");
  const tab = read("app/(protected)/admin/(other pages)/schools/[id]/TeachersTab.tsx");
  assert.ok(admin.includes("formatAggregateRating(aggregateRatingValue(schoolData))"));
  assert.ok(!admin.includes("schoolData.avg_rating"), "the legacy avg_rating is never displayed");
  assert.ok(tab.includes("formatAggregateRating(aggregateRatingValue(teacher))"));
  assert.ok(!tab.includes("teacher.avg_rating"), "the legacy avg_rating is never displayed");
  for (const f of ["app/browse-school/page.tsx", "app/browse-teacher/page.tsx", "app/school/[id]/page.tsx", "app/teacher/[id]/page.tsx"]) {
    assert.ok(read(f).includes("aggregateRatingText("), f);
  }
  // No aggregate display formats a rating itself with toFixed(2).
  for (const f of [
    "app/(protected)/admin/(other pages)/schools/[id]/page.tsx",
    "app/(protected)/admin/(other pages)/schools/[id]/TeachersTab.tsx",
    "app/browse-school/page.tsx", "app/browse-teacher/page.tsx", "app/school/[id]/page.tsx", "app/teacher/[id]/page.tsx",
  ]) {
    assert.ok(!/toFixed\(2\)/.test(read(f)), f);
  }
  const rq = read("lib/reviewQuestions.ts");
  const text = rq.slice(rq.indexOf("export function aggregateRatingText"), rq.indexOf("// \"Earlier reviews\" line"));
  assert.ok(text.includes("formatAggregateRating(v)") && !text.includes("toFixed"));
  const earlier = rq.slice(rq.indexOf("export function earlierReviewsText"), rq.indexOf("// \"12 reviews\""));
  assert.ok(!earlier.includes("toFixed"));
});

test("per-review ratings show one exact decimal", () => {
  assert.equal(formatReviewRating(4.2), "4.2");
  assert.equal(formatReviewRating(5), "5.0");
});

// ── Rows, columns, details ──────────────────────────────────────────────────

test("ratingsToColumns writes only the ten rating_ columns", () => {
  const cols = ratingsToColumns(full);
  assert.equal(Object.keys(cols).length, 10);
  assert.ok(Object.keys(cols).every((k) => k.startsWith("rating_")));
  assert.equal(cols.rating_classroom_management, 3);
});

test("legacy rows keep their original five-question details; v2 rows show both groups", () => {
  const legacy = reviewDetailItems({ classroom_behavior: 4, lesson_preparedness: 3, staff_friendliness: 5, school_cleanliness: 2, support_level: 1 });
  assert.equal(legacy.length, 5);
  assert.equal(getRatingGroups({ classroom_behavior: 4 }), null);
  const row = { rating_version: 2, rating_teacher_average: "4.0000", rating_school_average: "3.0000",
    ...Object.fromEntries(REVIEW_QUESTIONS.map((q) => [q.column, full[q.key]])) };
  const items = reviewDetailItems(row);
  assert.equal(items.length, 12);
  assert.equal(items[0].heading, true);
  assert.equal(items[0].label, "Teacher Rating");
  assert.equal(items[6].label, "School Rating");
});

test("aggregate display: a legacy-only teacher / school has NO rating until its first version-2 review", () => {
  const legacy = { avg_rating: 4, total_reports: 12, rating_review_count: 0, rating_avg: null };
  assert.equal(hasNewRatings(legacy), false);
  assert.equal(aggregateRatingValue(legacy), null);
  assert.equal(aggregateRatingText(legacy), "");
  assert.equal(aggregateRatingText(legacy, "N/A"), "N/A");
  // The 12 legacy reports are Total Reports only; they are not Rating Reviews.
  assert.equal(aggregateReviewCount(legacy), 0);
  assert.equal(aggregateReviewCountText(legacy), "0 rating reviews");
  assert.equal(earlierReviewsText(legacy), null);
  // Even a stray stored rating_avg cannot make a rating without a counted review.
  assert.equal(aggregateRatingValue({ ...legacy, rating_avg: 4.5 }), null);
  // And a legacy avg_rating never becomes the headline when version-2 reviews exist.
  assert.equal(aggregateRatingValue({ avg_rating: 4.9, total_reports: 5, rating_review_count: 1, rating_avg: 3.1 }), 3.1);
});

test("aggregate display: new rating is the headline; legacy shown separately as earlier reviews", () => {
  const mixed = { avg_rating: 4.2, total_reports: 13, rating_review_count: 3, rating_avg: "3.96" };
  assert.equal(hasNewRatings(mixed), true);
  assert.equal(aggregateRatingText(mixed), "3.9");
  assert.equal(aggregateRatingValue(mixed), 3.96);
  assert.equal(aggregateReviewCount(mixed), 3);
  assert.equal(aggregateReviewCountText(mixed), "3 rating reviews");
  assert.equal(legacyReviewCount(mixed), 10);
  assert.equal(legacyRatingValue(mixed), 4.2);
  assert.equal(earlierReviewsText(mixed), "Earlier reviews: 4.2 (10 reviews)");
  // A teacher's legacy figure is return-based, never a star average, and says so.
  assert.equal(earlierReviewsText(mixed, "teacher"),
    'Earlier reviews: 4.2 from "Would you return?" answers, not star ratings (10 reviews)');
  assert.equal(aggregateReviewCountText({ ...mixed, total_reports: 1, rating_review_count: 1 }), "1 rating review");
});

test("aggregate display: new reviews only (nothing earlier) shows no earlier line", () => {
  const onlyNew = { avg_rating: 0, total_reports: 2, rating_review_count: 2, rating_avg: "4.50" };
  assert.equal(earlierReviewsText(onlyNew), null);
  assert.equal(legacyReviewCount(onlyNew), 0);
  assert.equal(aggregateRatingText(onlyNew), "4.5");
});

test("rating update state: published, counted-later and capped reports", () => {
  const base = { rating_version: 2, status: 2, published_at: "2026-12-20", feedback_only: false, rating_aggregated_at: null, rating_aggregation_attempts: 0 };
  assert.equal(ratingUpdateState(base), "pending");
  assert.equal(ratingUpdateState({ ...base, rating_aggregation_attempts: AUTO_RETRY_LIMIT - 1 }), "pending");
  assert.equal(ratingUpdateState({ ...base, rating_aggregation_attempts: AUTO_RETRY_LIMIT }), "needs_manual");
  assert.equal(ratingUpdateState({ ...base, rating_aggregated_at: "x" }), "none");
  assert.equal(ratingUpdateState({ ...base, published_at: null }), "none");
  assert.equal(ratingUpdateState({ ...base, status: 1 }), "none");
  assert.equal(ratingUpdateState({ ...base, feedback_only: true }), "none");
  assert.equal(ratingUpdateState({ ...base, rating_version: 1 }), "none");
  assert.equal(ratingUpdateState(null), "none");
});

test("legacy weighting model: a legacy report after new-format reports does not dilute avg_rating", () => {
  // Mirrors the formula in incrementSchoolAnalytics / updateTeacherAnalytics.
  const publishLegacy = (row, rating) => {
    const legacyCount = Math.max(0, row.total_reports - row.rating_review_count);
    const avg = legacyCount === 0 ? rating : (row.avg_rating * legacyCount + rating) / (legacyCount + 1);
    return { ...row, total_reports: row.total_reports + 1, avg_rating: Number(avg.toFixed(2)) };
  };
  const applyNew = (row) => ({ ...row, total_reports: row.total_reports + 1, rating_review_count: row.rating_review_count + 1 });
  let row = { total_reports: 0, rating_review_count: 0, avg_rating: 0 };
  row = publishLegacy(row, 4);
  row = publishLegacy(row, 2);                 // legacy mean 3
  assert.equal(row.avg_rating, 3);
  row = applyNew(applyNew(applyNew(row)));     // three new-format reviews: avg_rating untouched
  assert.equal(row.avg_rating, 3);
  assert.equal(row.total_reports, 5);
  row = publishLegacy(row, 5);                 // legacy mean of 4, 2, 5
  assert.equal(row.avg_rating, 3.67);
  assert.equal(row.total_reports - row.rating_review_count, 3);
  // With no new-format reviews it is the original weighting.
  let plain = { total_reports: 2, rating_review_count: 0, avg_rating: 3 };
  assert.equal(publishLegacy(plain, 5).avg_rating, 3.67);
});

// ── CSV ─────────────────────────────────────────────────────────────────────

const APPENDED_CSV_HEADERS = [
  "Classroom Behavior - Teacher (1-5)",
  "Lesson Preparedness - Teacher (1-5)",
  "Classroom Management - Teacher (1-5)",
  "Classroom Tidiness - Teacher (1-5)",
  "Student Engagement - Teacher (1-5)",
  "Staff Friendliness - School (1-5)",
  "School Cleanliness - School (1-5)",
  "Support Level - School (1-5)",
  "School Leadership - School (1-5)",
  "Welcoming School Environment - School (1-5)",
  "Teacher Rating",
  "School Rating",
];

test("CSV: existing columns keep their order; the twelve new columns follow User ID by name and order; internal columns hidden", () => {
  const base = { id: 1, created_at: "2026-12-20T10:00:00Z", status: 2, feedback_only: false, school_name: "S", user_id: 9, classroom_behavior: 4 };
  const answers = [5, 4, 3, 4, 4, 2, 3, 4, 5, 1];
  const v2 = { ...base, id: 2, classroom_behavior: null, rating_version: 2, rating_aggregated_at: "x", rating_aggregation_attempts: 0, rating_aggregation_last_attempt_at: null,
    rating_teacher_average: "4.0000000000000000", rating_school_average: "3.0000000000000000",
    ...Object.fromEntries(REVIEW_QUESTIONS.map((q, i) => [q.column, answers[i]])) };
  const csv = buildReportsCsv([base, v2], "UTC").replace(/^\uFEFF/, "");
  const lines = csv.split("\r\n");
  const header = lines[0].split(",");
  assert.equal(header.indexOf("Report ID"), 0);
  assert.deepEqual(header.slice(header.indexOf("User ID") + 1), APPENDED_CSV_HEADERS);
  assert.ok(!header.some((h) => /Rating Version|Aggregat/i.test(h)));
  // Newest first is by created_at; both rows share it, so locate by Report ID.
  const rows = Object.fromEntries(lines.slice(1).map((l) => { const c = l.split(","); return [c[0], c]; }));
  const tail = (id) => rows[id].slice(header.indexOf("User ID") + 1);
  // Per-review ratings keep their exact value: one decimal, never the raw numeric.
  assert.deepEqual(tail("2"), ["5", "4", "3", "4", "4", "2", "3", "4", "5", "1", "4.0", "3.0"]);
  // A legacy row keeps its legacy columns and leaves every new column blank.
  assert.deepEqual(tail("1"), APPENDED_CSV_HEADERS.map(() => ""));
  assert.equal(rows["1"][header.indexOf("Classroom Behavior (1-5)")], "4");
  assert.equal(rows["2"][header.indexOf("Classroom Behavior (1-5)")], "");
});

test("CSV per-review rating formatting is exact and never rounds a non-multiple of 0.2 up", () => {
  const row = (t, s) => ({ id: 3, created_at: "2026-12-20T10:00:00Z", rating_teacher_average: t, rating_school_average: s });
  const header = buildReportsCsv([row(4.2, "3.8000000000000000")], "UTC").replace(/^\uFEFF/, "").split("\r\n");
  const cols = header[1].split(",");
  assert.deepEqual(cols.slice(-2), ["4.2", "3.8"]);
});

// ── AI prompts ──────────────────────────────────────────────────────────────

test("Overall prompt lists the two groups separately with their own averages and no combined average", () => {
  const input = { ratings: full, feedback: "f", selectedTags: ["a"], returnToSchool: "Yes", returnToTeacher: "No", schoolComment: "sc", teacherComment: "tc" };
  const o = buildOverallPrompt(input);
  assert.ok(o.includes("Teacher Rating average: 4.0") && o.includes("School Rating average: 3.0"));
  for (const q of REVIEW_QUESTIONS) assert.ok(o.includes(q.label), q.label);
  assert.ok(!/overall average|combined/i.test(o));
});

test("summary ratings text: only the requested group, only for complete version-2 rows", () => {
  const row = { rating_version: 2, ...Object.fromEntries(REVIEW_QUESTIONS.map((q, i) => [q.column, (i % 5) + 1])) };
  const t = summaryRatingsText(row, "teacher");
  const s = summaryRatingsText(row, "school");
  assert.equal(t, "Teacher Rating answers (1-5 stars each): Classroom Behavior 1, Lesson Preparedness 2, Classroom Management 3, Classroom Tidiness 4, Student Engagement 5");
  for (const label of ["Staff Friendliness", "School Cleanliness", "Support Level", "School Leadership", "Welcoming School Environment", "School Rating"]) assert.ok(!t.includes(label), label);
  for (const label of ["Classroom Behavior", "Lesson Preparedness", "Classroom Management", "Classroom Tidiness", "Student Engagement", "Teacher Rating"]) assert.ok(!s.includes(label), label);
  // Legacy rows, missing rows and incomplete answers give nothing (never a partial or invented rating).
  assert.equal(summaryRatingsText({ ...row, rating_version: 1 }, "teacher"), "");
  assert.equal(summaryRatingsText(null, "school"), "");
  assert.equal(summaryRatingsText({ ...row, rating_support_level: null }, "school"), "");
  assert.equal(summaryRatingsText({ ...row, rating_support_level: 9 }, "school"), "");
});

gitTest("Overall prompt equals the original template outside the Ratings block", () => {
  const original = gitShow("lib/analyze-report.ts");
  const tpl = original.slice(original.indexOf("input: `") + 8, original.indexOf("`,\n  });"));
  const input = { ratings: full, feedback: "FB", selectedTags: ["x", "y"], returnToSchool: "Yes", returnToTeacher: "No", schoolComment: "SC", teacherComment: "TC" };
  const expectedOutside = (t) => t.replace(/Ratings:\n[\s\S]*?\n\nFeedback:/, "Ratings:\n<R>\n\nFeedback:");
  const rendered = tpl
    .replace("${JSON.stringify(report.ratings)}", "<R>")
    .replace("${report.feedback}", "FB").replace("${report.selectedTags?.join(\", \")}", "x, y")
    .replace("${report.returnToTeacher}", "No").replace("${report.teacherComment}", "TC")
    .replace("${report.returnToSchool}", "Yes").replace("${report.schoolComment}", "SC");
  assert.equal(expectedOutside(buildOverallPrompt(input)), rendered);
});

// ── Pause gate ──────────────────────────────────────────────────────────────

test("version-1 gate fails closed", () => {
  assert.equal(isLegacyReportBlocked({ rating_version: 1 }), true);
  assert.equal(isLegacyReportBlocked({}), true);
  assert.equal(isLegacyReportBlocked(null), true);
  assert.equal(isLegacyReportBlocked({ rating_version: 2 }), false);
  assert.equal(isLegacyPublishingPaused({ rating_version: 1, status: 2, published_at: null }), true);
  assert.equal(isLegacyPublishingPaused({ rating_version: 1, status: 2, published_at: "x" }), false);
  assert.equal(isLegacyPublishingPaused({ rating_version: 2, status: 2, published_at: null }), false);
});

// ── Source-level guarantees ─────────────────────────────────────────────────

test("approve route: pause gate runs before any write", () => {
  const src = read("app/api/reports/[id]/approve/route.ts");
  const gate = src.indexOf("isLegacyReportBlocked(report)");
  assert.ok(gate > 0);
  const firstWrite = src.search(/\.update\(|\.insert\(|\.upsert\(|\.delete\(/);
  assert.ok(gate < firstWrite);
  assert.ok(src.includes("409"));
});

test("cron: only version 2, claims publication before aggregating", () => {
  const src = read("app/api/cron/publish-reports/route.ts");
  assert.ok(src.includes('.eq("rating_version", 2)'));
  assert.ok(src.indexOf('.is("published_at", null)') < src.indexOf("publishReport("));
  assert.ok(src.includes("repairUnaggregatedReports"));
});

test("publishReport dispatches on version and throws for blocked v1", () => {
  const src = read("lib/publishReport.ts");
  assert.ok(src.indexOf("Number(report.rating_version) === 2") < src.indexOf("isLegacyReportBlocked(report)"));
  assert.ok(src.indexOf("isLegacyReportBlocked(report)") < src.indexOf("incrementSchoolAnalytics(report)"));
});

test("legacy analytics files: legacy-only weighting, risk deferred once new-format ratings exist, sentiment untouched", () => {
  const school = read("lib/incrementSchoolAnalytics.ts");
  const teacher = read("lib/updateTeacherAnalytics.ts");
  assert.ok(school.includes("Number(school.rating_review_count || 0)"));
  assert.ok(school.includes("Math.max(0, currentTotal - newFormatCount)"));
  assert.ok(/school\.avg_rating\s*\*\s*legacyCount\s*\+/.test(school));
  assert.ok(school.includes("/ (legacyCount + 1)"));
  assert.ok(school.includes("...(newFormatCount === 0 && { calculated_risk: calculatedRisk })"));
  assert.ok(/\n\s+sentiment,\n/.test(school), "schools.sentiment is still written by the legacy publisher");
  assert.ok(/total_reports: newTotal/.test(school) && /total_reviews:/.test(school), "shared counters still advance");
  assert.ok(teacher.includes("rating_review_count"));
  assert.ok(teacher.includes("Math.max(0, currentReports - newFormatCount)"));
  assert.ok(teacher.includes("(currentAvg * legacyReports + newRating) /"));
  assert.ok(teacher.includes("(legacyReports + 1)"));
  assert.equal((teacher.match(/\.\.\.riskUpdate,/g) || []).length, 1, "the single analytics update defers risk");
  assert.ok(!/\n\s+risk,\n/.test(teacher), "risk is only written through riskUpdate");
  // riskUpdate is built AFTER risk has been classified.
  assert.ok(teacher.indexOf("const riskUpdate") > teacher.indexOf('risk = "High"'));
  // total_reports still weights the return percentages for every report.
  assert.ok(teacher.includes("currentReports;"));
});

test("legacy analytics are imported only by publishReport", () => {
  const walk = (dir) => readdirSync(new URL(`../${dir}`, import.meta.url), { withFileTypes: true })
    .flatMap((e) => e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]);
  const files = [...walk("app"), ...walk("lib")].filter((f) => /\.(ts|tsx)$/.test(f));
  for (const f of files) {
    if (f === "lib/publishReport.ts" || f.startsWith("lib/incrementSchool") || f.startsWith("lib/updateTeacher")) continue;
    assert.ok(!/^\s*import[^;]*(incrementSchoolAnalytics|updateTeacherAnalytics)/m.test(read(f)), f);
  }
});

gitTest("reject route is unchanged", () => {
  const f = "app/api/reports/[id]/reject/route.ts";
  assert.equal(read(f).replace(/\r\n/g, "\n"), gitShow(f).replace(/\r\n/g, "\n"));
});

test("submit route: validation order and what is written", () => {
  const src = read("app/api/submit-report/route.ts");
  const order = ["isStaleRatingPayload(body)", "validateRatings(ratings)", "parsePositiveId(schoolId)", "SCHOOL_NOT_FOUND_MESSAGE", "TEACHER_NOT_FOUND_MESSAGE", "classifySubmission(", "analyzeReport(", ".insert("];
  let last = -1;
  for (const marker of order) {
    const i = src.indexOf(marker, Math.max(last, src.indexOf("export async function POST")));
    assert.ok(i > last, `${marker} out of order`);
    last = i;
  }
  assert.ok(!/\bsentiments\b/.test(src.replace(/\/\/.*$/gm, "")), "sentiments must not be read or written");
  for (const legacy of ["classroom_behavior", "lesson_preparedness", "staff_friendliness", "school_cleanliness", "support_level"]) {
    assert.ok(!src.includes(legacy + ":"), legacy);
  }
  assert.ok(src.includes("rating_version: RATING_VERSION_CURRENT"));
});

test("pages never default a missing legacy sentiment to Neutral", () => {
  const mine = read("app/my-reports/page.tsx");
  assert.ok(mine.includes("report.sentiments && <SentimentBadge"));
  const admin = read("app/(protected)/admin/(other pages)/schools/[id]/page.tsx");
  assert.ok(admin.includes("report.sentiment && ("));
});

// ── Migration text ──────────────────────────────────────────────────────────

const migration = read("supabase/migrations/20261216000000_new_review_ratings.sql");
const code = migration.replace(/--.*$/gm, "");

test("migration: functions are definer, empty search_path, service_role only", () => {
  assert.equal((code.match(/security definer/gi) || []).length, 2);
  assert.equal((code.match(/set search_path = ''/g) || []).length, 2);
  for (const fn of ["apply_report_aggregates(bigint, date)", "record_rating_aggregation_failure(bigint)"]) {
    for (const role of ["public", "anon", "authenticated"]) assert.ok(code.includes(`revoke all on function public.${fn} from ${role};`), `${fn} ${role}`);
    assert.ok(code.includes(`grant execute on function public.${fn} to service_role;`));
  }
});

test("migration: five guards, marker in the function, never sets published_at", () => {
  const fn = code.slice(code.indexOf("create or replace function public.apply_report_aggregates"), code.indexOf("create or replace function public.record_rating_aggregation_failure"));
  for (const g of ["r.rating_version is distinct from 2", "r.status is distinct from 2", "r.published_at is null", "r.feedback_only is distinct from false", "r.rating_aggregated_at is not null"]) assert.ok(fn.includes(g), g);
  assert.ok(fn.includes("update public.reports set rating_aggregated_at = v_now where id = r.id;"));
  assert.ok(!/published_at\s*=/.test(fn.replace(/h\.published_at/g, "")));
  assert.ok(!/update public\.reports set(?! rating_aggregated_at)/.test(fn));
  assert.ok(!/delete from/i.test(code));
});

test("migration: function never writes avg_rating, schools.sentiment or ai_summary", () => {
  const fn = code.slice(code.indexOf("create or replace function public.apply_report_aggregates"), code.indexOf("create or replace function public.record_rating_aggregation_failure"));
  const sets = [...fn.matchAll(/update public\.(teachers|schools) set([\s\S]*?)where id/g)].map((m) => m[2]);
  assert.equal(sets.length, 2);
  for (const set of sets) {
    assert.ok(!/\bavg_rating\s*=/.test(set) && !/\bsentiment\s*=/.test(set) && !/\bai_summary\s*=/.test(set));
  }
});

test("migration: failure recorder writes only the two tracking columns and has all seven conditions", () => {
  const fn = code.slice(code.indexOf("create or replace function public.record_rating_aggregation_failure"));
  const set = fn.match(/update public\.reports set([\s\S]*?)where id = p_report_id/)[1];
  assert.deepEqual(set.replace(/least\([^)]*\)::smallint/, "x").split(",").map((x) => x.trim().split(/\s*=/)[0]).sort(), ["rating_aggregation_attempts", "rating_aggregation_last_attempt_at"]);
  for (const c of ["rating_version = 2", "rating_aggregated_at is null", "feedback_only = false", "status = 2", "published_at is not null", "school_id is not null"]) assert.ok(fn.includes(c), c);
});

test("migration: existing reports rows are never updated or backfilled", () => {
  assert.ok(!/update public\.reports/i.test(code.replace(/create or replace function[\s\S]*?\$fn\$;/g, "")));
});

test("repair orders NULLS FIRST by last attempt and caps attempts", () => {
  const src = read("lib/ratedReportAggregation.ts");
  assert.ok(src.includes('"rating_aggregation_last_attempt_at", { ascending: true, nullsFirst: true }'));
  assert.equal(AUTO_RETRY_LIMIT, 5);
  assert.ok(src.includes("MAX_AGGREGATION_ATTEMPTS = AUTO_RETRY_LIMIT"));
});

// Top-level property names of the object literal that starts at `marker`.
// Nested objects, calls and parenthesised values are skipped, so only keys of
// the payload itself are returned.
function topLevelKeys(src, marker) {
  const start = src.indexOf(marker);
  assert.ok(start >= 0, `payload not found: ${marker}`);
  let i = src.indexOf("{", start + marker.length - 1);
  let depth = 0;
  let top = "";
  for (; i < src.length; i++) {
    const c = src[i];
    if (c === "{" || c === "(" || c === "[") { depth++; if (depth === 1) continue; }
    else if (c === "}" || c === ")" || c === "]") { depth--; if (depth === 0) break; }
    if (depth === 1) top += c;
  }
  return [...top.matchAll(/(?:^|[\s,])([a-z_]+)\s*:/g)].map((m) => m[1]);
}

test("legacy write key-parity: every column the legacy code updates is written by the SQL function or deliberately excluded", () => {
  // Keys of the real payload objects the legacy code writes, found by matching
  // braces (not by indentation): the school payload object and the teacher update.
  const keys = new Set([
    ...topLevelKeys(read("lib/incrementSchoolAnalytics.ts"), "const schoolUpdatePayload = {"),
    ...topLevelKeys(read("lib/updateTeacherAnalytics.ts"), '.from("teachers")\n    .update({'),
  ]);
  assert.ok(keys.size >= 15, "the payload parser found the legacy update objects");
  const excluded = new Set(["avg_rating", "sentiment", "calculated_risk", "risk", "ai_summary"]);
  const fn = code.slice(code.indexOf("create or replace function public.apply_report_aggregates"), code.indexOf("create or replace function public.record_rating_aggregation_failure"));
  const counterKeys = ["total_reports", "total_reviews", "return_to_school_percentage", "school_yes", "school_no", "school_maybe", "teacher_yes", "teacher_no", "teacher_maybe",
    "positive_reports", "neutral_reports", "negative_reports", "high_risk_reports", "high_risk_percentage", "return_to_teacher_percentage"];
  for (const k of counterKeys) { assert.ok(keys.has(k), `legacy no longer writes ${k}?`); assert.ok(fn.includes(`${k} =`), `SQL missing ${k}`); }
  assert.ok(fn.includes("calculated_risk =") && fn.includes("risk = v_risk"));
  for (const k of excluded) assert.ok(!new RegExp(`\\b${k}\\s*=`).test(fn.replace(/calculated_risk =|risk = v_risk/g, "")) || ["calculated_risk", "risk"].includes(k));
});

test("rollback refuses to run when version-2 reports exist, with no override", () => {
  const down = read("supabase/rollback/20261216000000_new_review_ratings_down.sql").replace(/--.*$/gm, "");
  assert.ok(down.indexOf("rating_version = 2") > 0);
  assert.ok(down.indexOf("raise exception") > 0 && down.indexOf("raise exception") < down.indexOf("drop function"));
  assert.ok(down.indexOf("raise exception") < down.indexOf("drop column"));
  assert.ok(/errcode = 'GTR05'/.test(down));
});

test("SQL test file: uses school_name for schools and never inserts into schools(name)", () => {
  const sql = read("supabase/tests/review_ratings.sql");
  assert.ok(!/insert into public\.schools \(name/.test(sql));
  assert.ok(sql.includes("insert into public.schools (school_name"));
  assert.ok(sql.includes("update public.reports set school_id = null"));
  assert.ok(sql.trimEnd().endsWith("rollback;"));
});

// ── Revised structure: no historical blend, truncated averages, exact-average risk, lock timeout ──

const stripSql = (t) => t.replace(/--.*$/gm, "");

test("migration: no historical snapshot or effective_ columns remain", () => {
  assert.ok(!/rating_hist|effective_avg_rating|effective_review_count/.test(migration));
  const fn = code.slice(code.indexOf("create or replace function public.apply_report_aggregates"), code.indexOf("create or replace function public.record_rating_aggregation_failure"));
  assert.ok(!/snapshot|h\.rating_version|v_hist/.test(fn));
});

test("migration: new generated columns truncate to two decimals and fall back to the legacy rating", () => {
  const expr = "trunc(div(rating_sum * 100, rating_review_count) / 100, 2)";
  for (const table of ["teachers", "schools"]) {
    const block = code.slice(code.indexOf(`alter table public.${table}\n  add column if not exists rating_avg`));
    assert.ok(block.includes(expr), table);
    assert.ok(/display_avg_rating numeric\s+generated always as \([\s\S]*?else avg_rating::numeric/.test(block), table);
  }
  assert.equal((code.match(/trunc\(div\(rating_sum \* 100, rating_review_count\) \/ 100, 2\)/g) || []).length, 4);
  // No rating average is rounded anywhere in the migration (the unrelated
  // return_to_school_percentage keeps its own round()).
  const rounded = code.split("\n").filter((l) => /\bround\(/.test(l));
  assert.equal(rounded.length, 1);
  assert.ok(/return_to_school_percentage/.test(rounded[0]));
});

test("migration: risk is classified from the exact average by cross-multiplication", () => {
  const fn = code.slice(code.indexOf("create or replace function public.apply_report_aggregates"), code.indexOf("create or replace function public.record_rating_aggregation_failure"));
  assert.ok(fn.includes("v_new_sum := t.rating_sum + v_teacher_vote;"));
  assert.ok(fn.includes("v_new_sum := s.rating_sum + v_school_vote;"));
  assert.equal((fn.match(/v_new_count := \w\.rating_review_count \+ 1;/g) || []).length, 2);
  assert.equal((fn.match(/when v_new_sum >= 4 \* v_new_count then 'Low'/g) || []).length, 2);
  assert.equal((fn.match(/when v_new_sum >= 3 \* v_new_count then 'Medium'/g) || []).length, 2);
  // no division, rounding or truncation feeds the risk label
  assert.ok(!/v_avg/.test(fn));
  assert.ok(!/risk[^;]*(round|trunc)\(/i.test(fn));
  // schools.sentiment is legacy-only.
  assert.ok(!/\bsentiment\s*=/.test(fn));
});

test("SQL boundary seeds in supabase/tests/review_ratings.sql agree with the TypeScript rules", () => {
  const sql = read("supabase/tests/review_ratings.sql");
  const sums = [4122, 796, 3995, 3992, 795, 596, 2995, 595];
  const counts = [999, 199, 999, 999, 199, 199, 999, 199];
  const shown = [4.12, 4.0, 3.99, 3.99, 3.99, 3.0, 2.99, 2.99];
  const risks = ["Low", "Low", "Medium", "Medium", "Medium", "Medium", "High", "High"];
  assert.ok(sql.includes(`array[${sums.join(", ")}]`));
  assert.ok(sql.includes(`array[${counts.join(", ")}]`));
  assert.ok(sql.includes(`array[${shown.map((n) => n.toFixed(2)).join(", ")}]`));
  assert.ok(sql.includes(`array[${risks.map((r) => `'${r}'`).join(",")}]`));
  assert.ok(!/ROUNDED|rounded two-decimal/.test(sql));
  sums.forEach((sum, i) => {
    // one more vote of 4.0 is applied by the test
    assert.equal(truncatedAverage(sum + 4, counts[i] + 1), shown[i], `shown ${i}`);
    assert.equal(classifyRiskFromTotals(sum + 4, counts[i] + 1), risks[i], `risk ${i}`);
  });
});

test("migration: 10 second lock_timeout right after begin; teachers, schools, then reports", () => {
  const begin = code.indexOf("begin;");
  const lock = code.indexOf("set local lock_timeout = '10s';");
  assert.ok(begin >= 0 && lock > begin);
  assert.ok(!/\S/.test(code.slice(begin + "begin;".length, lock)), "lock_timeout must be the first statement");
  const t = code.indexOf("alter table public.teachers");
  const sc = code.indexOf("alter table public.schools");
  const r = code.indexOf("alter table public.reports");
  assert.ok(lock < t && t < sc && sc < r);
  assert.ok(r < code.indexOf("create or replace function public.apply_report_aggregates"));
  assert.ok(code.trimEnd().endsWith("commit;"));
});

test("migration: attempt counter is capped at the smallint maximum", () => {
  const fn = code.slice(code.indexOf("create or replace function public.record_rating_aggregation_failure"));
  assert.ok(fn.includes("least(rating_aggregation_attempts + 1, 32767)::smallint"));
});

test("rollback: lock_timeout, guard before every destructive statement, new column set only", () => {
  const down = stripSql(read("supabase/rollback/20261216000000_new_review_ratings_down.sql"));
  const guard = down.indexOf("raise exception");
  assert.ok(down.indexOf("set local lock_timeout = '10s';") > down.indexOf("begin;"));
  assert.ok(down.indexOf("set local lock_timeout = '10s';") < guard);
  for (const word of ["drop function", "drop column", "drop constraint", "alter table"]) {
    assert.ok(guard < down.indexOf(word), `${word} must come after the guard`);
  }
  assert.ok(!/rating_hist|effective_/.test(down));
  for (const col of ["display_avg_rating", "rating_avg", "rating_review_count", "rating_sum"]) assert.ok(down.includes(`drop column if exists ${col}`), col);
  // generated columns are dropped before the columns they are computed from
  assert.ok(down.indexOf("drop column if exists display_avg_rating") < down.indexOf("drop column if exists rating_sum"));
  assert.ok(/errcode = 'GTR05'/.test(down));
  const header = read("supabase/rollback/20261216000000_new_review_ratings_down.sql");
  assert.ok(/forward fix/i.test(header) && /deploy the previous application code FIRST/i.test(header));
});

test("rollback: the lock order matches the migration (teachers, schools, reports)", () => {
  const down = stripSql(read("supabase/rollback/20261216000000_new_review_ratings_down.sql"));
  const t = down.indexOf("alter table public.teachers");
  const sc = down.indexOf("alter table public.schools");
  const r = down.indexOf("alter table public.reports");
  assert.ok(t > 0 && t < sc && sc < r);
});

// ── Browse, imports, tsconfig ───────────────────────────────────────────────

test("browse APIs sort and filter on the version-2 rating_avg and order by total_reports", () => {
  for (const f of ["app/api/browse-schools/route.ts", "app/api/browse-teachers/route.ts"]) {
    const src = read(f);
    assert.ok(src.includes('"rating_avg"'), f);
    assert.ok(src.includes('.order("rating_review_count"'), f); // V2 count (stored total_reports includes legacy reports)
    assert.ok(!/effective_|rating_hist/.test(src), f);
  }
});

test("no file still reads the removed effective_/rating_hist columns", () => {
  const walk = (dir) => readdirSync(new URL(`../${dir}`, import.meta.url), { withFileTypes: true })
    .flatMap((e) => e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]);
  for (const f of [...walk("app"), ...walk("lib")].filter((x) => /\.(ts|tsx)$/.test(x))) {
    assert.ok(!/effective_avg_rating|effective_review_count|rating_hist/.test(read(f)), f);
  }
});

test("tsconfig no longer allows .ts import extensions; pure modules need no relative imports", () => {
  assert.ok(!read("tsconfig.json").includes("allowImportingTsExtensions"));
  assert.ok(!/^import .* from "\.{1,2}\//m.test(read("lib/reviewQuestions.ts")));
  assert.ok(!/from "[^"]*reviewQuestions/.test(read("lib/reportsCsv.ts")));
  assert.ok(!/\.ts"/.test(read("lib/reportsCsv.ts")));
});

// ── Admin retry route ───────────────────────────────────────────────────────

test("reaggregate route: admin only, eligibility before any write, publication month, no status writes", () => {
  const src = read("app/api/reports/[id]/reaggregate/route.ts");
  const post = src.indexOf("export async function POST");
  const order = ["requireAdmin()", "parsePositiveId(rawId)", '.from("reports")', "feedback_only === true", "rating_version !== 2", "report.status !== 2", "rating_aggregated_at", "applyAggregates(", "recordAggregationFailure("];
  let last = post;
  for (const marker of order) {
    const i = src.indexOf(marker, last);
    assert.ok(i >= last && i > 0, `${marker} out of order`);
    last = i;
  }
  assert.ok(src.includes("monthOf(report.published_at)"));
  // The summaries run after the response, so a slow or timed-out summary can
  // never make a committed count look like a failed one; failures are only
  // recorded when applyAggregates itself throws.
  // (They are scheduled with scheduleSummaries(), which runs them via after(),
  // logs the outcome and stores any summary failure for the AI Summary Error button.)
  assert.ok(src.includes("await scheduleSummaries(report, result)"));
  assert.ok(!src.includes("generateRatingSummaries(") && !src.includes("after(async"), "no inline summary call: it goes through the recording helper");
  assert.ok(!src.includes("runAggregation"), "summaries must not run inside the aggregation try");
  const failure = src.indexOf("recordAggregationFailure(report.id)");
  assert.ok(failure > src.indexOf("catch (aggregationError") && failure < src.indexOf("scheduleSummaries(report, result)"), "failure recorded only for the aggregation call");
  // applied:false is distinguished: already counted (success) vs no longer eligible (409).
  assert.ok(src.includes("alreadyApplied: true") && src.includes("no longer eligible"));
  assert.ok(!/\.update\(|\.insert\(|\.delete\(|\.upsert\(/.test(src), "the route itself never writes rows");
  assert.ok(!/published_at:|status:\s*2/.test(src.replace(/"[^"]*"/g, "")));
  for (const code of ["NOT_ELIGIBLE", "DATA_DEFECT", "AGGREGATION_FAILED"]) assert.ok(src.includes(code), code);
  assert.ok(!/MAX_AGGREGATION_ATTEMPTS|AUTO_RETRY_LIMIT/.test(src), "the automatic cap does not apply to the manual retry");
});

test("admin UI: the retry panel is rendered by ViewReport and calls the admin route", () => {
  assert.ok(read("app/components/ViewReport.tsx").includes("<RatingUpdatePanel"));
  const panel = read("app/components/RatingUpdatePanel.tsx");
  assert.ok(panel.includes("/api/reports/${report.id}/reaggregate") && panel.includes('method: "POST"'));
  assert.ok(panel.includes("Rating update needed"));
});

// ── Corrections: teacher analytics, rollback lock, retry panel, admin labels ─

test("teacher analytics: the read throws on error, selects every field the calculation uses, and a missing row is not an error", () => {
  const src = read("lib/updateTeacherAnalytics.ts");
  const reader = src.slice(src.indexOf("export async function readTeacherAnalytics"), src.indexOf("export async function updateTeacherAnalytics"));
  assert.ok(reader.includes(".select(TEACHER_ANALYTICS_COLUMNS)") && reader.includes(".maybeSingle()"));
  const check = reader.indexOf("if (error)");
  assert.ok(check > 0 && reader.indexOf("throw new Error", check) > check && reader.indexOf("return data", check) > check);
  // The selected columns are exactly what the calculation reads from `analytics`.
  const columns = src.match(/TEACHER_ANALYTICS_COLUMNS =\s*"([^"]+)"/)[1].split(",");
  const used = new Set([...src.matchAll(/analytics\?\.([a-z_]+)/g)].map((m) => m[1]));
  for (const field of used) assert.ok(columns.includes(field), `${field} is read but not selected`);
  for (const field of ["rating_review_count", "total_reports", "avg_rating", "high_risk_reports", "return_to_teacher_percentage"]) {
    assert.ok(columns.includes(field), `${field} must be selected`);
  }
  assert.ok(columns.includes("ai_summary"), "ai_summary is used for the summary prompt");
  // update: reads itself unless the caller already did, and never before the check.
  const update = src.slice(src.indexOf("export async function updateTeacherAnalytics"));
  assert.ok(update.includes("preloaded ? preloaded.analytics : await readTeacherAnalytics(teacherId)"));
  assert.ok(update.indexOf("readTeacherAnalytics(teacherId)") < update.indexOf(".update("));
});

test("publishReport: a failed teacher read is detected before any monthly, school or teacher write", () => {
  const src = read("lib/publishReport.ts");
  const read1 = src.indexOf("await readTeacherAnalytics(report.teacher_id)");
  assert.ok(read1 > 0);
  const legacy = src.indexOf("isLegacyReportBlocked(report)");
  assert.ok(legacy > 0 && read1 > legacy, "the legacy path only");
  for (const write of ['.from("school_monthly_stats")', ".upsert(", "incrementSchoolAnalytics(report)", "updateTeacherAnalytics(report"]) {
    assert.ok(read1 < src.indexOf(write, legacy), `${write} must come after the teacher read`);
  }
  // The same row is reused (no second read, no duplicate update).
  assert.ok(src.includes("updateTeacherAnalytics(report, teacherAnalytics)"));
  assert.equal((src.match(/updateTeacherAnalytics\(/g) || []).length, 1);
  assert.equal((src.match(/incrementSchoolAnalytics\(/g) || []).length, 1);
  assert.equal((src.match(/readTeacherAnalytics\(/g) || []).length, 1);
});

test("teacher analytics: missing feedback text or a summary failure only skips the optional summary", () => {
  const src = read("lib/updateTeacherAnalytics.ts");
  assert.ok(!/if \(!feedbackText\.trim\(\)\) \{\s*return;/.test(src), "no early return before the analytics update");
  assert.ok(src.includes("if (feedbackText.trim())"));
  assert.equal((src.match(/\.from\("teachers"\)\s*\.update\(/g) || []).length, 1, "one unconditional analytics update");
  // The update comes after the summary try/catch, and carries the summary only when one was made.
  const updateAt = src.search(/\.from\("teachers"\)\s*\.update\(/);
  assert.ok(updateAt > src.indexOf("Teacher summary generation failed"), "the analytics update runs after the summary try/catch");
  assert.ok(src.includes("...(summaryUpdate ?? {}),"));
  for (const field of ["total_reports: totalReports", "high_risk_reports: highRiskReports", "avg_rating: avgRating", "return_to_teacher_percentage: returnToTeacherPercentage", "teacher_yes:", "teacher_no:", "teacher_maybe:"]) {
    assert.ok(src.includes(field), field);
  }
  // Same cadence as before: first report and every 5th.
  assert.ok(src.includes("totalReports === 1 ||") && src.includes("totalReports % 5 === 0"));
});

test("rollback: public.reports is locked against writes before the guard, after lock_timeout", () => {
  const down = stripSql(read("supabase/rollback/20261216000000_new_review_ratings_down.sql"));
  const begin = down.indexOf("begin;");
  const timeout = down.indexOf("set local lock_timeout = '10s';");
  const lock = down.indexOf("lock table public.reports in share row exclusive mode;");
  const guard = down.indexOf("raise exception");
  assert.ok(begin >= 0 && timeout > begin && lock > timeout && guard > lock);
  assert.ok(lock < down.indexOf("drop function") && lock < down.indexOf("alter table"));
  assert.ok(/errcode = 'GTR05'/.test(down));
});

test("retry panel: only a recorded failure raises the local attempt count; list rows are refreshed", () => {
  const panel = read("app/components/RatingUpdatePanel.tsx");
  assert.ok(panel.includes('data.code === "AGGREGATION_FAILED"'));
  assert.ok(panel.includes("onRatingsCounted?.("));
  assert.ok(read("app/components/ViewReport.tsx").includes("onRatingsCounted={onRatingsCounted}"));
  for (const f of ["app/(protected)/admin/(other pages)/reports/page.tsx", "app/(protected)/admin/(other pages)/dashboard/page.tsx"]) {
    const src = read(f);
    assert.ok(src.includes("onRatingsCounted={(reportId, countedAt)") && src.includes("rating_aggregated_at: countedAt"), f);
  }
});

test("admin teacher table shows plain report count and rating with no explanatory captions", () => {
  // The teacher table moved into its own lazily loaded file next to the page;
  // the checks cover both files together, exactly as before.
  const src =
    read("app/(protected)/admin/(other pages)/schools/[id]/page.tsx") +
    read("app/(protected)/admin/(other pages)/schools/[id]/TeachersTab.tsx");
  const teachersTab = read("app/(protected)/admin/(other pages)/schools/[id]/TeachersTab.tsx");
  assert.ok(!teachersTab.includes("Teacher Rating (new format,"));
  assert.ok(!teachersTab.includes("Return-based score"));
  assert.ok(!teachersTab.includes("new-format"));
  // The legacy "Earlier reviews" line is no longer shown anywhere: legacy data is never displayed as a rating.
  assert.ok(!src.includes("earlierReviewsText"));
  assert.ok(!/(teacher|schoolData) as any/.test(src), "no new `as any` casts for the rating helpers");
  for (const f of ["app/browse-teacher/page.tsx", "app/teacher/[id]/page.tsx", "app/browse-school/page.tsx", "app/school/[id]/page.tsx"]) {
    assert.ok(!read(f).includes("earlierReviewsText"), f);
  }
});

test("CSV: the four AI strengths / issues columns are not exported, even when the data has them (and none is appended as an extra column)", () => {
  const row = {
    id: 1, created_at: "2026-12-20T10:00:00Z", status: 2, feedback_only: false, school_name: "S", user_id: 9,
    AI_sentiment: "Positive", AI_riskLevel: "Low",
    AI_teacherStrength: ["SECRET_TEACHER_STRENGTH"], AI_teacherIssues: ["SECRET_TEACHER_ISSUE"],
    AI_schoolStrength: ["SECRET_SCHOOL_STRENGTH"], AI_schoolIssues: ["SECRET_SCHOOL_ISSUE"],
  };
  const csv = buildReportsCsv([row], "UTC").replace(/^﻿/, "");
  const header = csv.split("\r\n")[0].split(",");
  assert.ok(!header.some((h) => /Strength|Issues/i.test(h)), header.join("|"));
  assert.ok(!/SECRET_/.test(csv));
  // The sentiment and risk columns next to them are still exported.
  assert.ok(header.includes("AI Sentiment") && header.includes("AI Risk Level"));
});
