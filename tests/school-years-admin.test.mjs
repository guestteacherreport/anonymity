// Run with: node --experimental-strip-types --test tests/school-years-admin.test.mjs
// School Years admin APIs and their rules. The real route handlers and the real
// authorization code, against a recording fake client: no database, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { readFileSync } from "node:fs";

register("./helpers/alias-loader.mjs", import.meta.url);
const years = await import("../app/api/admin/school-years/route.ts");
const setup = await import("../app/api/admin/school-years/setup/route.ts");
const addPreview = await import("../app/api/admin/school-years/preview/route.ts");
const readiness = await import("../lib/schoolYearReadiness.ts");
const lib = await import("../lib/schoolYearRecords.ts");

const admin = { user: { id: "7", role: "admin" } };
const base = "http://test/api/admin/school-years";

function arrange({ session = admin, answer, rpc, setupOpen = false } = {}) {
  globalThis.__t = {
    setupOpen,
    useRealAuth: true,
    session,
    log: [],
    rpcLog: [],
    answer: answer ?? (() => ({ data: null, error: null })),
    rpc: rpc ?? (() => ({ data: null, error: null })),
  };
  return globalThis.__t;
}

const read = async (response) => ({ status: response.status, body: await response.json() });
const postJson = (url, body) => new Request(url, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) });

const addBody = { startYear: 2027, confirmation: "2027-2028", expectedReports: 0 };

const handlers = {
  "list years": () => years.GET(),
  "create year": () => years.POST(postJson(base, addBody)),
  "preview adding a year": () => addPreview.GET(new Request(`${base}/preview?startYear=2027`)),
  "preview set-up": () => setup.GET(new Request(`${base}/setup?startYear=2026`)),
  "run set-up": () => setup.POST(postJson(`${base}/setup`, { startYear: 2026, confirmation: "2026-2027" })),
};

test("every handler refuses anyone but an admin and touches nothing", async () => {
  const callers = [
    [null, 401],
    [{ user: { id: "3", role: "guest_teacher" } }, 403],
    [{ user: { id: "3" } }, 403],
  ];
  for (const [name, run] of Object.entries(handlers)) {
    for (const [session, status] of callers) {
      const t = arrange({ session });
      assert.equal((await run()).status, status, `${name} ${status}`);
      assert.deepEqual([t.log, t.rpcLog], [[], []], name);
    }
  }
});

test("create: validates, needs confirmation and the previewed count, records the admin", async () => {
  const bad = [
    {},
    "not json",
    { ...addBody, startYear: "2027-2029" },
    { ...addBody, startYear: 1999, confirmation: "1999-2000" },
    { ...addBody, confirmation: "2028-2029" },
    { ...addBody, confirmation: undefined },
    { ...addBody, expectedReports: undefined },
    { ...addBody, expectedReports: -1 },
  ];
  for (const body of bad) {
    const t = arrange();
    assert.equal((await years.POST(postJson(base, body))).status, 400, JSON.stringify(body));
    assert.deepEqual([t.log, t.rpcLog], [[], []]);
  }

  const t = arrange({ rpc: () => ({ data: { start_year: 2027, reports_assigned: 0 }, error: null }) });
  // Client-supplied dates, label and current flag are ignored.
  const r = await read(await years.POST(postJson(base, { ...addBody, is_current: true, start_date: "2020-01-01" })));
  assert.equal(r.status, 201);
  assert.deepEqual(t.rpcLog, [{ name: "add_school_year", args: { p_start_year: 2027, p_user_id: 7, p_expected_reports: 0 } }]);
  assert.deepEqual(t.log, []);
});

test("create: duplicates, changed counts and failures are explained without internals", async () => {
  const cases = [
    [{ code: "23505", message: "school_years_start_year_key" }, 409, /already exists/],
    [{ code: "GTY04", message: "now 3" }, 409, /changed/],
    [{ code: "PGRST202", message: "relation detail" }, 503, /hasn't been applied/],
    [{ code: "XX000", message: "secret internal detail" }, 500, /Nothing was changed/],
    [{ code: "", message: "secret fetch" }, 500, /could not be confirmed/],
  ];
  for (const [error, status, message] of cases) {
    arrange({ rpc: () => ({ data: null, error }) });
    const r = await read(await years.POST(postJson(base, addBody)));
    assert.equal(r.status, status);
    assert.match(r.body.message, message);
    assert.doesNotMatch(r.body.message, /secret|relation|_key/);
  }
});

test("adding a year: the preview calls only the read-only function", async () => {
  const t = arrange({ rpc: () => ({ data: { assignable: 3 }, error: null }) });
  const r = await read(await addPreview.GET(new Request(`${base}/preview?startYear=2027`)));
  assert.equal(r.body.preview.assignable, 3);
  assert.deepEqual(t.rpcLog, [{ name: "preview_add_school_year", args: { p_start_year: 2027 } }]);
});

test("set-up gate: features released, but closed unless the server switch is on", async () => {
  delete process.env.SCHOOL_YEAR_SETUP_ENABLED;
  assert.ok(Object.values(readiness.SETUP_PREREQUISITES).every((built) => built === true));
  assert.equal(readiness.setupReadiness({}).ready, false);
  assert.equal(readiness.setupReadiness({ SCHOOL_YEAR_SETUP_ENABLED: "true" }).ready, true);
  // Needs every feature AND the switch.
  assert.equal(readiness.setupReadiness({}, { a: true }).ready, false);
  assert.equal(readiness.setupReadiness({ SCHOOL_YEAR_SETUP_ENABLED: "true" }, { a: true, b: false }).ready, false);
  assert.equal(readiness.setupReadiness({ SCHOOL_YEAR_SETUP_ENABLED: "true" }, { a: true }).ready, true);

  const t = arrange({ rpc: () => ({ data: { school_year_id: 1 }, error: null }) });
  const r = await read(await setup.POST(postJson(`${base}/setup`, { startYear: 2026, confirmation: "2026-2027" })));
  assert.equal(r.status, 403);
  assert.match(r.body.message, /isn't available yet/);
  assert.deepEqual(t.rpcLog, []);
  // The preview stays available.
  arrange({ rpc: () => ({ data: { start_year: 2026 }, error: null }) });
  assert.equal((await setup.GET(new Request(`${base}/setup?startYear=2026`))).status, 200);
});

test("list: tells configured from initialized and returns the set-up record", async () => {
  const record = { from_year_id: null, to_year_id: 1, performed_at: "2026-12-28T10:00:00Z", teachers_count: 3 };
  arrange({
    answer: (q) =>
      q.table === "school_years"
        ? { data: [{ id: 2, label: "2027-2028", is_current: false }, { id: 1, label: "2026-2027", is_current: true }], error: null }
        : { data: [record], error: null },
  });
  const r = await read(await years.GET());
  assert.equal(r.body.migrationReady, true);
  assert.deepEqual(r.body.years.map((y) => [y.label, y.initialized]), [["2027-2028", false], ["2026-2027", true]]);
  assert.equal(r.body.setup.teachers_count, 3);

  arrange({ answer: () => ({ data: null, error: { code: "PGRST205" } }) });
  assert.equal((await read(await years.GET())).body.migrationReady, false);
  arrange({ answer: () => ({ data: null, error: { code: "08006" } }) });
  assert.equal((await years.GET()).status, 500);
});

test("preview: calls only the read-only function and returns its figures", async () => {
  const figures = { start_year: 2026, schools: 131329 };
  const t = arrange({ rpc: () => ({ data: figures, error: null }) });
  const r = await read(await setup.GET(new Request(`${base}/setup?startYear=2026`)));
  assert.deepEqual(r.body.preview, figures);
  assert.deepEqual(t.rpcLog, [{ name: "preview_school_year_setup", args: { p_start_year: 2026 } }]);
  assert.deepEqual(t.log, []);

  for (const query of ["", "?startYear=soon", "?startYear=3000"]) {
    const bad = arrange();
    assert.equal((await setup.GET(new Request(`${base}/setup${query}`))).status, 400, query);
    assert.deepEqual(bad.rpcLog, []);
  }
});

test("run: needs the year typed as confirmation", async () => {
  const bodies = [
    { startYear: 2026 },
    { startYear: 2026, confirmation: true },
    { startYear: 2026, confirmation: "2027-2028" },
    { startYear: 2026, confirmation: "2026" },
    { startYear: "x", confirmation: "2026-2027" },
    "not json",
  ];
  for (const body of bodies) {
    const t = arrange({ setupOpen: true });
    assert.equal((await setup.POST(postJson(`${base}/setup`, body))).status, 400, JSON.stringify(body));
    assert.deepEqual(t.rpcLog, []);
  }
});

const run = () => setup.POST(postJson(`${base}/setup`, { startYear: 2026, confirmation: "2026-2027", backupConfirmed: true }));

test("run: refused unless a backup is explicitly confirmed", async () => {
  for (const backupConfirmed of [undefined, false, "true", 1]) {
    const t = arrange({ setupOpen: true });
    const res = await setup.POST(postJson(`${base}/setup`, { startYear: 2026, confirmation: "2026-2027", backupConfirmed }));
    assert.equal(res.status, 400, String(backupConfirmed));
    assert.deepEqual(t.rpcLog, []);
  }
});

test("run: success only when the database returns a result; a second run is refused", async () => {
  const summary = { school_year_id: 1, schools: 3, teachers: 2 };
  const t = arrange({ setupOpen: true, rpc: () => ({ data: summary, error: null }) });
  assert.deepEqual((await read(await run())).body, { success: true, summary });
  assert.deepEqual(t.rpcLog, [{ name: "initialize_school_years", args: { p_start_year: 2026, p_user_id: 7 } }]);

  arrange({ setupOpen: true, rpc: () => ({ data: null, error: null }) });
  assert.equal((await read(await run())).body.success, false);

  arrange({ setupOpen: true, rpc: () => ({ data: null, error: { code: "GTY01" } }) });
  assert.equal((await run()).status, 409);
});

test("run: only claims nothing changed when the database rolled back", async () => {
  for (const code of ["57014", "23514", "40P01"]) {
    arrange({ setupOpen: true, rpc: () => ({ data: null, error: { code, message: "internal" } }) });
    const r = await read(await run());
    assert.equal(r.status, 500);
    assert.match(r.body.message, /Nothing was changed/);
  }
  for (const code of ["", "08006", "PGRST000", undefined]) {
    arrange({ setupOpen: true, rpc: () => ({ data: null, error: { code, message: "fetch failed" } }) });
    const r = await read(await run());
    assert.equal(r.status, 500);
    assert.match(r.body.message, /could not be confirmed/, String(code));
  }
});

test("assignment-date rule", () => {
  const list = [
    { id: 3, start_year: 2026, is_current: false },
    { id: 2, start_year: 2025, is_current: true },
    { id: 1, start_year: 2024, is_current: false },
  ];
  const now = new Date("2026-09-15T12:00:00Z");
  const check = (date) => lib.checkAssignmentDate(date, list, now);
  assert.deepEqual(check("2025-08-01"), { ok: true, initialized: true, yearId: 2, isCurrentYear: true });
  assert.deepEqual(check("2025-07-31"), { ok: true, initialized: true, yearId: 1, isCurrentYear: false });
  // A configured later year counts, but it is not the current one.
  assert.deepEqual(check("2026-09-01"), { ok: true, initialized: true, yearId: 3, isCurrentYear: false });
  // Unconfigured past; future date; unconfigured future; invalid.
  for (const bad of ["2024-07-31", "2026-09-17", "2027-09-01", "2026-02-30", "bad", ""]) {
    assert.equal(check(bad).ok, false, bad);
  }
  // A user ahead of UTC may already be on tomorrow's date.
  assert.equal(check("2026-09-16").ok, true);
  assert.deepEqual(lib.checkAssignmentDate("bad", [], now), { ok: true, initialized: false });
  assert.deepEqual(lib.checkAssignmentDate("bad", [{ id: 1, start_year: 2025, is_current: false }], now), { ok: true, initialized: false });
});

test("the page is reachable from the admin menu and shows a date error on the form", () => {
  const sidebar = readFileSync(new URL("../app/components/Sidebar.tsx", import.meta.url), "utf8");
  assert.match(sidebar, /href: "\/admin\/school-years"/);
  const form = readFileSync(new URL("../app/submit-report/page.tsx", import.meta.url), "utf8");
  assert.match(form, /data\.field === "date"/);
});
