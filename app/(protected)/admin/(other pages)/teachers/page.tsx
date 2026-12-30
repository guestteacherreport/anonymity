"use client";

import Pagination, { PaginationControls } from "@/app/components/Pagination";
import { LocationFilterIcon, RiskFilterIcon, StatusFilterIcon, FilterValueLabel } from "@/app/components/FilterIcons";
import { DeleteWarningIcon } from "@/lib/icons";
import { ASTERISK_SEARCH_MESSAGE, describeFilterHiding, listSearchProblem, normalizeSearchTerm } from "@/lib/adminTeachers";
import { aggregateRatingValue, formatAggregateRating, hasNewRatings } from "@/lib/reviewQuestions";
import type { TeacherStats } from "@/lib/adminTeacherStats";
import {
  hasActiveTeacherFilters,
  pageSyncTarget,
  parseTeacherListState,
  serializeTeacherListState,
  type TeacherListState,
} from "@/lib/pagination";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import { SkeletonTableRows, TeachersListSkeleton } from "@/app/components/AdminSkeletons";
import AdminStatTiles from "@/app/components/AdminStatTiles";

// ─── Types ────────────────────────────────────────────────────────────────────

interface SchoolOption {
  id: number;
  school_name: string;
  city?: string | null;
  state?: string | null;
  zipcode?: string | null;
}

interface TeacherRow {
  id: number;
  name: string;
  status: number | string | null;
  risk: string | null;
  total_reports: number | null;
  // Version-2 rating; rating_review_count 0 means no rating yet.
  rating_avg?: number | string | null;
  rating_review_count?: number | null;
  // null when the teacher has no school (shown with "—" in the table)
  school_id: number | null;
  schools: SchoolOption | null;
}

const riskStyles: Record<string, { bg: string; text: string }> = {
  High: { bg: "bg-[#FFECEC]", text: "text-[#E53E3E]" },
  Medium: { bg: "bg-[#FFF4E0]", text: "text-[#FFA600]" },
  Low: { bg: "bg-[#E6FBF0]", text: "text-[#22A45D]" },
};

// Static list (same as Admin > Schools): deriving states from the schools
// table would mean reading every school row just to build a dropdown.
const STATE_GROUPS = [
  {
    label: "United States",
    codes: "AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split(" "),
  },
  { label: "US Territories", codes: ["PR"] },
  { label: "Canada", codes: "AB BC MB NB NL NS NT NU ON PE QC SK YT".split(" ") },
];

const SEARCH_DEBOUNCE_MS = 400;
const INPUT_CLS =
  "h-10 sm:h-12 px-3 sm:px-4 rounded-lg bg-[#F3F4F5] font-inter text-sm text-[#323152] placeholder:text-[#6B7280] outline-none focus:ring-2 focus:ring-[#0171F9]/30 transition disabled:opacity-50 disabled:cursor-not-allowed";
const ChevronDownIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path d="M4 6l4 4 4-4" stroke="#121212" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
const FILTER_CLS =
  "w-full appearance-none pl-9 sm:pl-10 pr-7 sm:pr-8 h-10 sm:h-11 rounded-[10px] border border-[rgba(178,178,178,0.20)] bg-[#FAFCFF] font-inter text-xs sm:text-sm text-transparent [&_option]:text-[#121212] [&_optgroup]:text-[#121212] cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[#0171F9]";
const TH_CLS =
  "text-left px-2 sm:px-4 lg:px-5 py-2.5 sm:py-3.5 font-inter font-medium text-[11px] sm:text-xs text-[#6F6C70] uppercase tracking-wide whitespace-nowrap";
const TD_CLS = "px-2 sm:px-4 lg:px-5 py-2.5 sm:py-[17.5px] font-inter text-[12px] sm:text-[14px] text-[#030711]";

// ─── School picker (server-side type-ahead; never loads all schools) ──────────

function SchoolPicker({
  value,
  onChange,
  disabled,
  invalid,
}: {
  value: SchoolOption | null;
  onChange: (school: SchoolOption | null) => void;
  disabled?: boolean;
  invalid?: boolean;
}) {
  const uid = useId();
  const [text, setText] = useState("");
  const [lookup, setLookup] = useState<{ term: string; schools: SchoolOption[]; failed: boolean } | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);

  const term = text.trim();
  // "Searching" is derived: the latest answer is for a different term.
  const unsupported = term.includes("*");
  const searching = term.length >= 2 && !unsupported && lookup?.term !== term;
  const results = lookup?.term === term ? lookup.schools : [];
  const lookupError = lookup?.term === term && lookup.failed;

  useEffect(() => {
    if (!open || term.length < 2 || term.includes("*")) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/admin/teachers/school-lookup?q=${encodeURIComponent(term)}`, {
          signal: controller.signal,
        });
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error("lookup failed");
        setLookup({ term, schools: data.schools || [], failed: false });
        setActive(-1);
      } catch (err) {
        if ((err as Error)?.name === "AbortError") return;
        setLookup({ term, schools: [], failed: true });
      }
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [term, open]);

  const label = (s: SchoolOption) =>
    `${s.school_name}${s.city || s.state ? ` — ${[s.city, s.state].filter(Boolean).join(", ")}` : ""}`;
  const choose = (s: SchoolOption) => {
    onChange(s);
    setText("");
    setOpen(false);
  };

  return (
    <div className="relative flex flex-col gap-0.5">
      <label htmlFor={`${uid}-school`} className="font-outfit font-medium text-sm sm:text-base text-[#212121] leading-6">
        School
      </label>
      {value ? (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-[#E5E7EB] px-3 py-2 font-inter text-sm text-[#323152]">
          <span id={`${uid}-school`}>{label(value)}</span>
          <button
            type="button"
            onClick={() => onChange(null)}
            disabled={disabled}
            aria-label="Change selected school"
            className="text-[#0171F9] text-xs font-medium cursor-pointer disabled:opacity-50"
          >
            Change
          </button>
        </div>
      ) : (
        <>
          <input
            id={`${uid}-school`}
            type="text"
            role="combobox"
            aria-expanded={open}
            aria-controls={`${uid}-list`}
            aria-autocomplete="list"
            aria-invalid={invalid || undefined}
            autoComplete="off"
            value={text}
            disabled={disabled}
            placeholder="Type at least 2 letters of the school name"
            onChange={(e) => {
              setText(e.target.value);
              setOpen(true);
            }}
            onFocus={() => setOpen(true)}
            onBlur={() => setTimeout(() => setOpen(false), 150)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActive((i) => Math.min(i + 1, results.length - 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActive((i) => Math.max(i - 1, 0));
              } else if (e.key === "Enter" && active >= 0 && results[active]) {
                e.preventDefault();
                choose(results[active]);
              } else if (e.key === "Escape") {
                setOpen(false);
              }
            }}
            className={`${INPUT_CLS} ${invalid ? "ring-2 ring-[#E02C2C]/40" : ""}`}
          />
          {open && text.trim().length >= 2 && (
            <ul
              id={`${uid}-list`}
              role="listbox"
              aria-label="Matching schools"
              className="absolute left-0 right-0 top-full mt-1 z-10 max-h-60 overflow-y-auto rounded-lg border border-[#E5E7EB] bg-white shadow-lg"
            >
              {unsupported && <li className="px-3 py-2 font-inter text-sm text-[#6F6C70]">{ASTERISK_SEARCH_MESSAGE}</li>}
              {searching && <li className="px-3 py-2 font-inter text-sm text-[#6F6C70]">Searching…</li>}
              {!unsupported && !searching && lookupError && (
                <li className="px-3 py-2 font-inter text-sm text-[#E53E3E]">Couldn&apos;t search schools. Try again.</li>
              )}
              {!unsupported && !searching && !lookupError && results.length === 0 && (
                <li className="px-3 py-2 font-inter text-sm text-[#6F6C70]">No schools match.</li>
              )}
              {!unsupported && !searching &&
                results.map((s, i) => (
                  <li
                    key={s.id}
                    role="option"
                    aria-selected={i === active}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      choose(s);
                    }}
                    className={`px-3 py-2 font-inter text-sm text-[#323152] cursor-pointer hover:bg-[#F3F4F5] ${i === active ? "bg-[#F3F4F5]" : ""}`}
                  >
                    {label(s)}
                  </li>
                ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

// ─── Add / Edit form (side panel, same pattern as the school Teachers tab) ────

function TeacherFormPanel({
  mode,
  teacher,
  onClose,
  onSaved,
}: {
  mode: "add" | "edit";
  teacher: TeacherRow | null;
  onClose: () => void;
  onSaved: (saved: { name: string; status: 0 | 1; school: SchoolOption }) => void;
}) {
  const [name, setName] = useState(teacher?.name ?? "");
  const [status, setStatus] = useState(teacher ? (String(teacher.status) === "1" ? "1" : "0") : "1");
  const [school, setSchool] = useState<SchoolOption | null>(teacher?.schools ?? null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errors, setErrors] = useState<{ name?: string; school?: string }>({});
  const originalSchoolId = teacher?.school_id ?? null;
  const [city, setCity] = useState("");
  const [stateVal, setStateVal] = useState("");
  const [zipcode, setZipcode] = useState("");
  // Edit: location fields stay disabled (and are not sent) until the teacher's
  // current values have loaded, so a slow load can never blank them.
  const [locLoaded, setLocLoaded] = useState(mode === "add");
  const [locError, setLocError] = useState(false);

  // Slides in like the Users panel. The parent removes the panel, so closing
  // and saving wait for the slide-out before telling it.
  const [shown, setShown] = useState(false);
  useEffect(() => {
    // Two frames, so the off-screen position is painted before it moves.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => setShown(true));
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  const slideOut = (then: () => void) => {
    setShown(false);
    setTimeout(then, 300);
  };

  useEffect(() => {
    if (mode !== "edit" || !teacher) return;
    const controller = new AbortController();
    (async () => {
      try {
        const res = await fetch(`/api/admin/teachers/${teacher.id}`, { signal: controller.signal });
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error("load failed");
        setCity(data.teacher.city ?? "");
        setStateVal(data.teacher.state ?? "");
        setZipcode(data.teacher.zipcode ?? "");
        setLocLoaded(true);
      } catch (err) {
        if ((err as Error)?.name === "AbortError") return;
        setLocError(true);
      }
    })();
    return () => controller.abort();
  }, [mode, teacher]);

  // Picking a school pre-fills its city/state/zipcode; the admin can then edit them.
  const handleSchoolChange = (s: SchoolOption | null) => {
    setSchool(s);
    if (s) {
      setCity(s.city ?? "");
      setStateVal(s.state ?? "");
      setZipcode(s.zipcode ?? "");
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const next: typeof errors = {};
    if (!name.trim()) next.name = "Teacher name is required";
    if (!school) next.school = "Please select a school";
    setErrors(next);
    setError(null);
    if (next.name || next.school || !school) return;

    setSaving(true);
    try {
      // Blank location falls back to the school's on the server. In edit mode
      // it is only sent once loaded; unchanged values are ignored by the server
      // (and re-based on the new school when the school changes).
      const payload: Record<string, unknown> = { name: name.trim(), status, school_id: school.id };
      if (locLoaded) {
        payload.city = city.trim();
        payload.state = stateVal.trim();
        payload.zipcode = zipcode.trim();
      }
      const res = await fetch(mode === "add" ? "/api/admin/teachers" : `/api/admin/teachers/${teacher!.id}`, {
        method: mode === "add" ? "POST" : "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.message || "Something went wrong. Please try again.");
      // Still "saving" while it slides out, so it cannot be sent twice.
      const saved = { name: data.teacher?.name || name.trim(), status: status === "1" ? (1 as const) : (0 as const), school };
      slideOut(() => onSaved(saved));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
      setSaving(false);
    }
  };

  return (
    <>
      <div
        onClick={saving ? undefined : () => slideOut(onClose)}
        className={`fixed inset-0 bg-black/40 z-40 transition-opacity duration-300 ${shown ? "opacity-100" : "opacity-0"}`}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={mode === "add" ? "Add teacher" : "Edit teacher"}
        className={`fixed top-0 right-0 h-full w-full max-w-[524px] bg-white z-50 shadow-2xl flex flex-col overflow-y-auto transform transition-transform duration-300 ease-in-out ${shown ? "translate-x-0" : "translate-x-full"}`}
      >
        <div className="flex items-center justify-between px-4 sm:px-6 pt-6 pb-6">
          <h2 className="font-inter font-semibold text-xl sm:text-[25px] text-[#212121] leading-6">
            {mode === "add" ? "Add Teacher" : "Edit Teacher"}
          </h2>
          <button
            type="button"
            onClick={() => slideOut(onClose)}
            disabled={saving}
            aria-label="Close panel"
            className="text-2xl leading-none text-[#212121] hover:opacity-70 cursor-pointer disabled:opacity-40"
          >
            ×
          </button>
        </div>
        <div className="h-px bg-black/10" />
        <form onSubmit={submit} noValidate className="flex flex-col gap-3 sm:gap-4 px-4 sm:px-6 pt-6 sm:pt-8 pb-8">
          <div className="flex flex-col gap-0.5">
            <label htmlFor="teacher-form-name" className="font-outfit font-medium text-sm sm:text-base text-[#212121] leading-6">
              Name
            </label>
            <input
              id="teacher-form-name"
              type="text"
              value={name}
              maxLength={255}
              disabled={saving}
              aria-invalid={errors.name ? true : undefined}
              onChange={(e) => setName(e.target.value)}
              placeholder="Enter Name"
              className={INPUT_CLS}
            />
            {errors.name && <p role="alert" className="font-inter text-xs text-[#E02C2C]">{errors.name}</p>}
          </div>

          <div className="flex flex-col gap-0.5">
            <label htmlFor="teacher-form-status" className="font-outfit font-medium text-sm sm:text-base text-[#212121] leading-6">
              Status
            </label>
            <select
              id="teacher-form-status"
              value={status}
              disabled={saving}
              onChange={(e) => setStatus(e.target.value)}
              className={`${INPUT_CLS} cursor-pointer`}
            >
              <option value="1">Active</option>
              <option value="0">Inactive</option>
            </select>
          </div>

          <SchoolPicker value={school} onChange={handleSchoolChange} disabled={saving} invalid={Boolean(errors.school)} />
          {errors.school && <p role="alert" className="font-inter text-xs text-[#E02C2C] -mt-2">{errors.school}</p>}
          {mode === "edit" && school && school.id !== originalSchoolId && (
            <p className="font-inter text-xs text-[#6F6C70]">
              Moving this teacher also updates their city, state and zipcode to the new school&apos;s (pre-filled below; you can edit them). Before school years are set up, a teacher with reports or calendar events can&apos;t be moved. After set-up a change here is recorded as a transfer; if the school was entered by mistake, use &quot;Correct a wrong school&quot; on the teacher&apos;s page instead.
            </p>
          )}

          {(
            [
              { id: "city", label: "City", value: city, set: setCity, max: 100, placeholder: "Enter City" },
              { id: "state", label: "State", value: stateVal, set: setStateVal, max: 50, placeholder: "Enter State" },
              { id: "zipcode", label: "Zipcode", value: zipcode, set: setZipcode, max: 10, placeholder: "Enter Zipcode" },
            ] as const
          ).map((f) => (
            <div key={f.id} className="flex flex-col gap-0.5">
              <label htmlFor={`teacher-form-${f.id}`} className="font-outfit font-medium text-sm sm:text-base text-[#212121] leading-6">
                {f.label}
              </label>
              <input
                id={`teacher-form-${f.id}`}
                type="text"
                value={f.value}
                maxLength={f.max}
                disabled={saving || !locLoaded}
                onChange={(e) => f.set(e.target.value)}
                placeholder={f.placeholder}
                className={INPUT_CLS}
              />
            </div>
          ))}
          <p className="font-inter text-xs text-[#6F6C70] -mt-1">
            Pre-filled from the selected school; edit them if this teacher differs. Blank uses the school&apos;s.
          </p>
          {locError && (
            <p role="alert" className="font-inter text-xs text-[#E02C2C]">
              Couldn&apos;t load this teacher&apos;s city, state and zipcode. Close and reopen to try again.
            </p>
          )}

          {error && <p role="alert" className="font-inter text-sm text-[#E02C2C]">{error}</p>}

          <button
            type="submit"
            disabled={saving}
            className="flex items-center justify-center mt-4 px-4 sm:px-5 py-3 rounded-lg bg-[#0171F9] font-inter font-semibold text-sm text-white hover:bg-[#0161dd] transition-colors cursor-pointer disabled:opacity-70 disabled:cursor-not-allowed"
          >
            {saving ? "Saving..." : mode === "add" ? "Add Teacher" : "Save"}
          </button>
        </form>
      </div>
    </>
  );
}

// ─── Delete confirmation ──────────────────────────────────────────────────────

function DeleteTeacherDialog({
  teacher,
  deleting,
  error,
  onConfirm,
  onCancel,
}: {
  teacher: TeacherRow;
  deleting: boolean;
  error: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <>
      <div onClick={deleting ? undefined : onCancel} className="fixed inset-0 bg-black/50 z-50" />
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 pointer-events-none">
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="delete-teacher-title"
          className="pointer-events-auto bg-white rounded-xl shadow-2xl w-full max-w-md overflow-hidden"
        >
          <div className="px-8 py-8 flex flex-col items-center gap-4">
            <DeleteWarningIcon />
            <h2 id="delete-teacher-title" className="font-inter font-bold text-2xl text-[#121212] text-center leading-7">
              Delete Teacher
            </h2>
            <p className="font-inter text-[15px] text-[#666F77] text-center leading-6">
              Delete <strong className="text-[#121212]">{teacher.name}</strong>
              {teacher.schools ? (
                <>
                  {" "}at <strong className="text-[#121212]">{teacher.schools.school_name}</strong>
                </>
              ) : null}
              ? This action cannot be undone. A teacher with reports or calendar events can&apos;t be deleted; set them to
              Inactive instead.
            </p>
            {error && <p role="alert" className="font-inter text-sm text-[#E02C2C] text-center">{error}</p>}
          </div>
          <div className="h-px bg-[#E5E7EB]" />
          <div className="flex gap-3 px-6 py-4 bg-[#F9FAFB]">
            <button
              type="button"
              onClick={onCancel}
              disabled={deleting}
              className="flex-1 px-4 py-3 rounded-lg border border-[#D1D5DB] bg-white font-inter font-semibold text-sm text-[#374151] hover:bg-[#F3F4F6] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={onConfirm}
              disabled={deleting}
              className="flex-1 px-4 py-3 rounded-lg bg-[#E02C2C] text-white font-inter font-semibold text-sm hover:bg-[#CC2424] cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {deleting ? "Deleting..." : "Delete"}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────

// The URL holds page, page size, search and filters (same approach as the
// Schools roster), so refresh, Back and shared links restore the view.
function TeachersPageContent() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const urlState = useMemo(() => parseTeacherListState(searchParams), [searchParams]);
  const { page: currentPage, pageSize, q: search, state: stateFilter, status: statusFilter, risk: riskFilter } = urlState;

  const [searchInput, setSearchInput] = useState(search);
  const [teachers, setTeachers] = useState<TeacherRow[]>([]);
  // Set once school years are set up: rating, risk and reports are that year's.
  const [schoolYear, setSchoolYear] = useState<string | null>(null);
  const [total, setTotal] = useState(0);
  const [initialLoading, setInitialLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  // Global teacher counts (total / active / inactive): independent of the
  // list's search, filters and page, refreshed after every add, edit or delete.
  const [stats, setStats] = useState<TeacherStats | null>(null);
  const [statsFailed, setStatsFailed] = useState(false);

  const [panel, setPanel] = useState<{ mode: "add" | "edit"; teacher: TeacherRow | null } | null>(null);
  const [toDelete, setToDelete] = useState<TeacherRow | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const updateState = (patch: Partial<TeacherListState>) => {
    const qs = serializeTeacherListState({ ...urlState, ...patch });
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };
  // Changing a filter resets to page 1.
  const handleFilterChange = (patch: Partial<TeacherListState>) => updateState({ ...patch, page: 1 });

  const pushedSearch = useRef(search);
  useEffect(() => {
    if (search !== pushedSearch.current) {
      pushedSearch.current = search;
      setSearchInput(search);
    }
  }, [search]);

  const applySearch = (value: string) => {
    const next = value.trim();
    // A one-character search is refused (hint shown under the box); the list
    // keeps its current contents rather than switching to something unfiltered.
    // "*" is an ordinary character in the list search.
    if (next === search || listSearchProblem(normalizeSearchTerm(next))) return;
    pushedSearch.current = next;
    updateState({ q: next, page: 1 });
  };
  const applySearchRef = useRef(applySearch);
  useEffect(() => {
    applySearchRef.current = applySearch;
  });
  useEffect(() => {
    const timer = setTimeout(() => applySearchRef.current(searchInput), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      setRefreshing(true);
      try {
        const params = new URLSearchParams({
          page: String(currentPage),
          size: String(pageSize),
          q: search,
          state: stateFilter,
          status: statusFilter,
          risk: riskFilter,
        });
        const res = await fetch(`/api/admin/teachers?${params}`, { signal: controller.signal });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) throw new Error(data.message || "Failed to fetch teachers");

        const count: number = data.pagination?.total || 0;
        // The server clamps a page that no longer exists (stale URL, rows
        // removed) and reports the page it actually served. Move the URL to
        // that page so the address bar, the page numbers and the rows agree.
        const syncTo = pageSyncTarget(currentPage, data.pagination?.page);
        if (syncTo !== null) {
          const qs = serializeTeacherListState({ ...urlState, page: syncTo });
          router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
          return;
        }
        setTeachers(data.teachers || []);
        setSchoolYear(data.school_year ?? null);
        setTotal(count);
        setError(null);
      } catch (err) {
        if ((err as Error)?.name === "AbortError") return;
        console.error("Error fetching teachers:", err);
        setError(err instanceof Error ? err.message : "Failed to fetch teachers");
      }
      setInitialLoading(false);
      setRefreshing(false);
    };
    load();
    return () => controller.abort();
    // urlState/router/pathname are derived from the values listed here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentPage, pageSize, search, stateFilter, statusFilter, riskFilter, refreshKey]);

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      try {
        const res = await fetch("/api/admin/teachers/stats", { signal: controller.signal, cache: "no-store" });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success || !data.stats) throw new Error(data.message || "Failed to load teacher statistics");
        setStats(data.stats as TeacherStats);
        setStatsFailed(false);
      } catch (err) {
        if ((err as Error)?.name === "AbortError") return;
        console.error("Error fetching teacher statistics:", err);
        setStatsFailed(true);
      }
    })();
    return () => controller.abort();
  }, [refreshKey]);

  const reload = useCallback(() => setRefreshKey((k) => k + 1), []);

  const confirmDelete = async () => {
    if (!toDelete || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      const res = await fetch(`/api/admin/teachers/${toDelete.id}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.message || "Failed to delete teacher");
      toast.success(`Deleted ${toDelete.name}${toDelete.schools ? ` from ${toDelete.schools.school_name}` : ""}`);
      setToDelete(null);
      // Deleting the only row on a later page: go straight to the previous
      // page instead of re-requesting a page that no longer exists.
      if (teachers.length === 1 && currentPage > 1) updateState({ page: currentPage - 1 });
      else reload();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "Failed to delete teacher");
    } finally {
      setDeleting(false);
    }
  };

  const filtered = hasActiveTeacherFilters(urlState);
  // Shown under the search box while the typed term is too short to search.
  const searchHint = listSearchProblem(normalizeSearchTerm(searchInput));

  return (
    <main className="flex-1 overflow-y-auto p-6 lg:p-8">
      <div className="flex flex-row items-center justify-between gap-4 mb-4 sm:mb-6 lg:mb-8">
        <h1 className="font-outfit font-semibold text-2xl sm:text-3xl text-[#121212] leading-5">Teachers</h1>
        {schoolYear && (
          <p className="mr-auto font-inter text-sm text-[#6F6C70]">Rating, risk and reports: {schoolYear}</p>
        )}
        <button
          type="button"
          onClick={() => setPanel({ mode: "add", teacher: null })}
          className="flex items-center gap-1.5 px-3 sm:px-[17px] py-2 sm:py-3 rounded-lg bg-[#0171F9] shadow-sm hover:bg-[#0161d9] transition-colors cursor-pointer font-inter font-semibold text-sm sm:text-base text-white"
        >
          + Add New
        </button>
      </div>

      <section aria-label="Teacher statistics" className="mb-4 sm:mb-6">
        <AdminStatTiles
          loading={stats === null && !statsFailed}
          items={[
            { label: "Total teachers", value: stats?.total, color: "text-[#121212]" },
            { label: "Active teachers", value: stats?.active, color: "text-[#10B981]" },
            { label: "Inactive teachers", value: stats?.inactive, color: "text-[#6F6C70]" },
          ]}
        />
        <p className="mt-2 font-inter text-xs text-[#6F6C70]">
          Counts cover all teachers and do not change with the search or filters below.
          {stats && stats.other > 0 ? ` ${stats.other.toLocaleString("en-US")} teacher(s) have no Active or Inactive status.` : ""}
        </p>
        {statsFailed && (
          <p role="alert" className="mt-1 font-inter text-xs text-[#E53E3E]">
            Teacher statistics could not be loaded{stats ? "; the figures shown may be out of date" : ""}.
          </p>
        )}
      </section>

      <div className="bg-white rounded-lg overflow-hidden">
        <div className="px-4 pt-4 pb-0 flex flex-col gap-3 sm:gap-4">
          <div className="flex items-start gap-2 sm:gap-3">
            <div className="w-full min-w-0 max-w-[540px]">
              <div className="flex items-center gap-2 h-10 sm:h-11 px-3 sm:px-4 rounded-[14px] border border-[#EBEBF0] bg-[#FBFBFC]">
                <input
                  type="text"
                  placeholder="Search by teacher name or school name"
                  value={searchInput}
                  maxLength={100}
                  aria-label="Search by teacher name or school name"
                  onChange={(e) => setSearchInput(e.target.value)}
                  className="flex-1 bg-transparent outline-none font-inter font-medium text-sm sm:text-[15px] text-[#323152] placeholder:text-[#323152] placeholder:opacity-50"
                />
              </div>
              {searchHint && (
                <p role="alert" className="mt-1 font-inter text-xs text-[#E53E3E]">{searchHint}</p>
              )}
            </div>
            {/* Next to the search box; always rendered (hidden when no filter is active) so nothing shifts. */}
            <button
              type="button"
              onClick={() => {
                setSearchInput("");
                pushedSearch.current = "";
                router.replace(pathname, { scroll: false });
              }}
              className={`items-center justify-center gap-1.5 shrink-0 px-3 h-10 sm:h-11 rounded-[10px] border border-[#BFD9FB] bg-[#EFF6FF] font-inter font-medium text-xs sm:text-sm text-[#0171F9] whitespace-nowrap cursor-pointer outline-none hover:bg-[#DFEEFF] focus-visible:ring-2 focus-visible:ring-[#0171F9] ${filtered ? "inline-flex" : "hidden sm:inline-flex sm:invisible"}`}
              disabled={!filtered}
              tabIndex={filtered ? 0 : -1}
              aria-hidden={!filtered}
            >
              <span aria-hidden="true">×</span>
              Clear filters
            </button>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 sm:gap-3 pb-3 sm:pb-4">
            <div className="relative sm:w-auto">
              <select
                value={stateFilter}
                aria-label="Filter by school state"
                onChange={(e) => handleFilterChange({ state: e.target.value })}
                className={FILTER_CLS}
              >
                <option value="All">All</option>
                {STATE_GROUPS.map((g) => (
                  <optgroup key={g.label} label={g.label}>
                    {g.codes.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
              <FilterValueLabel name="State" label={stateFilter} labels={["All","XX"]} />
              <span className="pointer-events-none absolute left-2.5 sm:left-3 top-1/2 -translate-y-1/2"><LocationFilterIcon /></span>
              <span className="pointer-events-none absolute right-2.5 sm:right-3 top-1/2 -translate-y-1/2"><ChevronDownIcon /></span>
            </div>
            <div className="relative sm:w-auto">
              <select
                value={statusFilter}
                aria-label="Filter by status"
                onChange={(e) => handleFilterChange({ status: e.target.value as TeacherListState["status"] })}
                className={FILTER_CLS}
              >
                <option value="All">All</option>
                <option value="Active">Active</option>
                <option value="Inactive">Inactive</option>
              </select>
              <FilterValueLabel name="Status" label={statusFilter} labels={["All","Active","Inactive"]} />
              <span className="pointer-events-none absolute left-2.5 sm:left-3 top-1/2 -translate-y-1/2"><StatusFilterIcon /></span>
              <span className="pointer-events-none absolute right-2.5 sm:right-3 top-1/2 -translate-y-1/2"><ChevronDownIcon /></span>
            </div>
            <div className="relative sm:w-auto">
              <select
                value={riskFilter}
                aria-label="Filter by risk level"
                onChange={(e) => handleFilterChange({ risk: e.target.value as TeacherListState["risk"] })}
                className={FILTER_CLS}
              >
                <option value="All">All</option>
                <option value="High">High</option>
                <option value="Medium">Medium</option>
                <option value="Low">Low</option>
              </select>
              <FilterValueLabel name="Risk" label={riskFilter} labels={["All","High","Medium","Low"]} />
              <span className="pointer-events-none absolute left-2.5 sm:left-3 top-1/2 -translate-y-1/2"><RiskFilterIcon /></span>
              <span className="pointer-events-none absolute right-2.5 sm:right-3 top-1/2 -translate-y-1/2"><ChevronDownIcon /></span>
            </div>
            {!initialLoading && (
              <div className="w-full sm:w-auto sm:ml-auto">
                <PaginationControls
                  page={currentPage}
                  pageSize={pageSize}
                  total={total}
                  onPageChange={(page) => updateState({ page })}
                  onPageSizeChange={(size) => updateState({ pageSize: size, page: 1 })}
                />
              </div>
            )}
          </div>
        </div>

        {searchHint && (
          <p role="status" className="px-4 pb-3 font-inter text-xs text-[#6F6C70]">
            {search
              ? `The list below still shows results for "${search}", not for "${searchInput.trim()}".`
              : "The list below is not filtered by your current search."}
          </p>
        )}

        <div className={`overflow-x-auto transition-opacity ${refreshing ? "opacity-60" : searchHint ? "opacity-50" : ""}`} aria-busy={refreshing}>          <table className="w-full min-w-max border-collapse">
            <thead>
              <tr className="border-y border-[#E5E7EB] bg-white">
                <th scope="col" className={TH_CLS}>Teacher</th>
                <th scope="col" className={TH_CLS}>School</th>
                <th scope="col" className={TH_CLS}>State</th>
                <th scope="col" className={TH_CLS}>Avg Rating</th>
                <th scope="col" className={TH_CLS}>Risk</th>
                <th scope="col" className={TH_CLS}>Status</th>
                <th scope="col" className={TH_CLS}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {initialLoading ? (
                <>
                  <tr className="sr-only">
                    <td colSpan={7} role="status">Loading teachers...</td>
                  </tr>
                  <SkeletonTableRows columns={7} rows={8} />
                </>
              ) : error ? (
                <tr>
                  <td colSpan={7} role="alert" className="px-4 py-8 text-center font-inter text-sm text-[#E53E3E]">
                    {error}{" "}
                    <button type="button" onClick={reload} className="underline cursor-pointer">
                      Retry
                    </button>
                  </td>
                </tr>
              ) : teachers.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center font-inter text-sm text-[#6F6C70]">
                    {filtered ? "No teachers match your search or filters." : "No teachers found."}
                  </td>
                </tr>
              ) : (
                teachers.map((t) => {
                  const risk = (t.total_reports || 0) > 0 ? riskStyles[t.risk || ""] : undefined;
                  const active = String(t.status) === "1";
                  return (
                    <tr key={t.id} className="border-b border-[#F2F4F7] hover:bg-[#F8FAFF] transition-colors">
                      <td className={TD_CLS}>
                        {t.name}
                      </td>
                      <td className={TD_CLS}>
                        {t.schools?.school_name ? (
                          <Link href={`/admin/schools/${t.schools.id}`}>
                            {t.schools.school_name}
                          </Link>
                        ) : (
                          "—"
                        )}
                        {t.schools?.city ? <span className="block text-[11px] text-[#6F6C70]">{t.schools.city}</span> : null}
                      </td>
                      <td className={TD_CLS}>{t.schools?.state || "—"}</td>
                      <td className={`${TD_CLS} whitespace-nowrap`}>
                        {hasNewRatings(t) ? `${formatAggregateRating(aggregateRatingValue(t))}/5` : "N/A"}
                      </td>
                      <td className={`${TD_CLS} whitespace-nowrap`}>
                        {risk ? (
                          <span
                            className={`inline-flex items-center px-2 sm:px-3 py-0.5 sm:py-1 rounded-md font-medium text-[10px] sm:text-[13px] ${risk.bg} ${risk.text}`}
                          >
                            {t.risk}
                          </span>
                        ) : (
                          <span className="text-[#6F6C70]">N/A</span>
                        )}
                      </td>
                      <td className={`${TD_CLS} whitespace-nowrap`}>
                        <span
                          className={`inline-flex items-center px-2 sm:px-3 py-0.5 sm:py-1 rounded-md text-[10px] sm:text-[13px] ${active ? "bg-[#E6FBF0] text-[#22A45D]" : "bg-[#F6F6F6] text-[#030711]"}`}
                        >
                          {active ? "Active" : "Inactive"}
                        </span>
                      </td>
                      <td className={`${TD_CLS} whitespace-nowrap`}>
                        <div className="flex items-center gap-2">
                          <Link
                            href={`/admin/teachers/${t.id}`}
                            aria-label={`View ${t.name}`}
                            title="View"
                            className="h-8 w-8 flex items-center justify-center rounded-md border border-[#EFF0F2] bg-white text-[#0171F9] hover:bg-[#F3F8FF] cursor-pointer focus-visible:ring-2 focus-visible:ring-[#0171F9] outline-none"
                          >
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                              <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
                              <circle cx="12" cy="12" r="3" />
                            </svg>
                          </Link>
                          <button
                            type="button"
                            onClick={() => setPanel({ mode: "edit", teacher: t })}
                            aria-label={`Edit ${t.name}`}
                            title="Edit"
                            className="h-8 w-8 flex items-center justify-center rounded-md border border-[#EFF0F2] bg-white text-[#323152] hover:bg-gray-50 cursor-pointer focus-visible:ring-2 focus-visible:ring-[#0171F9] outline-none"
                          >
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                              <path d="M12 20h9" />
                              <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
                            </svg>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setDeleteError(null);
                              setToDelete(t);
                            }}
                            aria-label={`Delete ${t.name}`}
                            title="Delete"
                            className="h-8 w-8 flex items-center justify-center rounded-md border border-[#EFF0F2] bg-white text-[#E02C2C] hover:bg-[#FFECEC] cursor-pointer focus-visible:ring-2 focus-visible:ring-[#0171F9] outline-none"
                          >
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                              <path d="M3 6h18" />
                              <path d="M8 6V4h8v2" />
                              <path d="M19 6l-1 14H6L5 6" />
                              <path d="M10 11v6M14 11v6" />
                            </svg>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {!initialLoading && (
          <Pagination
            label="Teachers pagination"
            page={currentPage}
            pageSize={pageSize}
            total={total}
            onPageChange={(page) => updateState({ page })}
          />
        )}
      </div>

      {panel && (
        <TeacherFormPanel
          key={`${panel.mode}-${panel.teacher?.id ?? "new"}`}
          mode={panel.mode}
          teacher={panel.teacher}
          onClose={() => setPanel(null)}
          onSaved={(saved) => {
            const where = `${saved.name} at ${saved.school.school_name}`;
            if (panel.mode === "add") {
              toast.success(`Added ${where}`);
            } else {
              const hidden = describeFilterHiding(urlState, {
                name: saved.name,
                status: saved.status,
                schoolName: saved.school.school_name,
                schoolState: saved.school.state ?? null,
              });
              toast.success(hidden ? `Updated ${where}. ${hidden}` : `Updated ${where}`, { duration: hidden ? 7000 : 4000 });
            }
            setPanel(null);
            reload();
          }}
        />
      )}
      {toDelete && (
        <DeleteTeacherDialog
          teacher={toDelete}
          deleting={deleting}
          error={deleteError}
          onConfirm={confirmDelete}
          onCancel={() => setToDelete(null)}
        />
      )}
    </main>
  );
}

// useSearchParams needs a Suspense boundary.
export default function TeachersPage() {
  return (
    <Suspense fallback={<TeachersListSkeleton />}>
      <TeachersPageContent />
    </Suspense>
  );
}
