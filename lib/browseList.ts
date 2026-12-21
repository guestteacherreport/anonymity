// Public School / Teacher browsing helpers: flexible name search tokens, URL
// state (so Back, refresh and shared links restore the list), the debounced
// "type or press Enter" committer, a stale-response guard and scroll restore.
//
// Self-contained (no imports) on purpose, like lib/adminTeachers.ts: node's
// test runner loads it directly and everything with side effects (timers,
// storage) is injected, so tests need no browser, database or network.

// ── Flexible name search ────────────────────────────────────────────────────

export const MAX_SEARCH_CHARS = 100;
export const MAX_SEARCH_TOKENS = 6;

// Splits what the user typed into the words every result must contain.
//   * lower-cased, anything that is not a letter or digit separates words, so
//     "William M. Bass", "william  m bass" and "Galindo, Mary" all tokenise
//     the same way regardless of periods, commas or spacing;
//   * one-letter words (middle initials) are dropped as long as a longer word
//     remains, so "William Bass" finds "William M. Bass" and "Mary J Galindo"
//     finds "Galindo, Mary". A query made only of initials keeps them.
// Tokens contain letters/digits only, so they are safe inside an ILIKE
// pattern: no %, _ or \ can reach the database from user input.
export function searchTokens(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const text = Array.from(String(raw)).slice(0, MAX_SEARCH_CHARS).join("").toLowerCase();
  const words = text.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const unique = Array.from(new Set(words));
  const longer = unique.filter((w) => Array.from(w).length > 1);
  return (longer.length > 0 ? longer : unique).slice(0, MAX_SEARCH_TOKENS);
}

// "%token%" patterns, one per word. Each is applied as its own ILIKE on the
// same column, so ALL words must be present (order and punctuation free):
// "Mary Galindo" finds "Galindo, Mary", but a school that only shares the
// word "School" with the query is not returned.
export function tokenPatterns(raw: string | null | undefined): string[] {
  return searchTokens(raw).map((t) => `%${t}%`);
}

// Applies the patterns to a Supabase/PostgREST query builder.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function applyNameSearch<T extends { ilike: (column: string, pattern: string) => any }>(
  query: T,
  column: string,
  raw: string | null | undefined
): T {
  let q: T = query;
  for (const pattern of tokenPatterns(raw)) q = q.ilike(column, pattern);
  return q;
}

// Same matching, in memory: used by tests and as the reference for the rules.
export function matchesName(stored: string, raw: string | null | undefined): boolean {
  const patterns = tokenPatterns(raw);
  const haystack = String(stored).toLowerCase();
  return patterns.every((p) => haystack.includes(p.slice(1, -1)));
}

// ── URL state ───────────────────────────────────────────────────────────────

export const BROWSE_PAGE_SIZES = [10, 25, 50, 100] as const;
export const BROWSE_DEFAULT_PAGE_SIZE = 10;
const MAX_PAGE = 10_000_000;
const MAX_LOCATION_CHARS = 100;

export const SCHOOL_GRADE_OPTIONS = ["Pre-K", "Elementary", "Middle School", "High School", "Special Ed"] as const;
export const RATING_OPTIONS = [4, 3, 2, 1, 0] as const;

export type BrowseKind = "school" | "teacher";

export interface BrowseState {
  page: number;
  pageSize: number;
  q: string;
  location: string;
  year: string; // schools only, "2024-2025" or ""
  grades: string[]; // schools only
  ratings: number[];
}

export const DEFAULT_BROWSE_STATE: BrowseState = {
  page: 1,
  pageSize: BROWSE_DEFAULT_PAGE_SIZE,
  q: "",
  location: "",
  year: "",
  grades: [],
  ratings: [],
};

type ParamReader = { get(name: string): string | null; getAll(name: string): string[] };

const cleanText = (raw: string | null, max: number) =>
  Array.from((raw ?? "").replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim()).slice(0, max).join("");

function parsePositiveInt(raw: string | null): number | null {
  if (!raw || !/^\d+$/.test(raw.trim())) return null;
  const n = Number(raw.trim());
  return Number.isSafeInteger(n) && n >= 1 ? n : null;
}

export function isValidSchoolYear(value: string): boolean {
  const m = /^(\d{4})-(\d{4})$/.exec(value);
  return !!m && Number(m[2]) === Number(m[1]) + 1;
}

// Validates and normalises everything read from the address bar. Unknown
// filters, bad numbers and absurd values fall back to defaults, so a
// hand-edited or stale URL can never break the page or the API call.
export function parseBrowseState(params: ParamReader, kind: BrowseKind): BrowseState {
  const page = Math.min(parsePositiveInt(params.get("page")) ?? 1, MAX_PAGE);
  const size = parsePositiveInt(params.get("size"));
  const pageSize = size !== null && (BROWSE_PAGE_SIZES as readonly number[]).includes(size) ? size : BROWSE_DEFAULT_PAGE_SIZE;

  const ratings = Array.from(
    new Set(
      params
        .getAll("rating")
        .map((r) => (/^[0-4]$/.test(r.trim()) ? Number(r.trim()) : NaN))
        .filter((n) => !Number.isNaN(n))
    )
  ).sort((a, b) => b - a);

  const grades =
    kind === "school"
      ? SCHOOL_GRADE_OPTIONS.filter((g) => params.getAll("grade").includes(g))
      : [];
  const yearRaw = (params.get("year") ?? "").trim();

  return {
    page,
    pageSize,
    q: cleanText(params.get("q"), MAX_SEARCH_CHARS),
    location: cleanText(params.get("location"), MAX_LOCATION_CHARS),
    year: kind === "school" && isValidSchoolYear(yearRaw) ? yearRaw : "",
    grades: [...grades],
    ratings,
  };
}

// Only non-default values are written, so the plain list keeps a clean URL.
export function serializeBrowseState(s: BrowseState): string {
  const p = new URLSearchParams();
  if (s.page > 1) p.set("page", String(s.page));
  if (s.pageSize !== BROWSE_DEFAULT_PAGE_SIZE) p.set("size", String(s.pageSize));
  if (s.q) p.set("q", s.q);
  if (s.location) p.set("location", s.location);
  if (s.year) p.set("year", s.year);
  for (const g of s.grades) p.append("grade", g);
  for (const r of s.ratings) p.append("rating", String(r));
  return p.toString();
}

export const BROWSE_PATHS: Record<BrowseKind, string> = {
  school: "/browse-school",
  teacher: "/browse-teacher",
};

// Detail page link that remembers where the list was ("?from=" carries the
// list's own query string). Used so the detail page's Back button can return
// to the same list state even when the browser has no history to go back to.
export function detailHref(path: string, s: BrowseState): string {
  const qs = serializeBrowseState(s);
  return qs ? `${path}?from=${encodeURIComponent(qs)}` : path;
}

// Where the detail page's Back button goes when it cannot go back in history:
// the list, with the state normalised through the same validation as above
// (nothing from "?from=" is trusted as-is; it can only produce a list URL).
export function returnHref(from: string | null | undefined, kind: BrowseKind): string {
  const base = BROWSE_PATHS[kind];
  if (!from) return base;
  const qs = serializeBrowseState(parseBrowseState(new URLSearchParams(from), kind));
  return qs ? `${base}?${qs}` : base;
}

// The detail page's Back button. With browser history it simply goes back (the
// list URL carries its state, and the scroll position is restored from the
// popstate-armed entry). Without history (the detail page was opened directly,
// in a new tab, or after the history was lost) it navigates to the list using
// the validated "?from=" state, and arms the scroll restore for that visit.
export function goBackToList(
  kind: BrowseKind,
  env: {
    historyLength: number;
    search: string;
    back: () => void;
    push: (href: string) => void;
    store: KeyValueStore | null;
  }
) {
  if (env.historyLength > 1) {
    env.back();
    return;
  }
  const from = new URLSearchParams(env.search).get("from");
  if (env.store) armRestore(kind, env.store);
  env.push(returnHref(from, kind));
}

// ── Debounced search ("type, or press Enter") ───────────────────────────────

export interface Timers {
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (id: unknown) => void;
}

const realTimers: Timers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
};

export const SEARCH_DEBOUNCE_MS = 400;

// Typing calls schedule(value): the commit happens once typing pauses. Enter
// (or the Search button) calls flush(value): the pending wait is cancelled and
// the commit happens at once. cancel() drops a pending commit (unmount).
export function createSearchCommitter(
  commit: (value: string) => void,
  delay = SEARCH_DEBOUNCE_MS,
  timers: Timers = realTimers
) {
  let timer: unknown = null;
  const clear = () => {
    if (timer !== null) {
      timers.clearTimeout(timer);
      timer = null;
    }
  };
  return {
    schedule(value: string) {
      clear();
      timer = timers.setTimeout(() => {
        timer = null;
        commit(value);
      }, delay);
    },
    flush(value: string) {
      clear();
      commit(value);
    },
    cancel: clear,
    get pending() {
      return timer !== null;
    },
  };
}

// ── Stale responses ─────────────────────────────────────────────────────────

// Every request takes a ticket; only the newest ticket may update the screen.
// Together with AbortController (which stops the old network request) this
// guarantees an older, slower response can never overwrite a newer one.
export function createLatestGuard() {
  let latest = 0;
  return {
    next(): number {
      latest += 1;
      return latest;
    },
    isCurrent(ticket: number): boolean {
      return ticket === latest;
    },
  };
}

// ── Scroll restore ──────────────────────────────────────────────────────────

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const scrollKey = (kind: BrowseKind) => `gtr:browse-${kind}:scroll`;
const pendingKey = (kind: BrowseKind) => `gtr:browse-${kind}:restore`;
export const SCROLL_ENTRY_MAX_AGE_MS = 30 * 60 * 1000;

// Called when the user leaves the list for a detail page. Remembers the scroll
// position for exactly this list state, and arms a one-shot popstate listener:
// the position is only restored when the list is reached again by going BACK
// (browser Back, or the detail page's Back button), never on a fresh visit.
export function rememberScroll(
  kind: BrowseKind,
  listQuery: string,
  y: number,
  store: KeyValueStore,
  addPopListener: (fn: () => void) => void,
  now: number = Date.now()
) {
  store.setItem(scrollKey(kind), JSON.stringify({ q: listQuery, y: Math.max(0, Math.round(y)), ts: now }));
  store.removeItem(pendingKey(kind));
  addPopListener(() => store.setItem(pendingKey(kind), "1"));
}

// Used by the detail page's own Back (history-less) fallback, which navigates
// forward to the list instead of popping history.
export function armRestore(kind: BrowseKind, store: KeyValueStore) {
  store.setItem(pendingKey(kind), "1");
}

// The scroll position to restore for this list state, or null. A stored
// position that was not reached by going back is discarded.
export function readScrollRestore(
  kind: BrowseKind,
  listQuery: string,
  store: KeyValueStore,
  now: number = Date.now()
): number | null {
  const raw = store.getItem(scrollKey(kind));
  if (!raw) return null;
  const armed = store.getItem(pendingKey(kind)) === "1";
  let entry: { q?: unknown; y?: unknown; ts?: unknown } | null = null;
  try {
    entry = JSON.parse(raw);
  } catch {
    entry = null;
  }
  const valid =
    !!entry &&
    entry.q === listQuery &&
    typeof entry.y === "number" &&
    Number.isFinite(entry.y) &&
    typeof entry.ts === "number" &&
    now - entry.ts <= SCROLL_ENTRY_MAX_AGE_MS;
  if (!armed || !valid) {
    clearScrollRestore(kind, store);
    return null;
  }
  return entry!.y as number;
}

export function clearScrollRestore(kind: BrowseKind, store: KeyValueStore) {
  store.removeItem(scrollKey(kind));
  store.removeItem(pendingKey(kind));
}
