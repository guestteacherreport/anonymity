// Pure pagination helpers shared by the admin School Roster, Reports list and
// the school Teachers tab (and the API routes behind them). No I/O.

export const PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const;
export const DEFAULT_PAGE_SIZE = 10;
export const MAX_PAGE_SIZE = 100;
// Keeps a hand-edited URL from producing absurd offsets.
export const MAX_PAGE = 10_000_000;

export type PageItem = number | "ellipsis-start" | "ellipsis-end";

export function getTotalPages(total: number, pageSize: number): number {
  if (!Number.isFinite(total) || total <= 0 || pageSize <= 0) return 0;
  return Math.ceil(total / pageSize);
}

export function clampPage(page: number, totalPages: number): number {
  if (!Number.isFinite(page)) return 1;
  return Math.min(Math.max(1, Math.floor(page)), Math.max(1, totalPages));
}

// When the server clamps an out-of-range page (admin_search_teachers returns the
// page it actually served), the URL must move to that page so the address bar,
// the highlighted page number and the rows shown always agree. Returns the page
// to move to, or null when the URL is already in step (or the server value is
// unusable, in which case the URL is left alone). It cannot loop: once the URL
// holds the served page, the next response returns the same page.
export function pageSyncTarget(requested: number, returned: unknown): number | null {
  if (typeof returned !== "number" || !Number.isInteger(returned) || returned < 1) return null;
  return returned !== requested ? returned : null;
}

// Page numbers to render: always 1 and the last page, `siblings` pages on each
// side of the current one, and an ellipsis for an omitted run. A gap of exactly
// one page shows that page instead of an ellipsis.
//   current 50 of 13133, siblings 2 -> 1 … 48 49 50 51 52 … 13133
export function getPageItems(current: number, totalPages: number, siblings = 2): PageItem[] {
  if (totalPages < 1) return [];
  const page = clampPage(current, totalPages);
  const wanted = new Set<number>([1, totalPages]);
  for (let p = page - siblings; p <= page + siblings; p++) {
    if (p >= 1 && p <= totalPages) wanted.add(p);
  }
  const sorted = [...wanted].sort((a, b) => a - b);
  const items: PageItem[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const p = sorted[i];
    if (i > 0) {
      const gap = p - sorted[i - 1];
      if (gap === 2) items.push(p - 1);
      else if (gap > 2) items.push(i === 1 ? "ellipsis-start" : "ellipsis-end");
    }
    items.push(p);
  }
  return items;
}

export type GoToPageResult =
  | { ok: true; page: number }
  | { ok: false; message: string };

// Accepts positive whole numbers within 1..totalPages. Anything else (blank,
// decimal, negative, "1e3", "+5", "abc", beyond the last page) is rejected
// with a message, and the caller must not issue a request.
export function parseGoToPage(raw: string, totalPages: number): GoToPageResult {
  if (totalPages < 1) return { ok: false, message: "There are no pages to go to." };
  const text = raw.trim();
  if (!text) return { ok: false, message: "Enter a page number." };
  if (!/^\d+$/.test(text)) return { ok: false, message: "Enter a whole number, 1 or higher." };
  const page = Number(text);
  if (!Number.isSafeInteger(page) || page < 1) return { ok: false, message: "Enter a whole number, 1 or higher." };
  if (page > totalPages) {
    return { ok: false, message: `Enter a page between 1 and ${totalPages.toLocaleString("en-US")}.` };
  }
  return { ok: true, page };
}

// "Showing 491–500 of 131,329", or "Showing 0 of 0" when empty.
export function formatRangeSummary(page: number, pageSize: number, total: number): string {
  const fmt = (n: number) => n.toLocaleString("en-US");
  if (!total || total <= 0) return "Showing 0 of 0";
  const start = (page - 1) * pageSize + 1;
  const end = Math.min(page * pageSize, total);
  if (start > total) return `Showing 0 of ${fmt(total)}`;
  return `Showing ${fmt(start)}–${fmt(end)} of ${fmt(total)}`;
}

export function isAllowedPageSize(value: number): boolean {
  return (PAGE_SIZE_OPTIONS as readonly number[]).includes(value);
}

// ── Query-string parsing (client URL state and API routes) ──────────────────

export function parsePageParam(raw: string | null | undefined): number {
  if (!raw || !/^\d+$/.test(raw.trim())) return 1;
  const n = Number(raw.trim());
  if (!Number.isSafeInteger(n) || n < 1) return 1;
  return Math.min(n, MAX_PAGE);
}

// Client URL state: only the four offered sizes are accepted.
export function parsePageSizeParam(raw: string | null | undefined): number {
  if (!raw || !/^\d+$/.test(raw.trim())) return DEFAULT_PAGE_SIZE;
  const n = Number(raw.trim());
  return isAllowedPageSize(n) ? n : DEFAULT_PAGE_SIZE;
}

// API side: other callers (dashboard, calendar, submit-report) send their own
// limits, so any positive size is allowed but capped.
export function parseLimitParam(raw: string | null | undefined, fallback = DEFAULT_PAGE_SIZE): number {
  if (!raw || !/^\d+$/.test(raw.trim())) return fallback;
  const n = Number(raw.trim());
  if (!Number.isSafeInteger(n) || n < 1) return fallback;
  return Math.min(n, MAX_PAGE_SIZE);
}

// PostgREST error code for a range that starts past the last row.
export const RANGE_NOT_SATISFIABLE = "PGRST103";

// A page past the last row is not a failure: the caller returns no rows and the
// real total. `builder` is the SAME query that just failed (filters intact); it
// is re-ranged to one row so PostgREST reports the exact count. Returns the
// total, or null when the error is something else (or the count failed too), in
// which case the caller keeps its normal error handling.
export async function totalPastLastPage(
  error: { code?: string } | null | undefined,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  builder: any
): Promise<number | null> {
  if (error?.code !== RANGE_NOT_SATISFIABLE) return null;
  const retry = await builder.range(0, 0);
  if (retry.error) return null;
  return Number(retry.count) || 0;
}

// ── School Roster URL state ─────────────────────────────────────────────────

export type RosterRisk = "All" | "High" | "Medium" | "Low";

export interface RosterState {
  page: number;
  pageSize: number;
  q: string;
  state: string; // "All" or a 2-letter code
  risk: RosterRisk;
}

export const DEFAULT_ROSTER_STATE: RosterState = {
  page: 1,
  pageSize: DEFAULT_PAGE_SIZE,
  q: "",
  state: "All",
  risk: "All",
};

const MAX_SEARCH_LENGTH = 100;

// Reads roster state from untrusted query params, falling back to defaults for
// anything unexpected.
export function parseRosterState(params: { get(name: string): string | null }): RosterState {
  const q = (params.get("q") || "").replace(/[\u0000-\u001F\u007F]/g, "").trim().slice(0, MAX_SEARCH_LENGTH);
  const rawState = (params.get("state") || "").trim();
  const state = /^[A-Za-z]{2}$/.test(rawState) ? rawState.toUpperCase() : "All";
  const rawRisk = params.get("risk");
  const risk: RosterRisk = rawRisk === "High" || rawRisk === "Medium" || rawRisk === "Low" ? rawRisk : "All";
  return {
    page: parsePageParam(params.get("page")),
    pageSize: parsePageSizeParam(params.get("size")),
    q,
    state,
    risk,
  };
}

// Only non-default values are written, so the default roster stays "/admin/schools".
export function serializeRosterState(s: RosterState): string {
  const p = new URLSearchParams();
  if (s.q) p.set("q", s.q);
  if (s.state !== "All") p.set("state", s.state);
  if (s.risk !== "All") p.set("risk", s.risk);
  if (s.pageSize !== DEFAULT_PAGE_SIZE) p.set("size", String(s.pageSize));
  if (s.page > 1) p.set("page", String(s.page));
  return p.toString();
}

export const ROSTER_PATH = "/admin/schools";

export function buildRosterHref(s: RosterState): string {
  const qs = serializeRosterState(s);
  return qs ? `${ROSTER_PATH}?${qs}` : ROSTER_PATH;
}

// The school page receives the roster's query string in `?from=`. It is parsed
// and re-serialized rather than used verbatim, so the return link can only ever
// be /admin/schools with known, validated parameters.
export function rosterHrefFromReturnParam(from: string | null | undefined): string {
  if (!from) return ROSTER_PATH;
  const trimmed = from.length > 1000 ? "" : from.replace(/^\?/, "");
  return buildRosterHref(parseRosterState(new URLSearchParams(trimmed)));
}

export function schoolHrefFromRoster(schoolId: number | string, s: RosterState): string {
  const qs = serializeRosterState(s);
  return qs
    ? `${ROSTER_PATH}/${schoolId}?from=${encodeURIComponent(qs)}`
    : `${ROSTER_PATH}/${schoolId}`;
}

// Characters that would break a PostgREST `.or()` filter list built from user text.
export function sanitizeOrSearch(raw: string): string {
  return raw.trim().replace(/[,()]/g, " ").replace(/\s+/g, " ").trim();
}

// Carries the roster's return state onto another school page (e.g. Edit) as a
// normalised ?from=. A missing or invalid value adds nothing.
export function appendReturnParam(path: string, from: string | null | undefined): string {
  if (!from) return path;
  const qs = serializeRosterState(parseRosterState(new URLSearchParams(from.length > 1000 ? "" : from.replace(/^\?/, ""))));
  return qs ? `${path}?from=${encodeURIComponent(qs)}` : path;
}

// ── Admin Teachers list URL state ───────────────────────────────────────────

export const TEACHERS_PATH = "/admin/teachers";

export type TeacherStatusFilter = "All" | "Active" | "Inactive";
export type TeacherRiskFilter = "All" | "High" | "Medium" | "Low";

export interface TeacherListState {
  page: number;
  pageSize: number;
  q: string;
  state: string; // "All" or a 2-letter school state code
  status: TeacherStatusFilter;
  risk: TeacherRiskFilter;
}

export const DEFAULT_TEACHER_LIST_STATE: TeacherListState = {
  page: 1,
  pageSize: DEFAULT_PAGE_SIZE,
  q: "",
  state: "All",
  status: "All",
  risk: "All",
};

// Reads list state from untrusted query params (browser URL or API request).
export function parseTeacherListState(params: { get(name: string): string | null }): TeacherListState {
  // Code-point aware cut: never splits a surrogate pair (emoji) at the limit.
  const q = Array.from((params.get("q") || "").replace(/[\u0000-\u001F\u007F]/g, "").trim()).slice(0, MAX_SEARCH_LENGTH).join("").trim();
  const rawState = (params.get("state") || "").trim();
  const rawStatus = params.get("status");
  const rawRisk = params.get("risk");
  return {
    page: parsePageParam(params.get("page")),
    pageSize: parsePageSizeParam(params.get("size")),
    q,
    state: /^[A-Za-z]{2}$/.test(rawState) ? rawState.toUpperCase() : "All",
    status: rawStatus === "Active" || rawStatus === "Inactive" ? rawStatus : "All",
    risk: rawRisk === "High" || rawRisk === "Medium" || rawRisk === "Low" ? rawRisk : "All",
  };
}

// Only non-default values are written, so the default list stays "/admin/teachers".
export function serializeTeacherListState(s: TeacherListState): string {
  const p = new URLSearchParams();
  if (s.q) p.set("q", s.q);
  if (s.state !== "All") p.set("state", s.state);
  if (s.status !== "All") p.set("status", s.status);
  if (s.risk !== "All") p.set("risk", s.risk);
  if (s.pageSize !== DEFAULT_PAGE_SIZE) p.set("size", String(s.pageSize));
  if (s.page > 1) p.set("page", String(s.page));
  return p.toString();
}

export function buildTeacherListHref(s: TeacherListState): string {
  const qs = serializeTeacherListState(s);
  return qs ? `${TEACHERS_PATH}?${qs}` : TEACHERS_PATH;
}

export function hasActiveTeacherFilters(s: TeacherListState): boolean {
  return Boolean(s.q) || s.state !== "All" || s.status !== "All" || s.risk !== "All";
}
