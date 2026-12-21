// Run with: node --experimental-strip-types --test tests/admin-recent-reports.test.mjs
//
// Dashboard "Recent Reports" endpoint. The real route runs against a recording
// FAKE Supabase client (tests/helpers/): no database, network or credential.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";

register("./helpers/alias-loader.mjs", import.meta.url);

const { GET, RECENT_REPORTS_LIMIT } = await import("../app/api/admin/recent-reports/route.ts");
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

const setup = (answer) => {
  globalThis.__t = { log: [], answer };
};
const T = () => globalThis.__t;
const steps = (q, name) => q.steps.filter((s) => s[0] === name).map((s) => s.slice(1));

const ROWS = [
  { id: 30, user_id: 7, tags: ["a", "b"], school_name: "S3", post_as: 1, your_name: "Anonymous" },
  { id: 29, user_id: 7, tags: null, school_name: "S2", post_as: 2, your_name: "Pat" },
  { id: 28, user_id: null, tags: "bad", school_name: "S1", post_as: 1, your_name: "Anonymous" },
];
const answer = (q) => {
  if (q.table === "reports") return { data: ROWS, error: null };
  if (q.table === "users") return { data: [{ id: 7, full_name: "Real Name", email: "real@example.com" }], error: null };
  return { data: null, error: null };
};

test("asks for the 3 newest reports in the same order as /api/reports, with no exact count", async () => {
  setup(answer);
  const res = await GET();
  assert.equal(res.status, 200);
  const q = T().log.find((x) => x.table === "reports");
  assert.equal(RECENT_REPORTS_LIMIT, 3);
  assert.deepEqual(steps(q, "select"), [["*"]], "all columns, no count option");
  assert.deepEqual(steps(q, "order"), [["created_at", { ascending: false }], ["id", { ascending: false }]]);
  assert.deepEqual(steps(q, "range"), [[0, 2]]);
});

test("returns { data } with tags normalised and the internal submitter fields attached", async () => {
  setup(answer);
  const body = await (await GET()).json();
  assert.deepEqual(Object.keys(body), ["data"]);
  assert.equal(body.data.length, 3);
  assert.deepEqual(body.data.map((r) => r.id), [30, 29, 28]);
  assert.deepEqual(body.data[0].tags, ["a", "b"]);
  assert.deepEqual(body.data[1].tags, []);
  assert.deepEqual(body.data[2].tags, []);
  // An Anonymous report is still traceable by an admin.
  assert.equal(body.data[0].your_name, "Anonymous");
  assert.equal(body.data[0].submitter_name, "Real Name");
  assert.equal(body.data[0].submitter_email, "real@example.com");
  assert.equal(body.data[2].submitter_name, null);
  assert.equal(body.data[2].submitter_email, null);
  // Original columns are untouched.
  assert.equal(body.data[1].school_name, "S2");
});

test("looks submitters up once, only for the ids present", async () => {
  setup(answer);
  await GET();
  const users = T().log.filter((x) => x.table === "users");
  assert.equal(users.length, 1);
  assert.deepEqual(steps(users[0], "in"), [["id", [7]]]);
});

test("skips the submitter lookup when no row has a user", async () => {
  setup((q) => (q.table === "reports" ? { data: [{ id: 1, user_id: null, tags: [] }], error: null } : answer(q)));
  const body = await (await GET()).json();
  assert.equal(T().log.filter((x) => x.table === "users").length, 0);
  assert.equal(body.data[0].submitter_name, null);
});

test("is admin-only: a denied caller never reaches the database", async () => {
  setup(answer);
  T().adminDenied = new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 });
  const res = await GET();
  assert.equal(res.status, 401);
  assert.equal(T().log.length, 0);
});

test("a database error is a 500, not a crash", async () => {
  setup((q) => (q.table === "reports" ? { data: null, error: { message: "boom" } } : answer(q)));
  const origError = console.error;
  console.error = () => {};
  try {
    const res = await GET();
    assert.equal(res.status, 500);
  } finally {
    console.error = origError;
  }
});

test("the Dashboard uses it; the Reports page and /api/reports are unchanged", () => {
  const dash = read("app/(protected)/admin/(other pages)/dashboard/page.tsx");
  assert.match(dash, /fetch\("\/api\/admin\/recent-reports"\)/);
  assert.doesNotMatch(dash, /fetch\(`\/api\/reports\?/);
  const page = read("app/(protected)/admin/(other pages)/reports/page.tsx");
  assert.match(page, /fetch\(`\/api\/reports\?\$\{params\}`/);
  const reports = read("app/api/reports/route.ts");
  assert.match(reports, /\.select\("\*", \{ count: "exact" \}\)/);
});
