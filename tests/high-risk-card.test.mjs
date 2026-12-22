// Run with: node --experimental-strip-types --test tests/high-risk-card.test.mjs
//
// High-Risk Alert cards (dashboard preview and View All page) show the Teacher
// Rating and Rating Reviews from the alerts API, not the old return-question
// percentage.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { alertRatingReviewsText, alertTeacherRatingText, formatAggregateRating } from "../lib/reviewQuestions.ts";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const PAGES = {
  "dashboard preview": "app/(protected)/admin/(other pages)/dashboard/page.tsx",
  "View All page": "app/(protected)/admin/(other pages)/high-risk-alerts/page.tsx",
};

test("High-Risk card rating: the shared one-decimal truncation, so a High-Risk average never reads 3.0", () => {
  const cases = [[0, "0.0"], [0.5, "0.5"], [1.96, "1.9"], [2, "2.0"], [2.5, "2.5"], [2.86, "2.8"], [2.9, "2.9"], [2.95, "2.9"], [2.96, "2.9"], [2.97, "2.9"], [2.98, "2.9"], [2.99, "2.9"], [2.999, "2.9"], [2.9999, "2.9"]];
  for (const [v, shown] of cases) {
    assert.equal(alertTeacherRatingText({ rating_avg: v }), `${shown} out of 5`, String(v));
    assert.equal(alertTeacherRatingText({ rating_avg: String(v) }), `${shown} out of 5`, `"${v}"`);
  }
  // Every value, High or not, follows the shared formatter exactly.
  for (const v of [3, 3.04, 3.06, 3.5, 3.86, 3.99, 4, 4.06, 5]) {
    assert.equal(alertTeacherRatingText({ rating_avg: v }), `${formatAggregateRating(v)} out of 5`, String(v));
  }
  // No average below 3 is ever shown as 3.0.
  for (let h = 0; h < 300; h++) assert.notEqual(alertTeacherRatingText({ rating_avg: h / 100 }), "3.0 out of 5", String(h / 100));
});

test("missing or invalid values show N/A and never throw", () => {
  for (const t of [null, undefined, {}, { rating_avg: null }, { rating_avg: "" }, { rating_avg: "abc" }]) {
    assert.equal(alertTeacherRatingText(t), "N/A");
  }
  for (const t of [null, undefined, {}, { rating_review_count: null }, { rating_review_count: "x" }, { rating_review_count: -2 }]) {
    assert.equal(alertRatingReviewsText(t), "N/A");
  }
});

test("rating reviews is the count the API returned", () => {
  assert.equal(alertRatingReviewsText({ rating_review_count: 3 }), "3");
  assert.equal(alertRatingReviewsText({ rating_review_count: "12" }), "12");
  assert.equal(alertRatingReviewsText({ rating_review_count: 0 }), "0");
});

test("the shared formatter truncates to one decimal (no rounding, no cap, no High-Risk special case)", () => {
  const cases = [[3.866, "3.8"], [3.85, "3.8"], [3.84, "3.8"], [3.89, "3.8"], [4.05, "4.0"], [4.06, "4.0"], [3.99, "3.9"], [3.96, "3.9"], [2.96, "2.9"], [2.99, "2.9"], [2.95, "2.9"], [3, "3.0"], [4, "4.0"]];
  for (const [v, t] of cases) assert.equal(formatAggregateRating(v), t, String(v));
  const src = read("lib/reviewQuestions.ts");
  const fn = src.slice(src.indexOf("export function formatAggregateRating("), src.indexOf("export function formatAggregateRatingForPrompt"));
  assert.ok(!/alert|2\.96|< ?3\b/.test(fn.replace(/\/\/.*$/gm, "")), "no High-Risk special case inside the shared formatter");
});

test("only the High-Risk cards use the special helper", () => {
  const users = [];
  const walk = (dir) => readdirSync(new URL(`../${dir}`, import.meta.url), { withFileTypes: true }).forEach((e) => {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) walk(rel);
    else if (/\.(ts|tsx)$/.test(e.name) && read(rel).includes("alertTeacherRatingText")) users.push(rel);
  });
  walk("app"); walk("lib");
  assert.deepEqual(users.sort(), ["app/(protected)/admin/(other pages)/dashboard/page.tsx", "app/(protected)/admin/(other pages)/high-risk-alerts/page.tsx", "lib/reviewQuestions.ts"].sort());
});

for (const [name, file] of Object.entries(PAGES)) {
  test(`${name}: shows Teacher Rating and Rating Reviews, keeps the High Risk badge, no old percentage`, () => {
    const src = read(file);
    assert.match(src, /Teacher Rating: \{alertTeacherRatingText\(teacher\)\}/);
    assert.match(src, /Rating Reviews: \{alertRatingReviewsText\(teacher\)\}/);
    assert.match(src, />High Risk<\/span>/);
    assert.ok(!/highRiskPercentage|high_risk_percentage|% High Risk/.test(src));
  });

  test(`${name}: computes nothing itself (no rating or risk arithmetic on the teacher)`, () => {
    const src = read(file);
    assert.ok(!/classifyRisk|rating_sum|truncatedAverage/.test(src));
    assert.ok(!/teacher\.rating_avg\s*[*+\-/<>]/.test(src));
  });
}

test("dashboard preview still asks for two teachers and the View All page for ten", () => {
  assert.match(read(PAGES["dashboard preview"]), /limit: "2"/);
  assert.match(read(PAGES["View All page"]), /limit: "10"/);
});
