// Run with: node --experimental-strip-types --test tests/delete-protection.test.mjs
// The real delete routes against a recording fake client: no database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

register("./helpers/alias-loader.mjs", import.meta.url);
const teacherRoute = await import("../app/api/teachers/[id]/route.ts");
const schoolList = await import("../app/api/admin/schools/list/route.ts");
const batch = await import("../app/api/admin/schools/import/delete/route.ts");

const has = (q, n) => q.steps.some((s) => s[0] === n);
const post = (body) => new Request("http://test/x", { method: "POST", body: JSON.stringify(body) });
const read = async (res) => ({ status: res.status, body: await res.json() });

function arrange({ reports = 0, events = 0, deleteError = null, blocked = [], rpcError = null } = {}) {
  globalThis.__t = {
    log: [],
    rpcLog: [],
    session: { user: { id: "1", role: "admin" } },
    rpc: () => ({ data: rpcError ? null : blocked, error: rpcError }),
    answer: (q) => {
      if (q.table === "reports") return { count: reports, error: null };
      if (q.table === "calendar_event") return { count: events, error: null };
      if (has(q, "delete")) return { error: deleteError };
      return { data: [{ id: 5 }, { id: 6 }], error: null };
    },
  };
  return globalThis.__t;
}
const deletes = () => globalThis.__t.log.filter((q) => has(q, "delete")).length;
const removeTeacher = async () => read(await teacherRoute.DELETE(new Request("http://test/x"), { params: Promise.resolve({ id: "4" }) }));

test("School page teacher delete: refused with reports or calendar events, otherwise as before", async () => {
  for (const counts of [{ reports: 2 }, { events: 1 }]) {
    arrange(counts);
    const r = await removeTeacher();
    assert.equal(r.status, 409);
    assert.match(r.body.message, counts.reports ? /2 reports/ : /1 calendar event/);
    assert.equal(deletes(), 0);
  }
  arrange();
  assert.equal((await removeTeacher()).status, 200);
  assert.equal(deletes(), 1);
  arrange({ deleteError: { code: "23503" } });
  assert.equal((await removeTeacher()).status, 409);
});

const blocked = [{ school_id: 5, school_name: "Lincoln High", teachers: 3, reports: 1, history: 0, total_blocked: 1 }];
const routes = {
  "bulk delete": () => schoolList.POST(post({ schoolIds: [5, 6] })),
  "import batch delete": () => batch.POST(post({ batchId: "b1" })),
};

for (const [name, run] of Object.entries(routes)) {
  test(`${name}: a blocked school is named and nothing is reported as deleted`, async () => {
    const t = arrange({ deleteError: { code: "23503" }, blocked });
    const r = await read(await run());
    assert.equal(r.status, 409);
    assert.match(r.body.error, /Nothing was deleted.*Lincoln High \(ID 5\): 3 teachers, 1 report\./);
    assert.equal(r.body.success, undefined);
    assert.deepEqual(t.rpcLog[0], { name: "schools_blocking_delete", args: { p_ids: [5, 6] } });

    arrange({ deleteError: { code: "23503" }, rpcError: { code: "PGRST202" } });
    assert.match((await read(await run())).body.error, /linked records/);

    arrange();
    assert.equal((await read(await run())).body.success, true);
  });
}
