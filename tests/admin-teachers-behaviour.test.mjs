// Run with: node --experimental-strip-types --test tests/admin-teachers-behaviour.test.mjs
//
// Behavioural tests for Admin > Teachers using a recording FAKE Supabase
// client. Nothing here reads env vars, opens a network connection or touches a
// database: the fake answers every query from a script and logs what was asked.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ASTERISK_SEARCH_MESSAGE,
  DUPLICATE_MESSAGE,
  MIN_SEARCH_CHARS,
  SEARCH_TOO_SHORT_MESSAGE,
  REASSIGN_BLOCKED_MESSAGE,
  createTeacher,
  describeFilterHiding,
  escapeLike,
  likeContains,
  listSearchProblem,
  listTeachers,
  normalizeSearchTerm,
  parseTeacherListPayload,
  searchTermProblem,
  updateTeacher,
} from "../lib/adminTeachers.ts";
import { parseTeacherListState } from "../lib/pagination.ts";
import { isAdminNavActive } from "../lib/adminNav.ts";

const parseStatus = (v) => (v === 1 || v === "1" || v === "Active" ? 1 : v === 0 || v === "0" || v === "Inactive" ? 0 : null);

// Chainable, awaitable query recorder. `answer(query)` returns {data,error,count}.
function fakeDb(answer) {
  const log = [];
  const db = {
    log,
    from(table) {
      const query = { table, steps: [] };
      const proxy = new Proxy(function () {}, {
        get(_t, prop) {
          if (prop === "then") {
            return (resolve, reject) => {
              log.push(query);
              return Promise.resolve(answer(query)).then(resolve, reject);
            };
          }
          return (...args) => {
            query.steps.push([prop, ...args]);
            return proxy;
          };
        },
      });
      return proxy;
    },
  };
  return db;
}
const step = (q, name) => q.steps.filter((s) => s[0] === name);
const tables = (db) => db.log.map((q) => q.table);
const ok = (data = null, extra = {}) => ({ data, error: null, ...extra });

const LIST = { page: 1, pageSize: 10, q: "", state: "All", status: "All", risk: "All" };

// Fake client for the teacher LIST: it has no from(), so any PostgREST-style
// table query throws; the only thing it can do is answer rpc() calls.
function fakeRpcDb(answer) {
  const calls = [];
  return {
    calls,
    from() {
      throw new Error("listTeachers must not query tables directly");
    },
    rpc(fn, args) {
      calls.push({ fn, args });
      return Promise.resolve(answer(fn, args));
    },
  };
}
const PAGE = (over = {}) => ({
  teachers: [],
  pagination: { page: 1, pageSize: 10, total: 0, totalPages: 0, requestedPage: 1 },
  ...over,
});
const rpcOk = (data = PAGE()) => ({ data, error: null });
async function quietly(fn) {
  const original = console.error;
  console.error = () => {};
  try {
    return await fn();
  } finally {
    console.error = original;
  }
}

// ── Search escaping ─────────────────────────────────────────────────────────

test("search text keeps legitimate punctuation", () => {
  for (const name of ["Smith, John", 'O"Neil', "Lee (Jr.)", "D'Angelo", "Anne-Marie"]) {
    assert.equal(normalizeSearchTerm(name), name);
  }
  assert.equal(normalizeSearchTerm("  a \t\n  b  "), "a b");
  assert.ok(normalizeSearchTerm("x".repeat(500)).length <= 100);
});

test("LIKE wildcards are escaped so they match literally", () => {
  assert.equal(escapeLike("100%"), "100\\%");
  assert.equal(escapeLike("a_b"), "a\\_b");
  assert.equal(escapeLike("a\\b"), "a\\\\b");
  assert.equal(escapeLike("a,b(c)\"d"), 'a,b(c)"d'); // not LIKE-special: untouched
  assert.equal(likeContains("50%_\\"), "%50\\%\\_\\\\%");
  assert.equal(likeContains("   "), "");
});

// Minimal model of SQL ILIKE (case-insensitive): % any run, _ any one char,
// backslash escapes the next char. With the PostgREST step applied first:
// PostgREST rewrites every "*" in the value to "%" before it reaches SQL.
const postgrestValue = (v) => v.replaceAll("*", "%");
function ilike(text, pattern) {
  let re = "^";
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === "\\") re += pattern[++i].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    else if (c === "%") re += "[\\s\\S]*";
    else if (c === "_") re += "[\\s\\S]";
    else re += c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(re + "$", "i").test(text);
}

test("escaped patterns match literally once PostgREST has rewritten them", () => {
  const matches = (term, text) => ilike(text, postgrestValue(likeContains(term)));
  assert.ok(matches("100%", "Class of 100% effort"));
  assert.ok(!matches("100%", "Class of 1000 effort"));
  assert.ok(matches("a_b", "xa_by"));
  assert.ok(!matches("a_b", "xaXby")); // _ is not a wildcard
  assert.ok(matches("a\\b", "xa\\by"));
  assert.ok(!matches("a\\b", "xaby"));
  assert.ok(matches("Smith, John", "smith, john jr"));
});

test("school lookup / duplicate helpers: searching for * is rejected, never mapped to a wildcard", () => {
  assert.equal(escapeLike("a*b"), "a*b"); // escapeLike does not pretend to handle it
  for (const term of ["*", "a*b", "**", "*lee", "lee*"]) {
    assert.equal(searchTermProblem(term), ASTERISK_SEARCH_MESSAGE, term);
    assert.throws(() => likeContains(term), /unsupported/);
  }
  assert.equal(searchTermProblem("Smith, John"), null);
});

test("every pattern we can build is unchanged by PostgREST's * rewrite", () => {
  const alphabet = ["a", "B", " ", ",", "(", ")", '"', "'", "%", "_", "\\", ".", "-", "*"];
  let built = 0;
  for (let n = 0; n < 2000; n++) {
    let term = "";
    for (let i = 0, len = 1 + (n % 8); i < len; i++) term += alphabet[(n * (i + 3) + i * 7) % alphabet.length];
    if (searchTermProblem(term.trim())) continue;
    const pattern = likeContains(term);
    if (!pattern) continue;
    built++;
    assert.equal(postgrestValue(pattern), pattern, `pattern for ${JSON.stringify(term)} contains *`);
  }
  assert.ok(built > 500);
});

test("the list search treats * as an ordinary character and passes it through", async () => {
  for (const q of ["a*b", "**", "*lee", "lee*"]) {
    const db = fakeRpcDb(() => rpcOk());
    const res = await listTeachers(db, { ...LIST, q });
    assert.equal(res.status, 200, q);
    assert.equal(db.calls.length, 1);
    assert.equal(db.calls[0].args.p_q, q);
  }
  // The school lookup helper still refuses it (PostgREST turns * into %).
  assert.equal(searchTermProblem("a*b"), ASTERISK_SEARCH_MESSAGE);
});
test("duplicate check with * in the name only reports a true duplicate", async () => {
  const lookalike = [{ id: 1, name: "AxB" }, { id: 2, name: "A--B" }, { id: 3, name: "A*Bee" }];
  let db = createDb({ dup: lookalike });
  let res = await createTeacher(db, { name: "A*B", status: 1, school_id: 2 }, parseStatus);
  assert.equal(res.status, 201, "AxB / A--B are not duplicates of A*B");

  db = createDb({ dup: [...lookalike, { id: 4, name: "a*b" }] });
  res = await createTeacher(db, { name: "A*B", status: 1, school_id: 2 }, parseStatus);
  assert.equal(res.status, 409);

  // The wider limit applies only to names containing *.
  const dupQuery = db.log.find((q) => q.table === "teachers" && step(q, "ilike").length);
  assert.deepEqual(step(dupQuery, "limit")[0].slice(1), [200]);
  db = createDb();
  await createTeacher(db, { name: "Ann Lee", status: 1, school_id: 2 }, parseStatus);
  const normal = db.log.find((q) => q.table === "teachers" && step(q, "ilike").length);
  assert.deepEqual(step(normal, "limit")[0].slice(1), [5]);
});

function createDb({ school = { id: 2, city: "Austin", state: "TX", zipcode: "73301" }, dup = [] } = {}) {
  return fakeDb((q) => {
    if (q.table === "schools") return ok(school);
    if (step(q, "insert").length) return ok({ id: 77, name: "x" });
    return ok(dup);
  });
}

// ── List: admin_search_teachers RPC ─────────────────────────────────────────

test("list: one RPC call with every filter, page and size mapped", async () => {
  const db = fakeRpcDb(() => rpcOk());
  const res = await listTeachers(db, { page: 3, pageSize: 25, q: "lin", state: "TX", status: "Inactive", risk: "High" });
  assert.equal(res.status, 200);
  assert.equal(db.calls.length, 1);
  assert.equal(db.calls[0].fn, "admin_search_teachers");
  assert.deepEqual(db.calls[0].args, { p_q: "lin", p_state: "TX", p_status: 0, p_risk: "High", p_page: 3, p_page_size: 25 });
});

test("list: 'All' and an empty search mean no filter (NULL); Active is 1", async () => {
  let db = fakeRpcDb(() => rpcOk());
  await listTeachers(db, LIST);
  assert.deepEqual(db.calls[0].args, { p_q: null, p_state: null, p_status: null, p_risk: null, p_page: 1, p_page_size: 10 });
  db = fakeRpcDb(() => rpcOk());
  await listTeachers(db, { ...LIST, status: "Active", risk: "Low", state: "CA" });
  assert.deepEqual(
    [db.calls[0].args.p_status, db.calls[0].args.p_risk, db.calls[0].args.p_state],
    [1, "Low", "CA"]
  );
  // Whitespace-only is "no search" (the URL parser trims it away too).
  db = fakeRpcDb(() => rpcOk());
  const res = await listTeachers(db, { ...LIST, q: "   \t " });
  assert.equal(res.status, 200);
  assert.equal(db.calls[0].args.p_q, null);
  assert.equal(parseTeacherListState(new URLSearchParams({ q: "   " })).q, "");
});

test("list: the search term is normalised before it is sent", async () => {
  const sent = async (q) => {
    const db = fakeRpcDb(() => rpcOk());
    await listTeachers(db, { ...LIST, q });
    return db.calls[0].args.p_q;
  };
  assert.equal(await sent("  Smith,   John \t"), "Smith, John");
  assert.equal(await sent("ab\u0000cd\u007fef"), "ab cd ef"); // control characters become spaces
  assert.equal((await sent("x".repeat(500))).length, 100);
});

test("list search length: 2 to 100 accepted; 1 character is a 400 with no database call", async () => {
  assert.equal(MIN_SEARCH_CHARS, 2);
  for (const q of ["a", "é", "*", "%", "😀", " a ", "\ta\t"]) {
    const db = fakeRpcDb(() => rpcOk());
    const res = await listTeachers(db, { ...LIST, q });
    assert.equal(res.status, 400, JSON.stringify(q));
    assert.equal(res.body.success, false);
    assert.equal(res.body.message, SEARCH_TOO_SHORT_MESSAGE);
    assert.equal(db.calls.length, 0, `no call for ${JSON.stringify(q)}`);
  }
  for (const q of ["ab", "a*", "😀😀", "a b", "x".repeat(100)]) {
    const db = fakeRpcDb(() => rpcOk());
    const res = await listTeachers(db, { ...LIST, q });
    assert.equal(res.status, 200, JSON.stringify(q));
    assert.equal(db.calls.length, 1);
  }
  assert.equal(listSearchProblem(""), null);
  assert.equal(listSearchProblem("ab"), null);
  assert.equal(listSearchProblem("a"), SEARCH_TOO_SHORT_MESSAGE);
});

test("list: special characters reach the database unchanged (escaping is done in SQL)", async () => {
  const terms = ["%%", "a_b", "a\\b", "*x", "Smith, John", 'O"Neil', "Lee (Jr.)", "'; drop table teachers; --", "100%"];
  for (const q of terms) {
    const db = fakeRpcDb(() => rpcOk());
    const res = await listTeachers(db, { ...LIST, q });
    assert.equal(res.status, 200, q);
    assert.equal(db.calls[0].args.p_q, normalizeSearchTerm(q));
    assert.equal(db.calls[0].args.p_q, q); // none of these changes under normalisation
  }
});

test("list: the response is passed through, including teachers without a school, and has no truncation flag", async () => {
  const teachers = [
    { id: 1, name: "Ann Lee", status: 1, risk: "Low", total_reports: 2, school_id: 9, schools: { id: 9, school_name: "Lincoln", city: "Austin", state: "TX" } },
    { id: 2, name: "No School", status: 1, risk: null, total_reports: 0, school_id: null, schools: null },
    { id: 3, name: null, status: 0, risk: null, total_reports: null, school_id: 12345, schools: null },
  ];
  const db = fakeRpcDb(() => rpcOk(PAGE({ teachers, pagination: { page: 1, pageSize: 10, total: 3, totalPages: 1, requestedPage: 1 } })));
  const res = await listTeachers(db, LIST);
  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.deepEqual(res.body.teachers, teachers);
  assert.deepEqual(res.body.pagination, { page: 1, pageSize: 10, total: 3, totalPages: 1, requestedPage: 1 });
  assert.ok(!("schoolMatchesTruncated" in res.body));
  assert.deepEqual(Object.keys(res.body).sort(), ["pagination", "success", "teachers"]);
});

test("list: a clamped page is reported as the page actually served", async () => {
  const db = fakeRpcDb(() =>
    rpcOk(PAGE({ teachers: [{ id: 1 }], pagination: { page: 4, pageSize: 10, total: 33, totalPages: 4, requestedPage: 99 } }))
  );
  const res = await listTeachers(db, { ...LIST, page: 99 });
  assert.equal(res.body.pagination.page, 4);
  assert.equal(res.body.pagination.requestedPage, 99);
  assert.equal(db.calls[0].args.p_page, 99); // the request still carries what the URL asked for
});

test("list: an empty result keeps the contract (no rows, total 0, page 1)", async () => {
  const db = fakeRpcDb(() => rpcOk());
  const res = await listTeachers(db, { ...LIST, q: "no such teacher", page: 5 });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.teachers, []);
  assert.equal(res.body.pagination.total, 0);
  assert.equal(res.body.pagination.page, 1);
});

test("list: a database error becomes a generic 500 (no database text)", async () => {
  const db = fakeRpcDb(() => ({ data: null, error: { code: "XX", message: "secret relation detail" } }));
  const res = await quietly(() => listTeachers(db, LIST));
  assert.equal(res.status, 500);
  assert.equal(res.body.message, "Failed to fetch teachers");
  assert.ok(!JSON.stringify(res.body).includes("secret"));
});

test("list: a malformed RPC payload is a 500, not a broken page", async () => {
  const good = PAGE();
  const bad = [
    null,
    "text",
    {},
    { teachers: [] },
    { pagination: good.pagination },
    { teachers: {}, pagination: good.pagination },
    { teachers: [], pagination: { ...good.pagination, total: "5" } },
    { teachers: [], pagination: { ...good.pagination, total: -1 } },
    { teachers: [], pagination: { ...good.pagination, page: 0 } },
    { teachers: [], pagination: { ...good.pagination, totalPages: Number.NaN } },
    { teachers: [], pagination: { ...good.pagination, pageSize: 1.5 } },
  ];
  for (const data of bad) {
    const res = await quietly(() => listTeachers(fakeRpcDb(() => rpcOk(data)), LIST));
    assert.equal(res.status, 500, JSON.stringify(data));
    assert.equal(res.body.success, false);
  }
  assert.ok(parseTeacherListPayload(good));
});

test("list: a client without rpc() is a 500, and the list never queries tables itself", async () => {
  const res = await quietly(() => listTeachers({ from() { throw new Error("no tables"); } }, LIST));
  assert.equal(res.status, 500);
});

test("search terms are cut at 100 characters by code point, never inside a surrogate pair", () => {
  const isWellFormed = (s) => !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s);
  // 99 ASCII characters then an emoji (2 UTF-16 units): the old UTF-16 cut would keep half of it.
  const edge = "a".repeat(99) + "😀" + "tail";
  const out = normalizeSearchTerm(edge);
  assert.equal(Array.from(out).length, 100);
  assert.ok(out.endsWith("😀"));
  assert.ok(isWellFormed(out));
  // All-emoji input: 100 emoji kept whole, the rest dropped.
  const emoji = normalizeSearchTerm("😀".repeat(150));
  assert.equal(Array.from(emoji).length, 100);
  assert.ok(isWellFormed(emoji));
  // Exactly 100 and shorter terms are untouched.
  assert.equal(normalizeSearchTerm("x".repeat(100)).length, 100);
  assert.equal(normalizeSearchTerm("  Zoë 😀  "), "Zoë 😀");
});

test("the term sent to the database is well formed even when the input is cut mid-emoji", async () => {
  const db = fakeRpcDb(() => rpcOk());
  await listTeachers(db, { ...LIST, q: "b".repeat(99) + "😀😀" });
  const sent = db.calls[0].args.p_q;
  assert.equal(Array.from(sent).length, 100);
  assert.doesNotThrow(() => encodeURIComponent(sent)); // throws URIError on a lone surrogate
  assert.equal(JSON.parse(JSON.stringify({ q: sent })).q, sent);
});
// ── Reassignment ────────────────────────────────────────────────────────────

// A scripted database for update tests.
function updateDb({ current, school = { id: 2, city: "Austin", state: "TX", zipcode: "73301" }, reports = [], events = [], dup = [] }) {
  return fakeDb((q) => {
    const isUpdate = step(q, "update").length > 0;
    if (q.table === "teachers" && isUpdate) return ok(null);
    if (q.table === "teachers" && step(q, "maybeSingle").length) return ok(current);
    if (q.table === "teachers") return ok(dup); // duplicate check
    if (q.table === "schools") return ok(school);
    if (q.table === "reports") return ok(reports);
    if (q.table === "calendar_event") return ok(events);
    throw new Error(`unexpected table ${q.table}`);
  });
}
const teacher = { id: 5, name: "Ann Lee", status: 1, school_id: 1 };
const updateOf = (db) => step(db.log.find((q) => q.table === "teachers" && step(q, "update").length), "update")[0][1];

test("moving a teacher with reports returns 409 and writes nothing", async () => {
  const db = updateDb({ current: teacher, reports: [{ id: 1 }] });
  const res = await updateTeacher(db, 5, { name: "Ann Lee", status: 1, school_id: 2 }, parseStatus);
  assert.equal(res.status, 409);
  assert.equal(res.body.message, REASSIGN_BLOCKED_MESSAGE);
  assert.ok(!db.log.some((q) => step(q, "update").length), "no update issued");
});

test("moving a teacher with only calendar events is also blocked", async () => {
  const db = updateDb({ current: teacher, events: [{ id: 9 }] });
  const res = await updateTeacher(db, 5, { name: "Ann Lee", status: 1, school_id: 2 }, parseStatus);
  assert.equal(res.status, 409);
});

test("moving a teacher with no history works and uses existence checks, not counts", async () => {
  const db = updateDb({ current: teacher });
  const res = await updateTeacher(db, 5, { name: "Ann Lee", status: 1, school_id: 2 }, parseStatus);
  assert.equal(res.status, 200);
  for (const q of db.log.filter((x) => x.table === "reports" || x.table === "calendar_event")) {
    assert.deepEqual(step(q, "limit")[0].slice(1), [1]);
    assert.ok(!step(q, "select")[0][2], "no count option");
  }
  const upd = updateOf(db);
  assert.equal(upd.school_id, 2);
  // Location re-based on the new school when the school changes.
  assert.deepEqual([upd.city, upd.state, upd.zipcode], ["Austin", "TX", "73301"]);
});

test("a history-check error fails closed (500), never 'no history'", async () => {
  const db = fakeDb((q) => {
    if (q.table === "teachers" && step(q, "maybeSingle").length) return ok(teacher);
    if (q.table === "reports") return { data: null, error: { message: "boom" } };
    return ok([]);
  });
  const res = await updateTeacher(db, 5, { name: "Ann Lee", status: 1, school_id: 2 }, parseStatus);
  assert.equal(res.status, 500);
  assert.ok(!db.log.some((q) => step(q, "update").length));
});

test("name-only edit performs no reassignment dependency checks", async () => {
  const db = updateDb({ current: teacher });
  const res = await updateTeacher(db, 5, { name: "Ann Marie Lee", status: 1, school_id: 1 }, parseStatus);
  assert.equal(res.status, 200);
  assert.ok(!tables(db).includes("reports"));
  assert.ok(!tables(db).includes("calendar_event"));
  assert.ok(!tables(db).includes("schools")); // school unchanged: no school lookup
});

// ── Request counts: update ──────────────────────────────────────────────────

test("update request counts: status-only 2, unchanged 1, rename 3, school move 6", async () => {
  let db = updateDb({ current: teacher });
  await updateTeacher(db, 5, { name: "Ann Lee", status: 0, school_id: 1 }, parseStatus);
  assert.equal(db.log.length, 2); // read current + update
  assert.deepEqual(Object.keys(updateOf(db)).sort(), ["name", "status", "updated_at"]);

  db = updateDb({ current: teacher });
  const none = await updateTeacher(db, 5, { name: "Ann Lee", status: 1, school_id: 1 }, parseStatus);
  assert.equal(none.status, 200);
  assert.equal(db.log.length, 1); // nothing changed: no write

  db = updateDb({ current: teacher });
  await updateTeacher(db, 5, { name: "Anna Lee", status: 1, school_id: 1 }, parseStatus);
  assert.equal(db.log.length, 3); // read + duplicate check + update

  db = updateDb({ current: teacher });
  await updateTeacher(db, 5, { name: "Ann Lee", status: 1, school_id: 2 }, parseStatus);
  assert.equal(db.log.length, 6); // read + (reports, events, school, duplicate) + update
});

// ── Legacy location ─────────────────────────────────────────────────────────

test("unchanged legacy location values are not revalidated or rewritten", async () => {
  const legacy = { ...teacher, city: "Springfield", state: "Illinois, USA (legacy value that is far too long to pass the rules)", zipcode: "12345.6789" };
  const db = updateDb({ current: legacy });
  const res = await updateTeacher(
    db,
    5,
    { name: "Ann Lee", status: 0, school_id: 1, city: legacy.city, state: legacy.state, zipcode: legacy.zipcode },
    parseStatus
  );
  assert.equal(res.status, 200);
  const upd = updateOf(db);
  assert.ok(!("city" in upd) && !("state" in upd) && !("zipcode" in upd), "location untouched");
});

test("an edit that does not send location never touches it", async () => {
  const db = updateDb({ current: teacher });
  await updateTeacher(db, 5, { name: "Ann Lee", status: 0, school_id: 1 }, parseStatus);
  const first = db.log[0];
  assert.equal(step(first, "select")[0][1], "id, name, status, school_id"); // no location columns read
  const upd = updateOf(db);
  assert.ok(!("city" in upd));
});

test("a location value that IS changed is validated", async () => {
  const db = updateDb({ current: { ...teacher, zipcode: "12345" } });
  const res = await updateTeacher(db, 5, { name: "Ann Lee", status: 1, school_id: 1, zipcode: "<script>" }, parseStatus);
  assert.equal(res.status, 400);
  assert.equal(res.body.message, "Zipcode is invalid");
  assert.ok(!db.log.some((q) => step(q, "update").length));
});

test("an explicitly changed location is saved, with blank falling back to the school", async () => {
  let db = updateDb({ current: { ...teacher, city: "Old" } });
  await updateTeacher(db, 5, { name: "Ann Lee", status: 1, school_id: 1, city: "New City" }, parseStatus);
  assert.equal(updateOf(db).city, "New City");

  db = updateDb({ current: { ...teacher, city: "Old" }, school: { id: 1, city: "School City", state: "TX", zipcode: "73301" } });
  await updateTeacher(db, 5, { name: "Ann Lee", status: 1, school_id: 1, city: "" }, parseStatus);
  assert.equal(updateOf(db).city, "School City");
});

// ── Edit form scenarios A–D ─────────────────────────────────────────────────
// The edit form loads the stored location and re-sends all three fields on every
// save (see TeacherFormPanel), so these use that full payload shape.

const stored = { ...teacher, city: "Dallas", state: "TX", zipcode: "75001" };
const formBody = (over = {}) => ({
  name: "Ann Lee", status: 1, school_id: 1, city: "Dallas", state: "TX", zipcode: "75001", ...over,
});
const LOC = ["city", "state", "zipcode"];
const schoolOne = { id: 1, city: "School City", state: "CA", zipcode: "90001" };

test("A: name-only edit with the form's full payload leaves location untouched", async () => {
  const db = updateDb({ current: stored, school: schoolOne });
  const res = await updateTeacher(db, 5, formBody({ name: "Ann Marie Lee" }), parseStatus);
  assert.equal(res.status, 200);
  const upd = updateOf(db);
  assert.equal(upd.name, "Ann Marie Lee");
  for (const k of LOC) assert.ok(!(k in upd), `${k} must not be written`);
  assert.ok(!tables(db).includes("schools"), "no school fallback lookup needed");
});

test("A: name-only edit tolerates whitespace-padded stored location", async () => {
  const db = updateDb({ current: { ...stored, city: " Dallas " } });
  await updateTeacher(db, 5, formBody({ name: "Ann Marie Lee" }), parseStatus);
  assert.ok(!("city" in updateOf(db)));
});

for (const key of LOC) {
  test(`B: changing only ${key} saves it and keeps name, status, school and the other location fields`, async () => {
    const value = { city: "Houston", state: "OK", zipcode: "77001" }[key];
    const db = updateDb({ current: stored });
    const res = await updateTeacher(db, 5, formBody({ [key]: value }), parseStatus);
    assert.equal(res.status, 200);
    const upd = updateOf(db);
    assert.equal(upd[key], value);
    for (const other of LOC.filter((k) => k !== key)) assert.ok(!(other in upd), `${other} untouched`);
    assert.equal(upd.name, "Ann Lee");
    assert.equal(upd.status, 1);
    assert.ok(!("school_id" in upd));
  });
}

test("B: an invalid changed location is rejected with nothing written", async () => {
  const db = updateDb({ current: stored });
  const res = await updateTeacher(db, 5, formBody({ zipcode: "!!" }), parseStatus);
  assert.equal(res.status, 400);
  assert.ok(!db.log.some((q) => step(q, "update").length));
});

test("C: name and location changed together are all saved", async () => {
  const db = updateDb({ current: stored });
  const res = await updateTeacher(db, 5, formBody({ name: "Anna Lee", city: "Houston", state: "OK", zipcode: "77001" }), parseStatus);
  assert.equal(res.status, 200);
  const upd = updateOf(db);
  assert.equal(upd.name, "Anna Lee");
  assert.deepEqual([upd.city, upd.state, upd.zipcode], ["Houston", "OK", "77001"]);
  assert.ok(tables(db).includes("teachers") && db.log.length === 3, "read + duplicate check + update");
});

test("C: a duplicate name still blocks a combined edit, writing nothing", async () => {
  const db = updateDb({ current: stored, dup: [{ id: 8, name: "Anna Lee" }] });
  const res = await updateTeacher(db, 5, formBody({ name: "Anna Lee", city: "Houston" }), parseStatus);
  assert.equal(res.status, 409);
  assert.ok(!db.log.some((q) => step(q, "update").length));
});

test("D: unchanged location sent with a status change is never rewritten", async () => {
  const db = updateDb({ current: stored });
  await updateTeacher(db, 5, formBody({ status: 0 }), parseStatus);
  const upd = updateOf(db);
  for (const k of LOC) assert.ok(!(k in upd));
});

test("D: fully unchanged submit performs no write", async () => {
  const db = updateDb({ current: stored });
  const res = await updateTeacher(db, 5, formBody(), parseStatus);
  assert.equal(res.status, 200);
  assert.equal(db.log.length, 1);
});

test("D: location omitted (form not loaded) never reads or writes location", async () => {
  const db = updateDb({ current: stored });
  await updateTeacher(db, 5, { name: "Anna Lee", status: 1, school_id: 1 }, parseStatus);
  assert.equal(step(db.log[0], "select")[0][1], "id, name, status, school_id");
  const upd = updateOf(db);
  for (const k of LOC) assert.ok(!(k in upd));
});

test("D: a blank field on a teacher whose location is already blank stays unchanged", async () => {
  const db = updateDb({ current: { ...teacher, city: null, state: null, zipcode: null }, school: schoolOne });
  await updateTeacher(db, 5, formBody({ name: "Anna Lee", city: "", state: "", zipcode: "" }), parseStatus);
  const upd = updateOf(db);
  for (const k of LOC) assert.ok(!(k in upd), `${k} not overwritten with the school's value`);
});

test("D: clearing a stored value falls back to the school's, or null if the school has none (never an empty string)", async () => {
  let db = updateDb({ current: stored, school: schoolOne });
  await updateTeacher(db, 5, formBody({ city: "" }), parseStatus);
  assert.equal(updateOf(db).city, "School City");

  db = updateDb({ current: stored, school: { id: 1, city: null, state: null, zipcode: null } });
  await updateTeacher(db, 5, formBody({ city: "" }), parseStatus);
  assert.equal(updateOf(db).city, null);
});

test("D: a legacy invalid location stays untouched when only the name changes", async () => {
  const legacy = { ...stored, zipcode: "12345.6789" };
  const db = updateDb({ current: legacy });
  const res = await updateTeacher(db, 5, formBody({ name: "Anna Lee", zipcode: legacy.zipcode }), parseStatus);
  assert.equal(res.status, 200);
  assert.ok(!("zipcode" in updateOf(db)));
});

// ── Duplicate validation ────────────────────────────────────────────────────

test("update: renaming onto an existing teacher at the school returns 409", async () => {
  const db = updateDb({ current: teacher, dup: [{ id: 8, name: "anna   LEE" }] });
  const res = await updateTeacher(db, 5, { name: "Anna Lee", status: 1, school_id: 1 }, parseStatus);
  assert.equal(res.status, 409);
  assert.equal(res.body.message, DUPLICATE_MESSAGE);
  assert.ok(!db.log.some((q) => step(q, "update").length));
  const dupQuery = db.log.find((q) => q.table === "teachers" && step(q, "neq").length);
  assert.deepEqual(step(dupQuery, "neq")[0].slice(1), ["id", 5]); // ignores itself
});

test("duplicate check is skipped when neither name nor school changes", async () => {
  const db = updateDb({ current: teacher });
  await updateTeacher(db, 5, { name: "Ann Lee", status: 0, school_id: 1 }, parseStatus);
  assert.ok(!db.log.some((q) => step(q, "neq").length));
});

test("create: duplicate name at the school returns 409 without inserting", async () => {
  const db = createDb({ dup: [{ id: 3, name: "ann lee" }] });
  const res = await createTeacher(db, { name: "Ann  Lee", status: "Active", school_id: 2 }, parseStatus);
  assert.equal(res.status, 409);
  assert.ok(!db.log.some((q) => step(q, "insert").length));
});

test("create: an ilike false positive with a different name is not a duplicate", async () => {
  const db = createDb({ dup: [{ id: 3, name: "Ann Leigh" }] });
  const res = await createTeacher(db, { name: "Ann Lee", status: 1, school_id: 2 }, parseStatus);
  assert.equal(res.status, 201);
});

test("create: validation, missing school, school-fallback location, request count", async () => {
  let db = createDb();
  assert.equal((await createTeacher(db, { name: "", status: 1, school_id: 2 }, parseStatus)).status, 400);
  assert.equal((await createTeacher(db, { name: "A", status: 1 }, parseStatus)).status, 400);
  assert.equal((await createTeacher(db, { name: "A", status: 1, school_id: 2, zipcode: "<x>" }, parseStatus)).status, 400);
  assert.equal(db.log.length, 0, "invalid input makes no database request");

  db = createDb({ school: null });
  assert.equal((await createTeacher(db, { name: "A", status: 1, school_id: 2 }, parseStatus)).status, 404);

  db = createDb();
  const res = await createTeacher(db, { name: "Ann Lee", status: 1, school_id: 2 }, parseStatus);
  assert.equal(res.status, 201);
  assert.equal(db.log.length, 3); // school + duplicate (parallel) + insert
  const row = step(db.log.find((q) => step(q, "insert").length), "insert")[0][1][0];
  assert.deepEqual([row.city, row.state, row.zipcode], ["Austin", "TX", "73301"]);
});

// ── UI message helper and sidebar ───────────────────────────────────────────

test("filter-hiding explanation names the filter that hides an edited teacher", () => {
  const saved = { name: "Ann Lee", status: 0, schoolName: "Lincoln High", schoolState: "TX" };
  assert.match(describeFilterHiding({ q: "", state: "All", status: "Active" }, saved), /Status: Active filter.*now Inactive/);
  assert.match(describeFilterHiding({ q: "", state: "NY", status: "All" }, saved), /State: NY/);
  assert.match(describeFilterHiding({ q: "zzz", state: "All", status: "All" }, saved), /search "zzz"/);
  assert.equal(describeFilterHiding({ q: "lincoln", state: "TX", status: "Inactive" }, saved), null);
  assert.equal(describeFilterHiding({ q: "", state: "All", status: "All" }, saved), null);
});

test("sidebar: Teachers does not light up for the import page; Schools does", () => {
  assert.equal(isAdminNavActive("/admin/teachers", "/admin/teachers"), true);
  assert.equal(isAdminNavActive("/admin/teachers/import", "/admin/teachers"), false);
  assert.equal(isAdminNavActive("/admin/teachers/import", "/admin/schools"), true);
  assert.equal(isAdminNavActive("/admin/schools/12", "/admin/schools"), true);
  assert.equal(isAdminNavActive("/admin/schools/12", "/admin/teachers"), false);
  assert.equal(isAdminNavActive("/admin/teachers-old", "/admin/teachers"), false);
  assert.equal(isAdminNavActive("/admin/users/5/school-access", "/admin/users"), true);
  assert.equal(isAdminNavActive("/admin/reports", "/admin/schools"), false);
});
