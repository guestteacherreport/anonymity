// Run with: node --experimental-strip-types --test tests/browse-rating-filter.test.mjs
//
// Browse Teachers / Browse Schools minimum-rating filter. The real routes run
// against the recording FAKE Supabase client; an evaluator applies the recorded
// gt / gte (and the rating_avg sort) to an in-memory table. The filter compares
// the STORED version-2 rating_avg (two-decimal), not the one-decimal text, and a
// row with no version-2 rating review never qualifies: the legacy fallback
// column display_avg_rating / avg_rating is never read.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";

register("./helpers/alias-loader.mjs", import.meta.url);

const { GET: browseTeachers } = await import("../app/api/browse-teachers/route.ts");
const { GET: browseSchools } = await import("../app/api/browse-schools/route.ts");

const RATINGS = [5, 4.5, 4.01, 4, 3.99, 3.5, 3, 2.99, 2, 1.01, 1, 0.5, 0];
// Legacy-only entities: no version-2 review, but an old rating that the generated
// display_avg_rating column falls back to. They must never be matched or ranked.
const LEGACY_ONLY = [4.8, 3.2];
const rows = () => [
  ...RATINGS.map((r, i) => ({ id: i + 1, name: `T${i}`, school_name: `S${i}`, rating_avg: r, rating_review_count: 1, display_avg_rating: r, total_reports: 1 })),
  ...LEGACY_ONLY.map((r, i) => ({ id: 100 + i, name: `L${i}`, school_name: `L${i}`, rating_avg: null, rating_review_count: 0, avg_rating: r, display_avg_rating: r, total_reports: 9 })),
];

function answer(q) {
  let data = rows();
  for (const [n, c, v] of q.steps) {
    if (n === "gt") data = data.filter((r) => r[c] !== null && r[c] > v);
    if (n === "gte") data = data.filter((r) => r[c] !== null && r[c] >= v);
  }
  data.sort((a, b) => (b.rating_avg ?? -1) - (a.rating_avg ?? -1));
  return { data, count: data.length, error: null };
}

const run = async (GET, qs) => {
  globalThis.__t = { log: [], answer };
  const url = `http://x/api?${qs}`;
  const req = Object.assign(new Request(url), { nextUrl: new URL(url) });
  const body = await (await GET(req)).json();
  return (body.teachers ?? body.schools).map((r) => (r.rating_review_count > 0 ? r.rating_avg : `legacy:${r.avg_rating ?? r.display_avg_rating}`));
};

for (const [label, GET, key] of [["teachers", browseTeachers, "teachers"], ["schools", browseSchools, "schools"]]) {
  test(`${label}: 4+ includes 4.00 and above, excludes 3.99`, async () => {
    const got = await run(GET, "rating=4");
    assert.deepEqual(got, [5, 4.5, 4.01, 4]);
    assert.ok(!got.includes(3.99));
  });

  test(`${label}: the other options use the same >= boundary`, async () => {
    assert.deepEqual(await run(GET, "rating=3"), [5, 4.5, 4.01, 4, 3.99, 3.5, 3]);
    assert.deepEqual(await run(GET, "rating=2"), [5, 4.5, 4.01, 4, 3.99, 3.5, 3, 2.99, 2]);
    assert.deepEqual(await run(GET, "rating=1"), [5, 4.5, 4.01, 4, 3.99, 3.5, 3, 2.99, 2, 1.01, 1]);
  });

  test(`${label}: no rating filter returns everything, several options use the lowest minimum, "4+" label value parses`, async () => {
    assert.equal((await run(GET, "")).length, RATINGS.length + LEGACY_ONLY.length);
    assert.deepEqual(await run(GET, "rating=4&rating=3"), await run(GET, "rating=3"));
    assert.deepEqual(await run(GET, "rating=4%2B"), [5, 4.5, 4.01, 4]);
  });

  test(`${label}: filters the stored two-decimal version-2 rating with gte and requires a version-2 review`, async () => {
    globalThis.__t = { log: [], answer };
    await run(GET, "rating=4");
    const q = globalThis.__t.log.find((x) => x.steps.some((s) => s[0] === "gte"));
    assert.deepEqual(q.steps.find((s) => s[0] === "gte").slice(1), ["rating_avg", 4]);
    assert.deepEqual(q.steps.find((s) => s[0] === "gt").slice(1), ["rating_review_count", 0]);
    assert.deepEqual(q.steps.filter((s) => s[0] === "order").map((s) => s[1]), [key === "teachers" ? "name" : "school_name", "rating_avg", "rating_review_count", "id"]);
    assert.deepEqual(q.steps.find((s) => s[0] === "order" && s[1] === "rating_avg").slice(1), ["rating_avg", { ascending: false, nullsFirst: false }]);
  });

  test(`${label}: legacy-only entities never qualify for a rating filter, whatever their old rating`, async () => {
    for (const r of [1, 2, 3, 4]) {
      const got = await run(GET, `rating=${r}`);
      assert.ok(!got.some((v) => String(v).startsWith("legacy:")), `rating=${r}`);
    }
  });

  test(`${label}: sorting uses the version-2 rating; legacy-only entities sort last`, async () => {
    const got = await run(GET, "");
    assert.deepEqual(got.slice(0, 3), [5, 4.5, 4.01]);
    assert.ok(got.slice(-2).every((v) => String(v).startsWith("legacy:")));
  });
}

test("there is no 0+ option: removed from both pages and the URL parser", async () => {
  const { RATING_OPTIONS, parseBrowseState } = await import("../lib/browseList.ts");
  assert.deepEqual([...RATING_OPTIONS], [4, 3, 2, 1]);
  assert.deepEqual(parseBrowseState(new URLSearchParams("rating=0&rating=3"), "teacher").ratings, [3]);
  for (const f of ["app/browse-school/page.tsx", "app/browse-teacher/page.tsx"]) {
    assert.ok(!readFileSync(new URL(`../${f}`, import.meta.url), "utf8").includes("0.0+"), f);
  }
});

test("no strict comparison on the rating remains and the legacy-fallback columns are not used", () => {
  for (const f of ["app/api/browse-teachers/route.ts", "app/api/browse-schools/route.ts"]) {
    const src = readFileSync(new URL(`../${f}`, import.meta.url), "utf8").replace(/^\s*\/\/.*$/gm, "");
    assert.ok(!/\.gt\("rating_avg"/.test(src), f);
    assert.match(src, /\.gte\("rating_avg", minRating\)/);
    assert.match(src, /\.gt\("rating_review_count", 0\)/);
    assert.ok(!src.includes("display_avg_rating"), `${f} must not read display_avg_rating (legacy fallback)`);
    assert.ok(!/\bavg_rating\b/.test(src.replace(/rating_avg/g, "")), `${f} must not read the legacy avg_rating`);
  }
});

// ── Displayed rating versus filter eligibility ──────────────────────────────
// The rating is DISPLAYED truncated to one decimal (3.99 -> "3.9"), but the
// Browse "4+" filter compares the EXACT stored average (rating_avg >= 4). The
// two are different calculations and must stay different: a row shown as "3.9"
// (3.90-3.99) never matches "4+", and only exact 4.00 and above is shown as "4.0"+.
const { formatAggregateRating } = await import("../lib/reviewQuestions.ts");

for (const [label, GET] of [["teachers", browseTeachers], ["schools", browseSchools]]) {
  test(`${label}: 3.99 is displayed as 3.9 AND excluded from 4+; 4.00 is displayed as 4.0 AND included`, async () => {
    assert.equal(formatAggregateRating(3.99), "3.9");
    assert.equal(formatAggregateRating(4), "4.0");
    const eligible = await run(GET, "rating=4");
    assert.ok(eligible.includes(4) && !eligible.includes(3.99));
    // Every row the 4+ filter returns is displayed as 4.0 or higher; no row
    // displayed as 4.0 is excluded by it, and 3.99 (shown 3.9) stays below the line.
    for (const r of eligible) assert.ok(Number(formatAggregateRating(r)) >= 4, String(r));
    for (const r of RATINGS) {
      assert.equal(eligible.includes(r), r >= 4, `${r} is eligible only when its exact value is >= 4`);
    }
  });

  test(`${label}: the 4+ filter source compares the stored average, never the formatted text`, () => {
    const src = readFileSync(new URL(`../app/api/browse-${label}/route.ts`, import.meta.url), "utf8");
    assert.ok(src.includes('.gte("rating_avg", minRating)'));
    assert.ok(!src.includes("formatAggregateRating"));
  });
}

// ── Risk filters only include rows with a version-2 rating review ──────────
const stepsOf = (q) => q.steps.map((s) => s.slice(0, 3));
const hasStep = (q, name, col, val) => q.steps.some((s) => s[0] === name && s[1] === col && (val === undefined || s[2] === val));

for (const [label, GET, riskColumn] of [["teachers", browseTeachers, "risk"], ["schools", browseSchools, "calculated_risk"]]) {
  test(`browse ${label}: the risk filter requires rating_review_count > 0 and uses ${riskColumn}`, async () => {
    globalThis.__t = { log: [], answer };
    const url = "http://x/api?risk=High";
    await GET(Object.assign(new Request(url), { nextUrl: new URL(url) }));
    const q = globalThis.__t.log.find((x) => x.steps.some((s) => s[0] === "eq" && s[1] === riskColumn));
    assert.ok(q, `eq ${riskColumn} recorded: ${JSON.stringify(globalThis.__t.log.map(stepsOf))}`);
    assert.ok(hasStep(q, "gt", "rating_review_count", 0));
    assert.ok(hasStep(q, "eq", riskColumn, "High"));
    assert.ok(!q.steps.some((s) => s[0] === "eq" && s[1] === "calculated_risk" && riskColumn === "risk"), "teachers have no calculated_risk filter");
  });
}

test("admin schools list: the risk filter also requires a version-2 rating review", async () => {
  const { GET } = await import("../app/api/schools/route.ts");
  globalThis.__t = { log: [], answer: () => ({ data: [], count: 0, error: null }) };
  const url = "http://x/api/schools?risk=High";
  await GET(Object.assign(new Request(url), { nextUrl: new URL(url) }));
  const q = globalThis.__t.log.find((x) => x.steps.some((s) => s[0] === "eq" && s[1] === "calculated_risk"));
  assert.ok(q);
  assert.ok(hasStep(q, "gt", "rating_review_count", 0));
  // No risk filter: no version-2 requirement is added.
  globalThis.__t = { log: [], answer: () => ({ data: [], count: 0, error: null }) };
  const url2 = "http://x/api/schools";
  await GET(Object.assign(new Request(url2), { nextUrl: new URL(url2) }));
  assert.ok(!globalThis.__t.log.some((x) => hasStep(x, "gt", "rating_review_count")));
});
