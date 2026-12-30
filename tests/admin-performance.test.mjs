// Run with: node --experimental-strip-types --test tests/admin-performance.test.mjs
//
// Static regression checks for the admin loading optimisations. No database or
// network: they only read source files, so nothing here can touch production.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const ADMIN = "app/(protected)/admin/(other pages)";

// ── 1. Dashboard chart is lazy-loaded ────────────────────────────────────────
test("dashboard loads the chart on demand, not with the page", () => {
  const src = read(`${ADMIN}/dashboard/page.tsx`);
  assert.doesNotMatch(src, /import\s+RiskChart\s+from/, "RiskChart must not be a static import");
  assert.match(src, /dynamic\(\(\) => import\("@\/app\/components\/chart"\)/);
  assert.match(src, /ssr:\s*false/);
});

test("dashboard chart placeholder keeps the chart's 180x180 box", () => {
  const dash = read(`${ADMIN}/dashboard/page.tsx`);
  const chart = read("app/components/chart.tsx");
  assert.match(dash, /loading:\s*\(\)\s*=>\s*<div className="w-\[180px\] h-\[180px\]"/);
  assert.match(chart, /<div className="w-\[180px\] h-\[180px\]">/);
});

test("dashboard still renders the chart only after stats arrive, with unchanged data", () => {
  const src = read(`${ADMIN}/dashboard/page.tsx`);
  assert.match(src, /!loading\s*\?\s*\(stats\.totalReports > 0 \? \(<RiskChart/);
  for (const k of ["positiveReports", "negativeReports", "neutralReports"]) {
    assert.match(src, new RegExp(`stats\\.${k}`));
  }
});

// ── 2. Data Export: one history request on load ─────────────────────────────
test("data export no longer fires a second reports-history request on mount", () => {
  const src = read(`${ADMIN}/data-export/page.tsx`);
  assert.doesNotMatch(src, /useEffect\(\(\) => \{\s*fetchAllCities\(1\);\s*\}, \[\]\);/);
  // The history effect that loads page 1 (and later pages / city filters) stays.
  assert.match(src, /reports-history\?city=\$\{filterCity\}&page=\$\{currentPage\}&limit=\$\{itemsPerPage\}/);
  assert.match(src, /\}, \[currentPage, filterByCity\]\);/);
  // The post-export refresh still re-reads the history.
  assert.match(src, /link\.remove|document\.body\.removeChild\(link\);[\s\S]{0,120}fetchAllCities\(currentPage\)/);
});

test("data export: dropped request only fed state nothing reads", () => {
  const src = read(`${ADMIN}/data-export/page.tsx`);
  // exportedCities is declared and set, never read, so removing the duplicate
  // call cannot change the city dropdown (it uses /api/data-export/cities).
  const code = src.split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
  assert.equal((code.match(/\bexportedCities\b/g) || []).length, 1);
  assert.match(src, /\/api\/data-export\/cities\?search=/);
});

// ── 4. Data Export searches cancel stale requests ───────────────────────────
const exportSrc = () => read(`${ADMIN}/data-export/page.tsx`).replace(/\r\n/g, "\n");

// Pulls the useEffect that starts with `marker` up to its dependency array.
const effectBody = (src, marker) => {
  const i = src.indexOf(marker);
  assert.ok(i >= 0, `missing effect for ${marker}`);
  return src.slice(i, src.indexOf("\n  }, [", i) + 1);
};

for (const [name, dep, endpoint, loading] of [
  ["city (export form)", "debouncedCityInput", "/api/data-export/cities?search=", "setLoadingCities"],
  ["city (history filter)", "debouncedCityFilter", "/api/data-export/cities?search=", "setLoadingCitiesFilter"],
  ["teacher", "debouncedTeacherInput", "/api/data-export/teachers?", "setLoadingTeachers"],
]) {
  test(`data export ${name} search: stale responses are cancelled and the loader settles`, () => {
    const src = exportSrc();
    const start = `  useEffect(() => {\n    if (!${dep}) return;`;
    const body = effectBody(src, start);
    assert.match(body, new RegExp(`if \\(!${dep}\\) return;`));
    assert.match(body, /const controller = new AbortController\(\);/);
    assert.ok(body.includes(endpoint));
    assert.match(body, /signal: controller\.signal/);
    assert.match(body, /if \(controller\.signal\.aborted\) return;/, "an aborted request is not an error toast");
    assert.match(body, new RegExp(`finally \\{\\s*if \\(!controller\\.signal\\.aborted\\) ${loading}\\(false\\);`));
    // Cancelling also settles the loader (covers a cleared input and unmount).
    assert.match(body, new RegExp(`return \\(\\) => \\{\\s*controller\\.abort\\(\\);[\\s\\S]*?${loading}\\(false\\);\\s*\\};`));
    assert.match(src.slice(src.indexOf(body) + body.length, src.indexOf(body) + body.length + 60), new RegExp(`\\[${dep}\\]`));
  });
}

test("data export school search: newest request wins, Load more included, flags always settle", () => {
  const src = exportSrc();
  const i = src.indexOf("const fetchSchools = useCallback(");
  const body = src.slice(i, src.indexOf("\n  }, []);", i));
  // Every call cancels the previous one first, before the empty-search branch.
  assert.ok(body.indexOf("schoolsRequest.current?.abort();") < body.indexOf("if (!searchTerm.trim() && !cityFilter)"));
  // Clearing the search also settles both loaders.
  assert.match(body, /if \(!searchTerm\.trim\(\) && !cityFilter\) \{[\s\S]*?setLoadingSchools\(false\);[\s\S]*?setSchoolLoadingMore\(false\);[\s\S]*?return;/);
  assert.match(body, /schoolsRequest\.current = controller;/);
  assert.match(body, /\/api\/data-export\/schools\?\$\{params\}`, \{ signal: controller\.signal \}/);
  assert.match(body, /if \(controller\.signal\.aborted\) return;/);
  assert.match(body, /finally \{\s*if \(!controller\.signal\.aborted\) \{\s*setLoadingSchools\(false\);\s*setSchoolLoadingMore\(false\);/);
  // A fresh (non-append) search clears a half-finished "Load more" spinner.
  assert.match(body, /setLoadingSchools\(true\);\s*setSchoolLoadingMore\(false\);/);
  // Unmount cancels whatever is in flight.
  assert.match(src, /useEffect\(\(\) => \(\) => schoolsRequest\.current\?\.abort\(\), \[\]\);/);
});

test("data export search behaviour is unchanged: 1000ms debounce, same endpoints, same Load more wiring", () => {
  const src = exportSrc();
  for (const n of ["debouncedCityInput", "debouncedSchoolInput", "debouncedTeacherInput", "debouncedCityFilter"]) {
    assert.match(src, new RegExp(`const ${n} = useDebounce\\(\\w+, 1000\\);`));
  }
  assert.match(src, /fetchSchools\(debouncedSchoolInput, city, 1, false\);/);
  assert.match(src, /onLoadMore=\{\(\) => fetchSchools\(debouncedSchoolInput, city, schoolPage \+ 1, true\)\}/);
  assert.match(src, /setSchoolSuggestions\(\(prev\) => \(append \? \[\.\.\.prev, \.\.\.results\] : results\)\);/);
  assert.match(src, /setTeacherSuggestions\(data\.teachers\.map\(\(t: any\) => t\.name\)\);/);
});

// ── 5. School Details report fetch cancels stale requests ───────────────────
const schoolSrc = () => read(`${ADMIN}/schools/[id]/page.tsx`).replace(/\r\n/g, "\n");

test("school details: the reports fetch is cancellable and a cancelled request never touches state", () => {
  const src = schoolSrc();
  const i = src.indexOf("const response = await fetch(\n          `/api/schools/${schoolId}?page=");
  assert.ok(i > 0, "reports fetch present");
  const effect = src.slice(src.lastIndexOf("useEffect(() => {", i), src.indexOf("}, [schoolId, currentPage, year]);", i));
  assert.match(effect, /const controller = new AbortController\(\);/);
  assert.match(effect, /limit=\$\{REPORTS_PER_PAGE\}`,\s*\{ signal: controller\.signal \}/);
  assert.match(effect, /catch \(err\) \{\s*if \(controller\.signal\.aborted\) return;/);
  assert.match(effect, /finally \{[\s\S]*?if \(!controller\.signal\.aborted\) \{\s*setLoading\(false\);\s*setIsFirstLoad\(false\);\s*\}/);
  assert.match(effect, /return \(\) => controller\.abort\(\);/);
});

test("school details: same request, same dependencies, same first-load behaviour", () => {
  const src = schoolSrc();
  assert.match(src, /\}, \[schoolId, currentPage, year\]\);/);
  assert.match(src, /if\(isFirstLoad\)\{\s*setLoading\(true\);\s*\}/);
  assert.match(src, /const REPORTS_PER_PAGE = /);
  // Page changes still just set the page; the response is not re-keyed or reordered.
  assert.match(src, /setReports\(transformedReports\);\s*setTotalPages\(data\.pagination\.totalPages\);\s*setTotalReports\(data\.pagination\.total\);/);
  // The Teachers tab already cancelled its own requests; that stays.
  assert.match(
    read(`${ADMIN}/schools/[id]/TeachersTab.tsx`),
    /fetch\(`\/api\/admin\/schools\/\$\{schoolId\}\/teachers\?\$\{params\}`, \{ signal: controller\.signal \}\)/
  );
});

// ── 6. Users page: one request per search, newest response wins ─────────────
const usersSrc = () => read(`${ADMIN}/users/page.tsx`).replace(/\r\n/g, "\n");

test("users: changing the search while on a later page skips the throw-away fetch", () => {
  const src = usersSrc();
  // The reset-to-page-1 effect is unchanged.
  assert.match(src, /useEffect\(\(\) => \{\n    setCurrentPage\(1\);\n  \}, \[debouncedSearch\]\);/);
  // The fetch effect only skips when the SEARCH changed and a later page is open.
  assert.match(
    src,
    /const fetchedSearch = useRef\(debouncedSearch\);\n  useEffect\(\(\) => \{\n    if \(debouncedSearch !== fetchedSearch\.current\) \{\n      fetchedSearch\.current = debouncedSearch;\n      if \(currentPage !== 1\) return;\n    \}\n    fetchUsers\(\);\n  \}, \[currentPage, debouncedSearch, roleFilter\]\);/
  );
});

// The same decision rule, run against the sequence of effect runs React makes.
test("users: decision rule yields exactly one fetch per search change, with the right params", () => {
  const run = (initial, steps) => {
    let fetchedSearch = initial.search;
    const fetches = [];
    const effect = ({ page, search, role }) => {
      if (search !== fetchedSearch) {
        fetchedSearch = search;
        if (page !== 1) return;
      }
      fetches.push({ page, search, role });
    };
    effect(initial); // mount
    for (const s of steps) effect(s);
    return fetches;
  };
  // Search changes on page 3: the page reset (3 -> 1) re-runs the effect.
  assert.deepEqual(
    run({ page: 3, search: "", role: "All" }, [
      { page: 3, search: "ann", role: "All" }, // search debounced, page not reset yet: skipped
      { page: 1, search: "ann", role: "All" }, // reset to page 1: fetch
    ]),
    [{ page: 3, search: "", role: "All" }, { page: 1, search: "ann", role: "All" }]
  );
  // Search changes on page 1: no page change follows, so it must fetch at once.
  assert.deepEqual(
    run({ page: 1, search: "", role: "All" }, [{ page: 1, search: "ann", role: "All" }]),
    [{ page: 1, search: "", role: "All" }, { page: 1, search: "ann", role: "All" }]
  );
  // Page and role changes still fetch every time.
  assert.equal(run({ page: 1, search: "", role: "All" }, [{ page: 2, search: "", role: "All" }, { page: 1, search: "", role: "Admin" }]).length, 3);
});

test("users: stale responses are cancelled and the loader settles", () => {
  const src = usersSrc();
  const i = src.indexOf("const fetchUsers = async (refresh = false) => {");
  const body = src.slice(i, src.indexOf("\n  };\n", i));
  assert.match(body, /usersRequest\.current\?\.abort\(\);\s*const controller = new AbortController\(\);\s*usersRequest\.current = controller;/);
  assert.match(body, /fetch\(`\/api\/admin\/users\?\$\{params\}`, \{ signal: controller\.signal \}\)/);
  assert.match(body, /catch \(err\) \{[\s\S]*?if \(controller\.signal\.aborted\) return;\s*setError\(/);
  assert.match(body, /finally \{\s*if \(!controller\.signal\.aborted\) setIsLoading\(false\);/);
  assert.match(src, /useEffect\(\(\) => \(\) => usersRequest\.current\?\.abort\(\), \[\]\);/);
});

test("users: debounce, page size, params and manual refreshes are unchanged", () => {
  const src = usersSrc();
  assert.match(src, /useDebounce\(search, 1000\)/);
  assert.match(src, /const USERS_PER_PAGE = 10;/);
  assert.match(src, /limit: String\(USERS_PER_PAGE\),/);
  assert.match(src, /\.\.\.\(debouncedSearch && \{ search: debouncedSearch \}\),/);
  assert.match(src, /\.\.\.\(roleFilter !== "All" && \{ role: roleFilter \}\),/);
  assert.equal((src.match(/await fetchUsers\(\);/g) || []).length, 2, "create/edit and role-change refreshes remain");
});

// ── 7. Loading skeletons ────────────────────────────────────────────────────
const pageOf = (p) => read(`${ADMIN}/${p}/page.tsx`).replace(/\r\n/g, "\n");

for (const [page, comp, label] of [
  ["reports", "ReportsListSkeleton", "Loading reports..."],
  ["schools", "SchoolsListSkeleton", "Loading schools..."],
  ["teachers", "TeachersListSkeleton", "Loading teachers..."],
  ["schools/[id]", "SchoolDetailSkeleton", "Loading School..."],
]) {
  test(`${page}: first load shows a skeleton shell (not a spinner) and the loaded page is untouched`, () => {
    const src = pageOf(page);
    // The only thing returned while loading is the skeleton. (Teachers instead
    // renders the real page and loads in place, like Users & Roles: see below.)
    if (page !== "teachers") {
      assert.match(src, new RegExp(`if \\((initialLoading|loading)\\) \\{\\n    return <${comp} />;\\n  \\}`));
    }
    assert.doesNotMatch(src, /animate-spin" \/>\s*<p className="font-inter text-\[#6B7280\]">Loading (reports|schools|teachers|School)/);
    // Blank Suspense fallback replaced: the pre-rendered HTML now has the shell.
    assert.match(src, new RegExp(`<Suspense fallback=\\{<${comp} />\\}>`));
    assert.doesNotMatch(src, /<Suspense fallback=\{null\}>/);
    assert.match(src, new RegExp(`import \\{[^}]*\\b${comp}\\b[^}]*\\} from "@/app/components/AdminSkeletons";`));
    // Loading label is still announced by the skeleton itself.
    assert.ok(read("app/components/AdminSkeletons.tsx").includes(label));
  });
}

test("teachers: loads in place like Users & Roles (real header, stat loader, skeleton rows)", () => {
  const src = pageOf("teachers");
  // No full-page skeleton replacing the page once it has mounted.
  assert.doesNotMatch(src, /if \(initialLoading\) \{\n    return <TeachersListSkeleton \/>;/);
  // The Suspense fallback (before useSearchParams can run) stays.
  assert.match(src, /<Suspense fallback=\{<TeachersListSkeleton \/>\}>/);
  // Table body shows skeleton rows while the first page loads.
  assert.match(src, /initialLoading \? \(\s*<>\s*<tr className="sr-only">\s*<td colSpan=\{7\} role="status">Loading teachers\.\.\.<\/td>/);
  assert.match(src, /<SkeletonTableRows columns=\{7\} rows=\{8\} \/>/);
  // Pagination is not shown until there is a total to describe.
  assert.match(src, /\{!initialLoading && \(\s*<Pagination\b/);
  // Both pages share the stat-tile loader.
  const tiles = read("app/components/AdminStatTiles.tsx");
  assert.match(tiles, /SkeletonBar/);
  for (const page of ["teachers", "users"]) {
    assert.match(pageOf(page), /<AdminStatTiles\s+loading=\{stats === null && !statsFailed\}/, page);
  }
});

test("skeletons use the real column headings and never show data or counts", () => {
  const sk = read("app/components/AdminSkeletons.tsx");
  assert.match(sk, /"ID", "Job ID", "School", "Teacher", "Sentiment Analysis", "Submitted By", "Submission Date", "Status", "Actions"/);
  assert.match(sk, /"School Name", "Association", "School Year", "Location", "Teachers", "Risk", "Rating Reviews", "Actions"/);
  assert.match(sk, /"Teacher", "School", "State", "Avg Rating", "Risk", "Status", "Actions"/);
  assert.match(sk, /role="status"/);
  assert.match(sk, /aria-busy="true"/);
  // No numbers/values: no toLocaleString, no "No ... found", no error wording.
  assert.doesNotMatch(sk, /toLocaleString|No (reports|schools|teachers|users) found|Error/);
});

test("skeleton headings match the page tables' rendered headings, same count and order (comments ignored)", () => {
  const sk = read("app/components/AdminSkeletons.tsx");
  const stripComments = (src) => src.replace(/\{\s*\/\*[\s\S]*?\*\/\s*\}/g, "").replace(/\/\*[\s\S]*?\*\//g, "");
  for (const [page, fn, cols] of [
    ["reports", "ReportsListSkeleton", ["ID", "Job ID", "School", "Teacher", "Sentiment Analysis", "Submitted By", "Submission Date", "Status", "Actions"]],
    ["schools", "SchoolsListSkeleton", ["School Name", "Association", "School Year", "Location", "Teachers", "Risk", "Rating Reviews", "Actions"]],
    ["teachers", "TeachersListSkeleton", ["Teacher", "School", "State", "Avg Rating", "Risk", "Status", "Actions"]],
  ]) {
    const src = stripComments(pageOf(page));
    const heads = [...src.matchAll(/<th[^>]*>\s*([^<]+?)\s*<\/th>/g)].map((m) => m[1]);
    assert.deepStrictEqual(heads, cols, `${page} table headings`);
    const start = sk.indexOf(`const ${fn}`);
    assert.ok(start >= 0, `${fn} exists`);
    const m = sk.slice(start).match(/columns=\{(\[[^\]]*\])\}/);
    assert.ok(m, `${fn} has a columns array`);
    assert.deepStrictEqual(JSON.parse(m[1]), cols, `${fn} columns equal the page table, same order`);
  }
});

test("users: first load shows skeleton rows; error, empty and loaded rows are separate states", () => {
  const src = pageOf("users");
  assert.match(src, /\{isLoading && \(\s*<>\s*<tr className="sr-only">\s*<td colSpan=\{4\} role="status">Loading users\.\.\.<\/td>\s*<\/tr>\s*<SkeletonTableRows columns=\{4\} rows=\{8\} \/>/);
  assert.match(src, /\{error && !isLoading && \(/);
  assert.match(src, /\{!isLoading && !error && filtered\.map\(/);
  assert.match(src, /\{!isLoading && !error && filtered\.length === 0 && \(/);
});

test("school details teachers tab: skeleton rows while loading; error and empty states unchanged", () => {
  const src = read(`${ADMIN}/schools/[id]/TeachersTab.tsx`).replace(/\r\n/g, "\n");
  assert.match(src, /\{loading \? \(\s*<TeacherTableSkeleton \/>\s*\) : error \? \(/);
  assert.match(src, /No teachers at this school match/);
  assert.match(src, /"No teachers found\."/);
  const sk = read("app/components/AdminSkeletons.tsx");
  assert.match(sk, /Loading teachers\.\.\.[\s\S]*?<SkeletonTableRows columns=\{6\} rows=\{6\} \/>/);
});

// ── 8. School Details: Teachers tab loads on demand ─────────────────────────
const SD = `${ADMIN}/schools/[id]`;
const tabSrc = () => read(`${SD}/TeachersTab.tsx`).replace(/\r\n/g, "\n");

test("school details: the Teachers tab is lazy-loaded and nothing else statically imports it", () => {
  const page = pageOf("schools/[id]");
  assert.match(page, /const loadTeachersTab = \(\) => import\("\.\/TeachersTab"\);/);
  assert.match(page, /const TeachersTab = dynamic\(loadTeachersTab, \{ loading: \(\) => <TeacherTableSkeleton \/> \}\);/);
  assert.doesNotMatch(page, /^import .* from "\.\/TeachersTab"/m);
  assert.match(page, /<TeachersTab schoolId=\{schoolId\} listState=\{teacherList\} onListStateChange=\{updateTeacherList\} \/>/);
  // Still only mounted while the Teachers tab is active (state resets as before).
  assert.match(page, /\{activeTab === "Teachers" && \(/);
  // Warm-up on hover/focus of the tab button only.
  assert.match(page, /onMouseEnter=\{tab === "Teachers" \? prefetchTeachersTab : undefined\}/);
  assert.match(page, /onFocus=\{tab === "Teachers" \? prefetchTeachersTab : undefined\}/);
});

test("school details: the page no longer contains the teacher sidebars/dialog, the tab file has them all", () => {
  const page = pageOf("schools/[id]");
  for (const n of ["AddTeacherSidebar", "EditTeacherSidebar", "DeleteConfirmationModal", "function TeachersTab"]) {
    assert.ok(!page.includes(n), `page must not contain ${n}`);
    assert.ok(tabSrc().includes(n), `tab file must contain ${n}`);
  }
  assert.match(tabSrc(), /^"use client";/);
  assert.match(tabSrc(), /export default TeachersTab;\n$/);
});

test("school details: the moved teacher code keeps its behaviour (API calls, validation, handlers)", () => {
  const tab = tabSrc();
  for (const needle of [
    "/api/admin/schools/${schoolId}/teachers",   // bulk add
    "/api/teachers/${teacher.id}",               // edit (PUT) 
    "/api/teachers/${teacherToDelete}",          // delete
    "/api/admin/schools/${schoolId}/teachers?${params}", // list (admin-only endpoint)
    "BULK_TEACHER_LIMIT",
    "parseTeacherNames",
    "teacherNameKey",
    "onTeacherAdded",
    "onTeacherUpdated",
    "setDeleteModalOpen",
    "TEACHER_SEARCH_DEBOUNCE_MS",
    "{ signal: controller.signal }",
  ]) {
    assert.ok(tab.includes(needle), `tab keeps ${needle}`);
  }
  assert.match(tab, /method: "(POST|PUT|DELETE)"/);
});

test("school details: list state lives in a small shared module so the page never loads the tab to read it", () => {
  const list = read(`${SD}/teacherList.ts`);
  assert.match(list, /export const INITIAL_TEACHER_LIST_STATE: TeacherListState = \{\s*page: 1,\s*pageSize: DEFAULT_PAGE_SIZE,\s*search: "",\s*risk: "All",\s*status: "All",\s*\};/);
  assert.match(list, /export type TeacherRisk = "High" \| "Medium" \| "Low";/);
  assert.doesNotMatch(list, /from "react"|"use client"/);
  const page = pageOf("schools/[id]");
  assert.match(page, /import \{ INITIAL_TEACHER_LIST_STATE, type TeacherListState \} from "\.\/teacherList";/);
});

// ── 9. Users page uses the shared Pagination ────────────────────────────────
test("users: the shared Pagination replaces the hand-rolled bar, with the same page size, state and visibility", () => {
  const src = usersSrc();
  assert.match(src, /import Pagination from "@\/app\/components\/Pagination";/);
  assert.match(
    src,
    /\{!isLoading && !error && \(\s*<Pagination\s+page=\{currentPage\}\s+pageSize=\{USERS_PER_PAGE\}\s+total=\{totalUsers\}\s+onPageChange=\{setCurrentPage\}\s+label="Users pagination"\s+disabled=\{isLoading\}\s*\/>\s*\)\}/
  );
  // No page-size selector or go-to-page box was added (that is PaginationControls).
  assert.doesNotMatch(src, /PaginationControls/);
  // The one-button-per-page list is gone.
  assert.doesNotMatch(src, /Array\.from\(\{ length: totalPages \}/);
  assert.doesNotMatch(src, /Showing \{\(currentPage - 1\) \* 10/);
  // Page size is the same 10 the API is asked for.
  assert.match(src, /limit: String\(USERS_PER_PAGE\)/);
});

test("users: shared Pagination shows the same counts and handles totals the old bar got wrong", async () => {
  const { formatRangeSummary, getPageItems, getTotalPages } = await import("../lib/pagination.ts");
  assert.equal(formatRangeSummary(1, 10, 25), "Showing 1–10 of 25");
  assert.equal(formatRangeSummary(3, 10, 25), "Showing 21–25 of 25");
  assert.equal(getTotalPages(25, 10), 3);
  assert.equal(formatRangeSummary(1, 10, 0), "Showing 0 of 0"); // the old bar read "Showing 1 to 0 of 0 users"
  // Many pages: a short window, not hundreds of buttons.
  assert.ok(getPageItems(500, 1000, 2).length <= 9);
});
