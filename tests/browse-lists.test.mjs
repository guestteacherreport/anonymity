// Run with: node --experimental-strip-types --test tests/browse-lists.test.mjs
//
// Public School / Teacher browsing: flexible name search, URL state, debounce +
// Enter, stale responses, scroll restore. Pure helpers plus static checks of the
// page / route source. No database, network or browser.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  applyNameSearch,
  armRestore,
  clearScrollRestore,
  createLatestGuard,
  createSearchCommitter,
  detailHref,
  DEFAULT_BROWSE_STATE,
  goBackToList,
  matchesName,
  parseBrowseState,
  readScrollRestore,
  rememberScroll,
  returnHref,
  searchTokens,
  serializeBrowseState,
  SCROLL_ENTRY_MAX_AGE_MS,
} from "../lib/browseList.ts";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const params = (o) => new URLSearchParams(o);

// ── Flexible name search ────────────────────────────────────────────────────

test("school search: punctuation, middle initial, spacing, case and partial names", () => {
  const stored = "William M. Bass";
  for (const q of [
    "William M. Bass", // exact
    "William M Bass", // missing period
    "William Bass", // missing middle initial
    "  william    bass  ", // spacing and case
    "WILLIAM M. BASS",
    "Bass", // partial name
    "Willi Bas", // partial words
    "bass, william", // other order / punctuation
  ]) {
    assert.ok(matchesName(stored, q), `should find "${stored}" with "${q}"`);
  }
});

test("school search: a shared common word does not return unrelated schools", () => {
  assert.equal(matchesName("Washington Elementary School", "Lincoln Elementary School"), false);
  assert.equal(matchesName("William Penn Academy", "William Bass"), false);
  assert.equal(matchesName("Bass Middle School", "William Bass"), false);
  assert.equal(matchesName("Lincoln Elementary School", "Lincoln Elementary School"), true);
});

test("teacher search: 'Galindo, Mary' and 'Mary Galindo' find the same record", () => {
  const stored = "Galindo, Mary";
  for (const q of [
    "Galindo, Mary",
    "Mary Galindo", // reversed order, no comma
    "galindo mary", // no comma, lower case
    "Galindo,Mary", // no space after comma
    "  Mary    Galindo ", // extra spaces
    "Mary J. Galindo", // initial the record does not have
    "Mary", // partial: first name only
    "Galin", // partial: part of the last name
    "Gal Mar",
  ]) {
    assert.ok(matchesName(stored, q), `should find "${stored}" with "${q}"`);
  }
  // and the other stored format is found by the same searches
  assert.ok(matchesName("Mary Galindo", "Galindo, Mary"));
  assert.equal(matchesName("Galindo, Maria", "Mary Galindo"), false);
  assert.equal(matchesName("Smith, Mary", "Mary Galindo"), false);
});

test("search tokens: initials, punctuation-only input and wildcard characters", () => {
  assert.deepEqual(searchTokens("William M. Bass"), ["william", "bass"]);
  assert.deepEqual(searchTokens("M"), ["m"]); // only initials: kept, not an unfiltered list
  assert.deepEqual(searchTokens("J. R."), ["j", "r"]);
  assert.deepEqual(searchTokens("..., ,"), []);
  assert.deepEqual(searchTokens(null), []);
  // LIKE metacharacters can never reach the pattern
  assert.deepEqual(searchTokens("100%_\\ done"), ["100", "done"]);
  assert.deepEqual(searchTokens("Bass Bass bass"), ["bass"]);
  assert.equal(searchTokens("a bb cc dd ee ff gg hh").length, 6);
  assert.deepEqual(searchTokens("O'Brien"), ["brien"]); // "o" is an initial next to a longer word
  assert.deepEqual(searchTokens("Núñez María"), ["núñez", "maría"]);
});

test("applyNameSearch adds one ILIKE per word on the given column (AND)", () => {
  const calls = [];
  const q = { ilike(col, pat) { calls.push([col, pat]); return q; } };
  applyNameSearch(q, "school_name", "William M. Bass");
  assert.deepEqual(calls, [["school_name", "%william%"], ["school_name", "%bass%"]]);
  calls.length = 0;
  applyNameSearch(q, "name", "...");
  assert.deepEqual(calls, []);
});

test("browse routes use the word-based search and allow the offered page sizes", () => {
  const schools = read("app/api/browse-schools/route.ts");
  const teachers = read("app/api/browse-teachers/route.ts");
  assert.match(schools, /applyNameSearch\(query, "school_name", searchBySchool\)/);
  assert.match(teachers, /applyNameSearch\(query, "name", searchByTeacher\)/);
  for (const src of [schools, teachers]) {
    assert.doesNotMatch(src, /\.ilike\(\s*"(school_)?name"/);
    // Shared parser: invalid -> default 10, capped at the largest offered size (100).
    assert.match(src, /parseLimitParam\(searchParams\.get\("limit"\)\)/);
  }
});

// ── URL state (page, page size, search, filters) ────────────────────────────

test("browse state: URL round trip for school and teacher lists", () => {
  const school = parseBrowseState(
    params("page=3&size=25&q=%20William%20Bass%20&location=Austin&year=2024-2025&grade=Elementary&grade=High%20School&rating=4&rating=0"),
    "school"
  );
  assert.deepEqual(school, {
    page: 3, pageSize: 25, q: "William Bass", location: "Austin", year: "2024-2025",
    grades: ["Elementary", "High School"], ratings: [4],
  });
  assert.deepEqual(parseBrowseState(new URLSearchParams(serializeBrowseState(school)), "school"), school);

  const teacher = parseBrowseState(params("page=2&q=Mary+Galindo&rating=3&grade=Elementary&year=2024-2025"), "teacher");
  assert.deepEqual(teacher, { ...DEFAULT_BROWSE_STATE, page: 2, q: "Mary Galindo", ratings: [3], year: "2024-2025" }); // grade is school-only
  assert.equal(serializeBrowseState(DEFAULT_BROWSE_STATE), "");
});

test("browse state: invalid values fall back safely", () => {
  for (const page of ["0", "-1", "abc", "1.5", "", "1e3"]) {
    assert.equal(parseBrowseState(params({ page }), "school").page, 1, page);
  }
  const s = parseBrowseState(params("size=7&year=2024-2030&grade=Nope&rating=9&rating=x"), "school");
  assert.equal(s.pageSize, 10);
  assert.equal(s.year, "");
  assert.deepEqual(s.grades, []);
  assert.deepEqual(s.ratings, []);
  assert.equal(parseBrowseState(params({ q: "x".repeat(500) }), "school").q.length, 100);
});

test("detail links carry the list state; the Back fallback only produces a list URL", () => {
  const state = { ...DEFAULT_BROWSE_STATE, page: 4, pageSize: 25, q: "William Bass" };
  const href = detailHref("/school/12", state);
  assert.equal(href, "/school/12?from=" + encodeURIComponent("page=4&size=25&q=William+Bass"));
  assert.equal(detailHref("/school/12", DEFAULT_BROWSE_STATE), "/school/12");

  const from = new URL(href, "http://x").searchParams.get("from");
  assert.equal(returnHref(from, "school"), "/browse-school?page=4&size=25&q=William+Bass");
  assert.equal(returnHref(null, "teacher"), "/browse-teacher");
  // nothing but known list parameters survives; it can never leave the list page
  assert.equal(returnHref("page=2&evil=1&redirect=//evil.com", "school"), "/browse-school?page=2");
  assert.equal(returnHref("//evil.com", "teacher"), "/browse-teacher");
});

// ── Search while typing, Enter, stale responses ─────────────────────────────

function fakeTimers() {
  let now = 0, id = 0;
  const tasks = new Map();
  return {
    timers: {
      setTimeout: (fn, ms) => { tasks.set(++id, { at: now + ms, fn }); return id; },
      clearTimeout: (t) => tasks.delete(t),
    },
    advance(ms) {
      now += ms;
      for (const [k, t] of [...tasks]) if (t.at <= now) { tasks.delete(k); t.fn(); }
    },
    get pending() { return tasks.size; },
  };
}

test("typing searches once, 400 ms after typing pauses", () => {
  const clock = fakeTimers();
  const commits = [];
  const c = createSearchCommitter((v) => commits.push(v), 400, clock.timers);
  c.schedule("W"); clock.advance(100);
  c.schedule("Wi"); clock.advance(100);
  c.schedule("Wil"); clock.advance(399);
  assert.deepEqual(commits, []); // still typing: no request
  clock.advance(1);
  assert.deepEqual(commits, ["Wil"]); // one request, latest text
  clock.advance(5000);
  assert.deepEqual(commits, ["Wil"]);
});

test("Enter searches immediately and cancels the pending debounce", () => {
  const clock = fakeTimers();
  const commits = [];
  const c = createSearchCommitter((v) => commits.push(v), 400, clock.timers);
  c.schedule("William Bass");
  assert.equal(c.pending, true);
  c.flush("William Bass");
  assert.deepEqual(commits, ["William Bass"]); // no wait
  assert.equal(c.pending, false);
  clock.advance(1000);
  assert.deepEqual(commits, ["William Bass"]); // the old timer did not fire again
  c.schedule("x"); c.cancel(); clock.advance(1000);
  assert.deepEqual(commits, ["William Bass"]); // unmount drops pending work
});

test("a stale (older, slower) response can never overwrite a newer one", async () => {
  const guard = createLatestGuard();
  const shown = [];
  const resolvers = {};
  const request = async (label) => {
    const ticket = guard.next();
    const data = await new Promise((r) => { resolvers[label] = () => r(label); });
    if (!guard.isCurrent(ticket)) return; // what the pages do after every await
    shown.push(data);
  };
  const first = request("wil");
  const second = request("william bass");
  resolvers["william bass"](); // newer answer arrives first
  await second;
  resolvers["wil"](); // older answer arrives late
  await first;
  assert.deepEqual(shown, ["william bass"]);
});

test("the hook aborts the previous request and checks the ticket after every await", () => {
  const hook = read("lib/useBrowseList.ts");
  assert.match(hook, /new AbortController\(\)/);
  assert.match(hook, /return \(\) => controller\.abort\(\)/);
  assert.match(hook, /guard\.current\.isCurrent\(ticket\)/);
  assert.match(hook, /signal: controller\.signal/);
  // a new search starts on page 1
  assert.match(hook, /update\(\{ \[field\]: next, page: 1 \}/);
});

// ── Scroll / position restore ───────────────────────────────────────────────

function memoryStore() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k), size: () => m.size };
}

test("scroll position is restored when the list is reached by going back", () => {
  const store = memoryStore();
  let pop = null;
  rememberScroll("school", "page=4&size=25", 1234.6, store, (fn) => { pop = fn; });
  pop(); // browser Back / router.back() fires popstate
  assert.equal(readScrollRestore("school", "page=4&size=25", store), 1235);
  clearScrollRestore("school", store);
  assert.equal(store.size(), 0);
});

test("scroll position is NOT restored on a fresh visit, other list state, or when stale", () => {
  const store = memoryStore();
  rememberScroll("school", "page=4", 800, store, () => {}); // no popstate: user did not go back
  assert.equal(readScrollRestore("school", "page=4", store), null);
  assert.equal(store.size(), 0); // and the stale entry is discarded

  let pop;
  rememberScroll("teacher", "q=mary", 500, store, (fn) => { pop = fn; });
  pop();
  assert.equal(readScrollRestore("teacher", "page=2", store), null); // different list state

  rememberScroll("teacher", "q=mary", 500, store, (fn) => { pop = fn; }, 0);
  pop();
  assert.equal(readScrollRestore("teacher", "q=mary", store, SCROLL_ENTRY_MAX_AGE_MS + 1), null);

  store.setItem("gtr:browse-school:scroll", "not json");
  armRestore("school", store);
  assert.equal(readScrollRestore("school", "", store), null);
});

test("detail Back: history goes back; without history it returns to the list from ?from=", () => {
  const calls = [];
  const env = (over) => ({
    historyLength: 3,
    search: "?from=" + encodeURIComponent("page=4&size=25"),
    back: () => calls.push(["back"]),
    push: (h) => calls.push(["push", h]),
    store: memoryStore(),
    ...over,
  });
  goBackToList("school", env()); // refreshing the detail page keeps history, so Back still works
  assert.deepEqual(calls.splice(0), [["back"]]);

  const store = memoryStore();
  goBackToList("school", env({ historyLength: 1, store }));
  assert.deepEqual(calls.splice(0), [["push", "/browse-school?page=4&size=25"]]);
  assert.equal(store.getItem("gtr:browse-school:restore"), "1"); // scroll restore is armed

  goBackToList("teacher", env({ historyLength: 1, search: "", store: null }));
  assert.deepEqual(calls.splice(0), [["push", "/browse-teacher"]]);
});

// ── Pages ───────────────────────────────────────────────────────────────────

for (const [name, file, kind, searchParam] of [
  ["school", "app/browse-school/page.tsx", "school", "searchBySchool"],
  ["teacher", "app/browse-teacher/page.tsx", "teacher", "searchByTeacher"],
]) {
  test(`${name} browse page: URL state, debounce, Enter, restore and Suspense wiring`, () => {
    const src = read(file);
    assert.match(src, /useBrowseList</);
    assert.match(src, new RegExp(`kind: "${kind}"`));
    assert.match(src, new RegExp(`searchParam: "${searchParam}"`));
    assert.match(src, /onChange=\{\(e\) => list\.onSearchChange\(e\.target\.value\)\}/); // search while typing
    assert.match(src, /e\.key === "Enter"[\s\S]{0,120}list\.submitSearch\(\)/); // Enter
    assert.match(src, /onClick=\{list\.submitSearch\}/); // Search button
    assert.match(src, /detailHref\(`\/(school|teacher)\/\$\{/); // detail link carries list state
    assert.match(src, /onClick=\{onNavigate\}/); // scroll saved when leaving
    assert.match(src, /<Suspense fallback=\{<BrowseListFallback title=/); // a visible shell, never a blank page
    assert.doesNotMatch(src, /BROWSE_PAGE_SIZES|Rows per page/); // no page-size selector on the public lists
    assert.doesNotMatch(src, /searchingLoad|useDebounce|setCurrentPage/);
  });
}

test("detail pages' Back button uses the shared fallback", () => {
  for (const [file, kind] of [["app/school/[id]/page.tsx", "school"], ["app/teacher/[id]/page.tsx", "teacher"]]) {
    const src = read(file);
    assert.match(src, new RegExp(`goBackToList\\("${kind}"`));
    assert.doesNotMatch(src, /onClick=\{\(\) => router\.back\(\)\}/);
  }
});
