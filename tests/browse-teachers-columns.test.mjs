// Run with: node --experimental-strip-types --test tests/browse-teachers-columns.test.mjs
//
// /api/browse-teachers returned HTTP 500 after its select("*") was replaced by an
// explicit column list: PostgREST rejects the WHOLE request when one selected
// column does not exist, and the fake database used by the other tests cannot
// notice. The live schema is not in this repository, so every column the route
// selects must be one that other repository code already reads from or writes to
// `teachers` (evidence below). A column with no such evidence must not be selected.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";

register("./helpers/alias-loader.mjs", import.meta.url);

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

// column -> file whose code reads or writes it on `teachers`, and the text that proves it.
const EVIDENCE = {
  id: ["app/api/data-export/teachers/route.ts", '.select("id, name")'],
  name: ["app/api/data-export/teachers/route.ts", '.select("id, name")'],
  school_id: ["app/api/data-export/teachers/route.ts", '.eq("school_id", school_id)'],
  city: ["app/api/teachers/route.ts", "city: location.city"],
  state: ["app/api/teachers/route.ts", "state: location.state"],
  risk: ["lib/ratingSummaries.ts", "rating_avg, risk, rating_review_count"],
  rating_avg: ["lib/ratingSummaries.ts", "rating_avg"],
  rating_review_count: ["lib/ratingSummaries.ts", "rating_review_count"],
  return_to_teacher_percentage: ["supabase/migrations/20261216000000_new_review_ratings.sql", "return_to_teacher_percentage ="],
  total_reports: ["supabase/migrations/20261216000000_new_review_ratings.sql", "total_reports ="],
  ai_summary: ["lib/ratingSummaries.ts", "ai_summary"],
};

test("every column /api/browse-teachers selects is one the repository already uses on teachers", () => {
  const src = read("app/api/browse-teachers/route.ts");
  const from = src.indexOf('.from("teachers")');
  const sel = src.slice(src.indexOf(".select(", from), src.indexOf("{ count", from));
  const body = sel.replace(/\/\/.*$/gm, "").replace(/schools\s*\(\s*school_name\s*\)/, "").replace(/[`()\s]|\.select/g, "");
  const columns = body.split(",").filter(Boolean);
  assert.ok(columns.length >= 10, columns.join());
  for (const c of columns) {
    assert.ok(EVIDENCE[c], `column "${c}" has no verified use on teachers`);
    const [file, needle] = EVIDENCE[c];
    assert.ok(read(file).includes(needle), `${c}: expected "${needle}" in ${file}`);
  }
});

test("subject (no confirmed teachers column) is not selected by /api/browse-teachers", async () => {
  const { GET } = await import("../app/api/browse-teachers/route.ts");
  globalThis.__t = { log: [], answer: () => ({ data: [], count: 0, error: null }) };
  const url = "http://x/api/browse-teachers?page=1&limit=10";
  const res = await GET(Object.assign(new Request(url), { nextUrl: new URL(url) }));
  assert.equal(res.status, 200);
  const q = globalThis.__t.log.find((x) => x.table === "teachers");
  const sel = q.steps.find((s) => s[0] === "select")[1];
  assert.ok(!/\bsubject\b/.test(sel), sel);
  assert.ok(sel.includes("schools") && sel.includes("rating_avg") && sel.includes("rating_review_count"));
  // the unfiltered request has no subject condition either
  assert.ok(!q.steps.some((s) => s[0] === "or" && /subject/.test(String(s[1]))));
});

test("/api/view-teacher/[id] selects only columns the repository already uses on teachers (no subject)", () => {
  const src = read("app/api/view-teacher/[id]/route.ts");
  const m = src.match(/\.select\(\s*"([^"]+)"/);
  const columns = m[1].replace(/schools\s*\(\s*school_name\s*\)/, "").split(",").map((c) => c.trim()).filter(Boolean);
  const more = { teacher_yes: ["supabase/migrations/20261216000000_new_review_ratings.sql", "teacher_yes ="], teacher_no: ["supabase/migrations/20261216000000_new_review_ratings.sql", "teacher_no ="], teacher_maybe: ["supabase/migrations/20261216000000_new_review_ratings.sql", "teacher_maybe ="] };
  for (const c of columns) {
    const [file, needle] = EVIDENCE[c] || more[c] || [];
    assert.ok(file, `column "${c}" has no verified use on teachers`);
    assert.ok(read(file).includes(needle), `${c}: expected "${needle}" in ${file}`);
  }
  assert.ok(!columns.includes("subject"));
});

test("the card does not need subject: it is only referenced in a commented-out block", () => {
  const page = read("app/browse-teacher/page.tsx");
  const live = page.replace(/\{\/\*[\s\S]*?\*\/\}/g, "");
  assert.ok(!/teacher\.subject/.test(live));
});
