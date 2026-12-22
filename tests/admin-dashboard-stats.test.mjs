// Run with: node --experimental-strip-types --test tests/admin-dashboard-stats.test.mjs
//
// Dashboard report statistics count only reports that are approved (status 2),
// not feedback-only and actually published (published_at set). The real route
// runs against the recording FAKE Supabase client; each recorded query is
// evaluated here against an in-memory set of reports.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";

register("./helpers/alias-loader.mjs", import.meta.url);

const { GET } = await import("../app/api/admin/dashboard-stats/route.ts");

const NOW = new Date();
const inThisMonth = new Date(NOW.getFullYear(), NOW.getMonth(), 1, 0, 0, 1).toISOString();
const base = { status: 2, feedback_only: false, published_at: "2026-01-01T00:00:00Z", created_at: inThisMonth, rating_version: 2 };

const REPORTS = [
  { id: 1, ...base, AI_sentiment: "Positive" }, // counted
  { id: 2, ...base, AI_sentiment: "Negative" }, // counted
  { id: 3, ...base, AI_sentiment: "Neutral" }, // counted
  { id: 4, ...base, AI_sentiment: "Positive", published_at: null }, // approved, delayed, not published
  { id: 5, ...base, AI_sentiment: "Negative", published_at: null },
  { id: 6, ...base, AI_sentiment: "Positive", feedback_only: true }, // feedback only
  { id: 7, ...base, AI_sentiment: "Positive", status: 1, published_at: null }, // pending
  { id: 8, ...base, AI_sentiment: "Negative", status: 3, published_at: null }, // rejected
  { id: 9, ...base, AI_sentiment: "Negative", status: 3 }, // rejected even with a stale published_at
  // Legacy (version 1) reports that are otherwise published: never counted on the dashboard.
  { id: 10, ...base, AI_sentiment: "Positive", rating_version: 1 },
  { id: 11, ...base, AI_sentiment: "Negative", rating_version: 1 },
  { id: 12, ...base, AI_sentiment: "Neutral", rating_version: null },
];

function count(query) {
  return REPORTS.filter((r) => {
    for (const s of query.steps) {
      const [name, col, a, b] = s;
      if (name === "eq" && r[col] !== a) return false;
      if (name === "not" && a === "is" && b === null && (r[col] === null || r[col] === undefined)) return false;
      if (name === "gte" && !(r[col] >= a)) return false;
      if (name === "lt" && !(r[col] < a)) return false;
      if (name === "lte" && !(r[col] <= a)) return false;
    }
    return true;
  }).length;
}

const run = async () => {
  globalThis.__t = {
    log: [],
    answer: (q) => (q.table === "reports" ? { data: null, error: null, count: count(q) } : { data: null, error: null }),
    rpc: async () => ({ data: 5, error: null }),
  };
  const res = await GET();
  return { res, body: await res.json(), log: globalThis.__t.log };
};

test("only published, approved, non feedback-only reports are counted", async () => {
  const { res, body } = await run();
  assert.equal(res.status, 200);
  assert.equal(body.positiveReports, 1, "approved + published normal report counted");
  assert.equal(body.negativeReports, 1);
  assert.equal(body.neutralReports, 1);
  assert.equal(body.totalReports, 3, "unpublished, feedback-only, pending and rejected excluded");
  assert.equal(body.negativeReportsCurrentMonth, 1);
  assert.equal(body.totalReportsCurrentMonth, 3);
  assert.equal(body.reportsThisWeek <= 3, true);
});

test("approved but unpublished reports are excluded; they count once published", async () => {
  REPORTS.find((r) => r.id === 4).published_at = "2026-02-01T00:00:00Z";
  try {
    const { body } = await run();
    assert.equal(body.positiveReports, 2);
    assert.equal(body.totalReports, 4);
  } finally {
    REPORTS.find((r) => r.id === 4).published_at = null;
  }
});

test("every report query asks for status 2, feedback_only false and published_at not null", async () => {
  const { log } = await run();
  const reportQueries = log.filter((q) => q.table === "reports");
  assert.equal(reportQueries.length, 9);
  for (const q of reportQueries) {
    const has = (n, ...args) => q.steps.some((s) => s[0] === n && args.every((a, i) => s[i + 1] === a));
    assert.ok(has("eq", "status", 2));
    assert.ok(has("eq", "feedback_only", false));
    assert.ok(has("not", "published_at", "is", null));
  }
});

test("the recent-reports and high-risk lists are unchanged (all statuses / teacher counters)", () => {
  const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
  assert.ok(!/published_at/.test(read("app/api/admin/recent-reports/route.ts")));
  assert.ok(!/published_at/.test(read("app/api/admin/high-risk-teachers/route.ts")));
});
