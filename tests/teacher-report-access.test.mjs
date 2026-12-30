// Run with: node --experimental-strip-types --test tests/teacher-report-access.test.mjs
// Teacher reviews are authorised by the school each report was written for.
// The real route and schoolAccess code against a recording fake client that
// applies the school filters to in-memory rows.
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

register("./helpers/alias-loader.mjs", import.meta.url);
const { GET } = await import("../app/api/view-teacher/[id]/reports/route.ts");

const A = 1;
const B = 2;

// teacherSchool: where the teacher works now. denied: schools this user was revoked from.
async function view({ teacherSchool, reportSchools, denied = [], role = "guest_teacher", accessError = null }) {
  globalThis.__t = {
    log: [],
    session: role ? { user: { id: "5", role } } : null,
    answer: (q) => {
      if (q.table === "teachers") return { data: { school_id: teacherSchool }, error: null };
      if (q.table === "school_access_requests") {
        return accessError ? { data: null, error: accessError } : { data: denied.map((id) => ({ school_id: id })), error: null };
      }
      const not = q.steps.find((s) => (s[0] === "not" || s[0] === "filter") && s[1] === "school_id");
      const hidden = not ? not[3].slice(1, -1).split(",").map(Number) : [];
      const rows = reportSchools.filter((s) => !hidden.includes(s)).map((school_id, i) => ({ id: i, school_id }));
      return { data: rows, count: rows.length, error: null };
    },
  };
  const req = { nextUrl: new URL("http://test/api/view-teacher/4/reports") };
  const res = await GET(req, { params: Promise.resolve({ id: "4" }) });
  const body = await res.json();
  return { status: res.status, body, total: body.pagination?.total };
}

test("teacher still at school A: A's reports are readable", async () => {
  const r = await view({ teacherSchool: A, reportSchools: [A, A] });
  assert.equal(r.status, 200);
  assert.equal(r.total, 2);
});

test("after a transfer to B, access to A's reports still depends on access to A", async () => {
  const reportSchools = [A, A, B];
  // Allowed at both.
  assert.equal((await view({ teacherSchool: B, reportSchools })).total, 3);
  // Allowed at B, not at A: only B's own report.
  assert.equal((await view({ teacherSchool: B, reportSchools, denied: [A] })).total, 1);
  // Allowed at A, not at B (where the teacher is now): A's history stays readable.
  assert.equal((await view({ teacherSchool: B, reportSchools, denied: [B] })).total, 2);
});

test("nothing readable and revoked from the teacher's school: access required", async () => {
  const r = await view({ teacherSchool: B, reportSchools: [A, B], denied: [A, B] });
  assert.equal(r.status, 403);
  assert.equal(r.body.code, "ACCESS_REQUIRED");
  assert.equal((await view({ teacherSchool: B, reportSchools: [A], denied: [A, B] })).status, 403);
});

test("admins see everything; visitors nothing; an unreadable access list refuses", async () => {
  assert.equal((await view({ teacherSchool: B, reportSchools: [A, B], denied: [A, B], role: "admin" })).total, 2);
  for (const role of [null, "other"]) {
    assert.equal((await view({ teacherSchool: A, reportSchools: [A], role })).status, 403);
  }
  assert.equal((await view({ teacherSchool: A, reportSchools: [A], accessError: { code: "08006" } })).status, 500);
});
