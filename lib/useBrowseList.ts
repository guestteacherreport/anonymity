"use client";

// Shared behaviour of the public School and Teacher browse pages:
//   * the URL is the source of truth for page, page size, search, filters
//     (so Back, refresh and the detail page's Back button restore them);
//   * typing searches after a pause, Enter / the Search button searches now;
//   * one request in flight at a time: an older response never overwrites a
//     newer one (AbortController + a latest-ticket guard);
//   * scroll position is restored after the list has loaded when the user
//     returns from a detail page.

import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  clearScrollRestore,
  createLatestGuard,
  createSearchCommitter,
  DEFAULT_BROWSE_STATE,
  parseBrowseState,
  readScrollRestore,
  rememberScroll,
  serializeBrowseState,
  type BrowseKind,
  type BrowseState,
} from "./browseList";

// sessionStorage can throw (private mode, disabled storage): treat as absent.
function safeStore() {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

interface Options {
  kind: BrowseKind;
  endpoint: string;
  resultKey: "schools" | "teachers";
  // API query parameter that carries the search text.
  searchParam: "searchBySchool" | "searchByTeacher";
}

export function useBrowseList<T = unknown>({ kind, endpoint, resultKey, searchParam }: Options) {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const state = useMemo(() => parseBrowseState(searchParams, kind), [searchParams, kind]);
  const stateKey = serializeBrowseState(state);
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  });

  const [items, setItems] = useState<T[]>([]);
  const [totalPages, setTotalPages] = useState(0);
  const [total, setTotal] = useState(0);
  // Sent by the schools list once school years are set up; null before.
  const [currentYearLabel, setCurrentYearLabel] = useState<string | null>(null);
  // Years the visitor may choose from; empty for visitors.
  const [yearChoices, setYearChoices] = useState<{ label: string; is_current: boolean }[]>([]);
  const [initialLoading, setInitialLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [searchInput, setSearchInput] = useState(state.q);
  const [locationInput, setLocationInput] = useState(state.location);

  // History entries are replaced, not pushed: paging and filtering do not bury
  // the previous screen under dozens of entries, while the entry for the list
  // always holds its current state, which is what Back returns to.
  const update = useCallback(
    (patch: Partial<BrowseState>) => {
      const next = { ...stateRef.current, ...patch };
      stateRef.current = next;
      const qs = serializeBrowseState(next);
      const url = qs ? `${pathname}?${qs}` : pathname;
      // Native replaceState is integrated with useSearchParams (Next 14.1+) and
      // updates the URL synchronously with no server round trip. router.replace
      // to the bare path (what "Clear all" produces) did not reliably refresh
      // the search params in production builds.
      window.history.replaceState(null, "", url);
    },
    [pathname]
  );

  // ── search text ──
  const committed = useRef({ q: state.q, location: state.location });

  const commitText = useRef<(field: "q" | "location", value: string) => void>(() => {});
  useEffect(() => {
    commitText.current = (field, value) => {
      const next = value.trim();
      if (next === stateRef.current[field]) return;
      committed.current[field] = next;
      update({ [field]: next, page: 1 } as Partial<BrowseState>);
    };
  }, [update]);

  // The commit callbacks only run later (a timer or Enter), never during render.
  /* eslint-disable react-hooks/refs */
  const [committers] = useState(() => ({
    q: createSearchCommitter((v) => commitText.current("q", v)),
    location: createSearchCommitter((v) => commitText.current("location", v)),
  }));
  /* eslint-enable react-hooks/refs */
  useEffect(() => {
    return () => {
      committers.q.cancel();
      committers.location.cancel();
    };
  }, [committers]);

  // The URL changed from outside (browser Back/Forward): show it in the boxes
  // without clobbering what the user is still typing.
  useEffect(() => {
    if (state.q !== committed.current.q) {
      committed.current.q = state.q;
      committers.q.cancel();
      setSearchInput(state.q);
    }
    if (state.location !== committed.current.location) {
      committed.current.location = state.location;
      committers.location.cancel();
      setLocationInput(state.location);
    }
  }, [state.q, state.location, committers]);

  const onSearchChange = (value: string) => {
    setSearchInput(value);
    committers.q.schedule(value);
  };
  const onLocationChange = (value: string) => {
    setLocationInput(value);
    committers.location.schedule(value);
  };
  // Enter key / Search button: search now, without waiting for the pause.
  const submitSearch = () => {
    committers.q.flush(searchInput);
    committers.location.flush(locationInput);
  };

  const clearAll = () => {
    committers.q.cancel();
    committers.location.cancel();
    committed.current = { q: "", location: "" };
    setSearchInput("");
    setLocationInput("");
    update({ ...DEFAULT_BROWSE_STATE, pageSize: stateRef.current.pageSize });
  };

  // ── data ──
  const guard = useRef(createLatestGuard());
  useEffect(() => {
    const controller = new AbortController();
    const ticket = guard.current.next();
    const s = parseBrowseState(new URLSearchParams(stateKey), kind);

    const run = async () => {
      setRefreshing(true);
      try {
        const params = new URLSearchParams({ page: String(s.page), limit: String(s.pageSize) });
        if (s.location) params.set("location", s.location);
        if (s.year) params.set("year", s.year);
        if (s.q) params.set(searchParam, s.q);
        s.grades.forEach((g) => params.append("grade", g));
        s.ratings.forEach((r) => params.append("rating", String(r)));

        const response = await fetch(`${endpoint}?${params.toString()}`, { signal: controller.signal });
        if (!response.ok) throw new Error(`Failed to fetch ${resultKey}`);
        const result = await response.json();
        if (!guard.current.isCurrent(ticket) || controller.signal.aborted) return;

        const pages: number = result?.pagination?.totalPages || 0;
        // A page that no longer exists (stale or edited URL): go to the last one.
        if (pages > 0 && s.page > pages) {
          update({ page: pages });
          return;
        }
        setItems(result?.[resultKey] || []);
        setCurrentYearLabel(result?.school_year ?? null);
        setYearChoices(result?.school_years ?? []);
        setTotalPages(pages);
        setTotal(result?.pagination?.total || 0);
      } catch (err) {
        if ((err as Error)?.name === "AbortError") return;
        console.error(`Error loading ${resultKey}:`, err);
        if (!guard.current.isCurrent(ticket)) return;
      }
      setInitialLoading(false);
      setRefreshing(false);
    };
    run();
    return () => controller.abort();
    // stateKey fully describes the request; update/kind/endpoint are stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stateKey]);

  // ── scroll restore ──
  // Read once on mount (before any request finishes); applied after the list
  // has rendered, because before that the page is too short to scroll to it.
  const restoreY = useRef<number | null | undefined>(undefined);
  useEffect(() => {
    if (restoreY.current !== undefined) return;
    const store = safeStore();
    restoreY.current = store ? readScrollRestore(kind, stateKey, store) : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const y = restoreY.current;
    if (typeof y !== "number" || initialLoading || refreshing || items.length === 0) return;
    restoreY.current = null;
    const store = safeStore();
    if (store) clearScrollRestore(kind, store);
    // Not cancelled on cleanup: restoreY is already consumed, so a cancelled
    // frame (React StrictMode re-runs effects in development) would be lost.
    requestAnimationFrame(() => window.scrollTo(0, y));
  }, [initialLoading, refreshing, items, kind]);

  // Call when the user leaves for a detail page.
  const saveScrollForReturn = () => {
    const store = safeStore();
    if (!store) return;
    rememberScroll(kind, stateKey, window.scrollY, store, (fn) =>
      window.addEventListener("popstate", fn, { once: true })
    );
  };

  return {
    state,
    stateKey,
    items,
    total,
    totalPages,
    currentYearLabel,
    yearChoices,
    initialLoading,
    refreshing,
    searchInput,
    locationInput,
    onSearchChange,
    onLocationChange,
    submitSearch,
    update,
    clearAll,
    saveScrollForReturn,
  };
}
