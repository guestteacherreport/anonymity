// Run with: node --experimental-strip-types --test tests/pagination.test.mjs
//
// Pure checks for the list-navigation helpers (page window, go-to-page
// validation, range summary, roster URL state). No database or network.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildRosterHref,
  clampPage,
  formatRangeSummary,
  getPageItems,
  getTotalPages,
  parseGoToPage,
  parseLimitParam,
  parsePageParam,
  pageSyncTarget,
  parsePageSizeParam,
  parseRosterState,
  parseTeacherListState,
  rosterHrefFromReturnParam,
  sanitizeOrSearch,
  appendReturnParam,
  schoolHrefFromRoster,
  serializeRosterState,
  DEFAULT_ROSTER_STATE,
} from "../lib/pagination.ts";

const show = (items) => items.map((i) => (typeof i === "number" ? String(i) : "…")).join(" ");

test("page window: large list, start / middle / end", () => {
  assert.equal(show(getPageItems(50, 13133)), "1 … 48 49 50 51 52 … 13133");
  assert.equal(show(getPageItems(1, 13133)), "1 2 3 … 13133");
  assert.equal(show(getPageItems(13133, 13133)), "1 … 13131 13132 13133");
});

test("page window: a one-page gap shows the page, not an ellipsis", () => {
  assert.equal(show(getPageItems(5, 20)), "1 2 3 4 5 6 7 … 20");
  assert.equal(show(getPageItems(6, 20)), "1 … 4 5 6 7 8 … 20");
  assert.equal(show(getPageItems(16, 20)), "1 … 14 15 16 17 18 19 20");
});

test("page window: small page counts and no duplicates", () => {
  assert.equal(show(getPageItems(1, 1)), "1");
  assert.equal(show(getPageItems(1, 2)), "1 2");
  assert.equal(show(getPageItems(2, 5)), "1 2 3 4 5");
  assert.deepEqual(getPageItems(1, 0), []);
  for (let total = 1; total <= 40; total++) {
    for (let cur = 1; cur <= total; cur++) {
      const nums = getPageItems(cur, total).filter((i) => typeof i === "number");
      assert.equal(new Set(nums).size, nums.length, `dupes at ${cur}/${total}`);
      assert.ok(nums.includes(1) && nums.includes(total) && nums.includes(cur));
      assert.deepEqual(nums, [...nums].sort((a, b) => a - b));
    }
  }
});

test("page window: siblings=1 for compact screens", () => {
  assert.equal(show(getPageItems(50, 13133, 1)), "1 … 49 50 51 … 13133");
});

test("total pages and clamping", () => {
  assert.equal(getTotalPages(0, 10), 0);
  assert.equal(getTotalPages(131329, 10), 13133);
  assert.equal(getTotalPages(131329, 100), 1314);
  assert.equal(getTotalPages(10, 10), 1);
  assert.equal(getTotalPages(11, 10), 2);
  assert.equal(clampPage(99, 5), 5);
  assert.equal(clampPage(0, 5), 1);
  assert.equal(clampPage(3, 0), 1);
});

test("go to page accepts only whole numbers within range", () => {
  assert.deepEqual(parseGoToPage("7", 20), { ok: true, page: 7 });
  assert.deepEqual(parseGoToPage(" 20 ", 20), { ok: true, page: 20 });
  assert.deepEqual(parseGoToPage("1", 20), { ok: true, page: 1 });
  for (const bad of ["", "  ", "0", "-3", "2.5", "1e3", "+5", "abc", "5a", "٣", "99999999999999999999"]) {
    assert.equal(parseGoToPage(bad, 20).ok, false, JSON.stringify(bad));
  }
  assert.equal(parseGoToPage("21", 20).ok, false);
  assert.equal(parseGoToPage("1", 0).ok, false);
});

test("range summary", () => {
  assert.equal(formatRangeSummary(50, 10, 131329), "Showing 491–500 of 131,329");
  assert.equal(formatRangeSummary(13133, 10, 131329), "Showing 131,321–131,329 of 131,329");
  assert.equal(formatRangeSummary(1, 10, 0), "Showing 0 of 0");
  assert.equal(formatRangeSummary(1, 25, 7), "Showing 1–7 of 7");
  assert.equal(formatRangeSummary(9, 10, 7), "Showing 0 of 7");
});

test("query parameter parsing", () => {
  assert.equal(parsePageParam("3"), 3);
  for (const bad of [null, "", "0", "-1", "2.5", "x", "1e2"]) assert.equal(parsePageParam(bad), 1);
  assert.equal(parsePageParam("999999999999"), 10_000_000);
  assert.equal(parsePageSizeParam("25"), 25);
  assert.equal(parsePageSizeParam("30"), 10);
  assert.equal(parsePageSizeParam(null), 10);
  assert.equal(parseLimitParam("500"), 100);
  assert.equal(parseLimitParam("5"), 5);
  assert.equal(parseLimitParam("-5"), 10);
  assert.equal(parseLimitParam(null, 7), 7);
});

test("roster state round trip and defaults", () => {
  assert.equal(serializeRosterState(DEFAULT_ROSTER_STATE), "");
  assert.equal(buildRosterHref(DEFAULT_ROSTER_STATE), "/admin/schools");
  const s = { page: 48, pageSize: 25, q: "lincoln high", state: "CA", risk: "High" };
  const qs = serializeRosterState(s);
  assert.deepEqual(parseRosterState(new URLSearchParams(qs)), s);
});

test("roster state rejects bad input", () => {
  const s = parseRosterState(new URLSearchParams("page=-4&size=7&state=<script>&risk=Extreme&q=%00abc%0A"));
  assert.deepEqual(s, { page: 1, pageSize: 10, q: "abc", state: "All", risk: "All" });
  assert.equal(parseRosterState(new URLSearchParams("state=ca")).state, "CA");
  assert.equal(parseRosterState(new URLSearchParams("q=" + "x".repeat(500))).q.length, 100);
});

test("return link is rebuilt from validated state only", () => {
  const s = { page: 5, pageSize: 50, q: "oak", state: "TX", risk: "Low" };
  const href = schoolHrefFromRoster(123, s);
  const from = new URL(href, "http://x.test").searchParams.get("from");
  assert.equal(rosterHrefFromReturnParam(from), "/admin/schools?q=oak&state=TX&risk=Low&size=50&page=5");
  assert.equal(schoolHrefFromRoster(9, DEFAULT_ROSTER_STATE), "/admin/schools/9");
  assert.equal(rosterHrefFromReturnParam(null), "/admin/schools");
  // Hostile values never leak into the href.
  for (const evil of ["https://evil.example", "//evil.example", "javascript:alert(1)", "next=/x&page=2&redirect=//e"]) {
    const out = rosterHrefFromReturnParam(evil);
    assert.ok(out === "/admin/schools" || out.startsWith("/admin/schools?"), out);
    assert.ok(!/evil|javascript|redirect|next=/.test(out), out);
  }
  assert.equal(rosterHrefFromReturnParam("page=2".padEnd(2000, "a")), "/admin/schools");
});

test("or-filter search sanitising", () => {
  assert.equal(sanitizeOrSearch("  a,b (c) "), "a b c");
});

test("return state is carried to the edit page and back", () => {
  const s = { page: 48, pageSize: 25, q: "oak", state: "CA", risk: "All" };
  const qs = serializeRosterState(s);
  const editHref = appendReturnParam("/admin/schools/edit/7", qs);
  const from = new URL(editHref, "http://x.test").searchParams.get("from");
  assert.equal(rosterHrefFromReturnParam(from), buildRosterHref(s));
  assert.equal(appendReturnParam("/admin/schools/7", from), `/admin/schools/7?from=${encodeURIComponent(qs)}`);
  assert.equal(appendReturnParam("/admin/schools/7", null), "/admin/schools/7");
  assert.equal(appendReturnParam("/admin/schools/7", "https://evil.example"), "/admin/schools/7");
});

test("pageSyncTarget: follow the page the server actually served", () => {
  assert.equal(pageSyncTarget(5, 5), null);
  assert.equal(pageSyncTarget(5, 1), 1);
  assert.equal(pageSyncTarget(99, 4), 4);
  assert.equal(pageSyncTarget(2, 3), 3);
  for (const bad of [undefined, null, "3", 0, -1, 1.5, Number.NaN, Infinity]) {
    assert.equal(pageSyncTarget(5, bad), null, String(bad));
  }
});

test("teacher list state: q is cut at 100 characters without splitting an emoji", () => {
  const q = "a".repeat(99) + "😀😀";
  const s = parseTeacherListState(new URLSearchParams({ q }));
  assert.equal(Array.from(s.q).length, 100);
  assert.ok(s.q.endsWith("😀"));
  assert.doesNotThrow(() => encodeURIComponent(s.q)); // a lone surrogate would throw
  assert.equal(parseTeacherListState(new URLSearchParams({ q: "x".repeat(300) })).q.length, 100);
  assert.equal(parseTeacherListState(new URLSearchParams({ q: "  ab  " })).q, "ab");
});
