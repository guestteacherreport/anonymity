"use client";

import ViewReport from "@/app/components/ViewReport";
import { ReportsListSkeleton } from "@/app/components/AdminSkeletons";
import { formatDate, getSentiment } from "@/lib/function";
import Pagination, { PaginationControls } from "@/app/components/Pagination";
import { StatusFilterIcon, TypeFilterIcon, FilterValueLabel } from "@/app/components/FilterIcons";
import { clampPage, DEFAULT_PAGE_SIZE } from "@/lib/pagination";
import { RatingBar, ScoreCircle, StarRating } from "@/lib/icons";
import { Report, Sentiment } from "@/lib/types";
import { FEEDBACK_ONLY_LABEL, FEEDBACK_ONLY_STATUS_LABEL } from "@/lib/feedbackOnly";
import { getRatingGroups, ratingUpdateState } from "@/lib/reviewQuestions";
import {
  isLegacyPublishingPaused,
  isLegacyReportBlocked,
  LEGACY_APPROVAL_PAUSED_TOOLTIP,
  LEGACY_PUBLISHING_PAUSED_LABEL,
} from "@/lib/legacyReportGate";
import { useState, useEffect, useRef, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import toast from "react-hot-toast";
import AiSummaryErrorModal from "@/app/components/AiSummaryErrorModal";
import LinkTeacherModal from "@/app/components/LinkTeacherModal";
import TeacherLinkHistoryModal from "@/app/components/TeacherLinkHistoryModal";
import {
  approveReport,
  rejectReport,
  createBusyTracker,
  hasSummaryFailure,
  retrySummaryFailures,
  retryView,
} from "@/lib/reportActions";

// ─── Icon Components ──────────────────────────────────────────────────────────

const SearchIcon = () => (
  <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
    <path fillRule="evenodd" clipRule="evenodd" d="M8 3.99979C6.93913 3.99979 5.92172 4.42122 5.17157 5.17136C4.42143 5.92151 4 6.93892 4 7.99979C4 9.06066 4.42143 10.0781 5.17157 10.8282C5.92172 11.5784 6.93913 11.9998 8 11.9998C9.06087 11.9998 10.0783 11.5784 10.8284 10.8282C11.5786 10.0781 12 9.06066 12 7.99979C12 6.93892 11.5786 5.92151 10.8284 5.17136C10.0783 4.42122 9.06087 3.99979 8 3.99979ZM2 7.99979C1.99988 7.05549 2.22264 6.1245 2.65017 5.28253C3.0777 4.44056 3.69792 3.71139 4.4604 3.15432C5.22287 2.59724 6.10606 2.228 7.03815 2.07662C7.97023 1.92524 8.92488 1.996 9.82446 2.28314C10.724 2.57028 11.5432 3.06569 12.2152 3.72909C12.8872 4.39248 13.3931 5.20512 13.6919 6.10092C13.9906 6.99672 14.0737 7.95038 13.9343 8.88434C13.795 9.8183 13.4372 10.7062 12.89 11.4758L17.707 16.2928C17.8892 16.4814 17.99 16.734 17.9877 16.9962C17.9854 17.2584 17.8802 17.5092 17.6948 17.6946C17.5094 17.88 17.2586 17.9852 16.9964 17.9875C16.7342 17.9897 16.4816 17.8889 16.293 17.7068L11.477 12.8908C10.5794 13.5291 9.52335 13.9079 8.42468 13.9859C7.326 14.0639 6.22707 13.8379 5.2483 13.3328C4.26953 12.8276 3.44869 12.0628 2.87572 11.1221C2.30276 10.1815 1.99979 9.10122 2 7.99979Z" fill="#323152" />
  </svg>
);

const SentimentIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
    <g clipPath="url(#clip0_sentiment)">
      <path d="M9.53792 6C9.66836 6.20146 9.84979 6.3676 10.0652 6.48277C10.2805 6.59795 10.5227 6.65839 10.769 6.65839C11.0152 6.65839 11.2574 6.59795 11.4728 6.48277C11.6881 6.3676 11.8696 6.20146 12 6M6.46144 6C6.33097 6.20132 6.14956 6.36733 5.93426 6.48242C5.71897 6.59751 5.47687 6.65789 5.23072 6.65789C4.98457 6.65789 4.74247 6.59751 4.52718 6.48242C4.31188 6.36733 4.13047 6.20132 4 6M4.30752 9.62581C4.61131 10.3289 5.12406 10.9296 5.78115 11.352C6.43825 11.7745 7.21029 12 8 12C8.78971 12 9.56175 11.7745 10.2188 11.352C10.8759 10.9296 11.3887 10.3289 11.6925 9.62581" stroke="#191919" strokeWidth="0.8" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M8.00033 15.3337C12.0503 15.3337 15.3337 12.0503 15.3337 8.00033C15.3337 3.95033 12.0503 0.666992 8.00033 0.666992C3.95033 0.666992 0.666992 3.95033 0.666992 8.00033C0.666992 12.0503 3.95033 15.3337 8.00033 15.3337Z" stroke="#191919" strokeWidth="0.8" strokeLinecap="round" strokeLinejoin="round" />
    </g>
    <defs>
      <clipPath id="clip0_sentiment"><rect width="16" height="16" fill="white" /></clipPath>
    </defs>
  </svg>
);


const ChevronDownIcon = () => (
  <svg width="9" height="6" viewBox="0 0 9 6" fill="none">
    <path fillRule="evenodd" clipRule="evenodd" d="M4.91753 4.91753C4.79251 5.04251 4.62297 5.11272 4.44619 5.11272C4.26942 5.11272 4.09988 5.04251 3.97486 4.91753L0.203526 1.14619C0.139852 1.08469 0.0890639 1.01113 0.0541246 0.929795C0.0191852 0.848459 0.000794382 0.760979 2.51709e-05 0.67246C-0.00074404 0.58394 0.0161239 0.496154 0.0496445 0.414223C0.0831651 0.332292 0.132667 0.257857 0.195262 0.195262C0.257857 0.132667 0.332292 0.0831648 0.414223 0.0496442C0.496154 0.0161236 0.58394 -0.00074404 0.67246 2.51714e-05C0.760979 0.000794382 0.848459 0.0191852 0.929795 0.0541246C1.01113 0.0890639 1.08469 0.139852 1.14619 0.203525L4.44619 3.50353L7.74619 0.203525C7.87193 0.0820866 8.04033 0.0148904 8.21513 0.0164093C8.38992 0.0179282 8.55713 0.0880407 8.68074 0.211646C8.80434 0.335252 8.87446 0.50246 8.87598 0.677258C8.87749 0.852056 8.8103 1.02046 8.68886 1.14619L4.91753 4.91753Z" fill="#1E1E1E" />
  </svg>
);

const CheckIcon = () => (
  <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
    <path d="M7.95881 12.625L15.0213 5.5625C15.188 5.39583 15.3824 5.3125 15.6046 5.3125C15.8269 5.3125 16.0213 5.39583 16.188 5.5625C16.3546 5.72917 16.438 5.92722 16.438 6.15667C16.438 6.38611 16.3546 6.58389 16.188 6.75L8.54214 14.4167C8.37548 14.5833 8.18103 14.6667 7.95881 14.6667C7.73659 14.6667 7.54214 14.5833 7.37548 14.4167L3.79214 10.8333C3.62548 10.6667 3.54548 10.4689 3.55214 10.24C3.55881 10.0111 3.64575 9.81306 3.81298 9.64583C3.9802 9.47861 4.17825 9.39528 4.40714 9.39583C4.63603 9.39639 4.83381 9.47972 5.00048 9.64583L7.95881 12.625Z" fill="#086047" />
  </svg>
);

const CloseIcon = () => (
  <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
    <path d="M9.99967 11.1668L5.91634 15.2502C5.76356 15.4029 5.56912 15.4793 5.33301 15.4793C5.0969 15.4793 4.90245 15.4029 4.74967 15.2502C4.5969 15.0974 4.52051 14.9029 4.52051 14.6668C4.52051 14.4307 4.5969 14.2363 4.74967 14.0835L8.83301 10.0002L4.74967 5.91683C4.5969 5.76405 4.52051 5.56961 4.52051 5.3335C4.52051 5.09738 4.5969 4.90294 4.74967 4.75016C4.90245 4.59738 5.0969 4.521 5.33301 4.521C5.56912 4.521 5.76356 4.59738 5.91634 4.75016L9.99967 8.8335L14.083 4.75016C14.2358 4.59738 14.4302 4.521 14.6663 4.521C14.9025 4.521 15.0969 4.59738 15.2497 4.75016C15.4025 4.90294 15.4788 5.09738 15.4788 5.3335C15.4788 5.56961 15.4025 5.76405 15.2497 5.91683L11.1663 10.0002L15.2497 14.0835C15.4025 14.2363 15.4788 14.4307 15.4788 14.6668C15.4788 14.9029 15.4025 15.0974 15.2497 15.2502C15.0969 15.4029 14.9025 15.4793 14.6663 15.4793C14.4302 15.4793 14.2358 15.4029 14.083 15.2502L9.99967 11.1668Z" fill="#991B1B" />
  </svg>
);

// ─── Main Page ────────────────────────────────────────────────────────────────

function ReportsPageContent() {
  const [paginated, setPaginated] = useState<Report[]>([]);
  const [initialLoading, setInitialLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // `search` is what the box shows; `appliedSearch` is what the list queries
  // (updated after typing pauses).
  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [sentimentFilter, setSentimentFilter] = useState<"All" | Sentiment>("All");
  const [statusFilter, setStatusFilter] = useState<"All" | any>("All");
  // The feedback-only admin email links here with ?type=feedback.
  const searchParams = useSearchParams();
  const [typeFilter, setTypeFilter] = useState<"All" | "report" | "feedback">(
    searchParams.get("type") === "feedback" ? "feedback" : "All"
  );
  const [currentPage, setCurrentPage] = useState(1);
  const [selectedReport, setSelectedReport] = useState<Report | null>(null);
  const [total, setTotal] = useState(0);
  // Every in-flight approve/reject, keyed "approve-<id>" / "reject-<id>"
  // (lib/reportActions.ts). Per-request keys, so one request settling never
  // clears or re-enables another row.
  const [busyActions, setBusyActions] = useState<Set<string>>(() => new Set());
  // Created once (lazy state, not a ref read during render).
  const [tracker] = useState(() => createBusyTracker(setBusyActions));
  const isBusy = (key: string) => busyActions.has(key);
  // "AI Summary Error" popup: which report is open, whether a retry is running
  // and the message of the last failed retry. The failure itself lives on the
  // report row (loaded from the database), so it survives a refresh.
  const [summaryErrorId, setSummaryErrorId] = useState<string | null>(null);
  const [linkReport, setLinkReport] = useState<Report | null>(null);
  const [historyReport, setHistoryReport] = useState<Report | null>(null);
  const [retryingSummaryId, setRetryingSummaryId] = useState<string | null>(null);
  const [summaryRetryError, setSummaryRetryError] = useState<string | null>(null);
  const summaryReport = summaryErrorId
    ? (paginated.find((r) => String(r.id) === summaryErrorId) ?? null)
    : null;
  const [itemsPerPage, setItemsPerPage] = useState(DEFAULT_PAGE_SIZE);

  const ReportDetails = () => {
    // Feature 2.3: new-format reports show the two rating sections.
    const ratingGroups = getRatingGroups(selectedReport as any);
    if (ratingGroups) {
      const sections = [
        { title: "Teacher Rating", average: ratingGroups.teacherAverage ?? 0, items: ratingGroups.teacher },
        { title: "School Rating", average: ratingGroups.schoolAverage ?? 0, items: ratingGroups.school },
      ];
      return (
        <>
          {sections.map((section) => (
            <div key={section.title} className="px-7 py-6 flex items-start gap-8">
              <div className="flex flex-col items-center gap-3 flex-shrink-0">
                <ScoreCircle score={section.average} />
                <StarRating count={section.average} />
                <span className="font-outfit text-xs text-[#6B7280] -mt-1">{section.title}</span>
              </div>
              <div className="flex flex-col gap-[10px] flex-1">
                {section.items.map((item) => (
                  <RatingBar key={item.label} label={item.label} value={item.value} max={5} />
                ))}
              </div>
            </div>
          ))}
        </>
      );
    }

    return null;
  };

  const actionDeps = {
    fetchFn: (url: string, init: { method: string }) => fetch(url, init),
    tracker,
    notify: {
      success: (m: string) => toast.success(m),
      error: (m: string) => toast.error(m),
      info: (m: string) => toast(m, { duration: 7000 }),
    },
    onStatus: (reportId: number, status: 2 | 3) =>
      setPaginated((prev) => prev.map((r: any) => (r.id === reportId ? { ...r, status } : r))),
    // Close the side panel only if it is still showing the report just handled.
    onSettled: (reportId: number) =>
      setSelectedReport((cur) => (cur && String(cur.id) === String(reportId) ? null : cur)),
  };

  const handleApproveReport = async (reportId: number, e: React.MouseEvent) => {
    e.stopPropagation();
    await approveReport(reportId, actionDeps);
  };

  const handleRejectReport = async (reportId: number, e: React.MouseEvent) => {
    e.stopPropagation();
    await rejectReport(reportId, actionDeps);
  };

  // Synchronous guard: state is stale until the next render, a ref is not.
  const retryLock = useRef(false);
  const handleRetrySummaries = async () => {
    if (!summaryReport || retryLock.current) return;
    retryLock.current = true;
    const id = String(summaryReport.id);
    setRetryingSummaryId(id);
    setSummaryRetryError(null);
    let result;
    try {
      result = await retrySummaryFailures(Number(id), actionDeps.fetchFn);
    } finally {
      retryLock.current = false;
    }
    // Keep the row in step with what is STILL failing (null = unknown, keep).
    if (result.summaryErrors) {
      const e = result.summaryErrors;
      setPaginated((prev) =>
        prev.map((r) =>
          String(r.id) === id
            ? { ...r, ai_summary_school_error: e.school ?? null, ai_summary_teacher_error: e.teacher ?? null }
            : r
        )
      );
    }
    setRetryingSummaryId(null);
    const view = retryView(result);
    if (view.toast === "success") toast.success(view.message);
    else toast.error(view.message);
    setSummaryRetryError(view.errorText);
    if (view.close) setSummaryErrorId(null);
  };

  useEffect(() => {
    // Aborting ignores a slower, older response so it can't overwrite newer
    // results (fast typing, quick page clicks).
    const controller = new AbortController();

    const fetchReports = async () => {
      // The list is about to change (page, filters, search or page size): close
      // the AI Summary Error popup and forget its report, so going back to the
      // previous page can never reopen a stale popup.
      setSummaryErrorId(null);
      setSummaryRetryError(null);
      setRefreshing(true);
      try {
        const params = new URLSearchParams({
          page: currentPage.toString(),
          limit: itemsPerPage.toString(),
          search: appliedSearch,
          sentiment: sentimentFilter,
          status: statusFilter,
          type: typeFilter,
        });

        const response = await fetch(`/api/reports?${params}`, { signal: controller.signal });

        if (!response.ok) {
          throw new Error(`Failed to fetch reports: ${response.statusText}`);
        }

        const data = await response.json();

        // The requested page no longer exists (filters changed, rows removed):
        // go to the last valid page instead of showing an empty one.
        if ((data.total || 0) > 0 && currentPage > (data.totalPages || 1)) {
          setCurrentPage(clampPage(currentPage, data.totalPages || 1));
          return;
        }

        setPaginated(data.data || []);
        setTotal(data.total || 0);
        setError(null);
      } catch (err) {
        if ((err as Error)?.name === "AbortError") return;
        console.error("Error fetching reports:", err);
        setError(err instanceof Error ? err.message : "Failed to fetch reports");
      }
      if (!controller.signal.aborted) {
        setInitialLoading(false);
        setRefreshing(false);
      }
    };

    fetchReports();
    return () => controller.abort();
  }, [currentPage, itemsPerPage, appliedSearch, sentimentFilter, statusFilter, typeFilter]);

  const applySearch = (value: string) => {
    if (searchTimer.current) clearTimeout(searchTimer.current);
    const next = value.trim();
    if (next === appliedSearch) return;
    setAppliedSearch(next);
    setCurrentPage(1);
  };

  const handleSearchChange = (value: string) => {
    setSearch(value);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    // Debounced: one request after typing pauses, not one per keystroke.
    searchTimer.current = setTimeout(() => applySearch(value), 400);
  };

  useEffect(() => () => {
    if (searchTimer.current) clearTimeout(searchTimer.current);
  }, []);

  const handleSentimentChange = (val: "All" | Sentiment) => { setSentimentFilter(val); setCurrentPage(1); };
  const handleStatusChange = (val: "All" | any) => { setStatusFilter(val); setCurrentPage(1); };
  const handleTypeChange = (val: "All" | "report" | "feedback") => { setTypeFilter(val); setCurrentPage(1); };

  const filtersActive = Boolean(
    search.trim() || appliedSearch || sentimentFilter !== "All" || statusFilter !== "All" || typeFilter !== "All"
  );
  const clearFilters = () => {
    if (searchTimer.current) clearTimeout(searchTimer.current);
    setSearch("");
    setAppliedSearch("");
    setSentimentFilter("All");
    setStatusFilter("All");
    setTypeFilter("All");
    setCurrentPage(1);
  };

  if (initialLoading) {
    return <ReportsListSkeleton />;
  }


  return (
    <main className="flex-1 overflow-y-auto p-6 lg:p-8 relative">
      <h1 className="font-outfit font-semibold text-2xl sm:text-3xl  text-[#121212] leading-5 mb-6 ">Reports</h1>

      {error && (
        <div className="mb-6 px-4 py-3 rounded-lg bg-[#FEE2E2] border border-[#FECACA] flex items-start gap-3">
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none" className="flex-shrink-0 mt-0.5">
            <path d="M10 0C4.48 0 0 4.48 0 10s4.48 10 10 10 10-4.48 10-10S15.52 0 10 0zm0 18c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8zm3.5-9c.83 0 1.5-.67 1.5-1.5S14.33 6 13.5 6 12 6.67 12 7.5s.67 1.5 1.5 1.5zm-7 0c.83 0 1.5-.67 1.5-1.5S7.33 6 6.5 6 5 6.67 5 7.5 5.67 9 6.5 9zm3.5 6.5c2.33 0 4.31-1.46 5.11-3.5H4.89c.8 2.04 2.78 3.5 5.11 3.5z" fill="#DC2626" />
          </svg>
          <div>
            <p className="font-inter font-semibold text-sm text-[#991B1B]">{error}</p>
            <p className="font-inter text-sm text-[#DC2626] mt-1">Using default reports data</p>
          </div>
        </div>
      )}

      <div className="bg-white rounded-lg overflow-hidden">
        {/* Search + Filters */}
        <div className="px-4 pt-4 pb-0 flex flex-col gap-3 sm:gap-4">
          <div className="flex items-start gap-2 sm:gap-3">
            <div className="w-full min-w-0 max-w-[540px]">
              <div className="flex items-center gap-2 sm:gap-2.5 h-10 sm:h-11 px-3 sm:px-4 rounded-[14px] border border-[#EBEBF0] bg-[#FBFBFC]">
                <span className="opacity-70 flex-shrink-0"><SearchIcon /></span>
                <input
                  type="text" placeholder="Search by School, Teacher, Submitted by name" value={search}
                  onChange={(e) => handleSearchChange(e.target.value)}
                  aria-label="Search reports"
                  className="flex-1 bg-transparent outline-none font-inter font-medium text-sm sm:text-[15px] text-[#323152] placeholder:text-[#323152] placeholder:opacity-50 leading-[150%]"
                />
              </div>
            </div>
            {/* Next to the search box; always rendered (hidden when no filter is active) so nothing shifts. */}
            <button
              type="button"
              onClick={clearFilters}
              className={`items-center justify-center gap-1.5 shrink-0 px-3 h-10 sm:h-11 rounded-[10px] border border-[#BFD9FB] bg-[#EFF6FF] font-inter font-medium text-xs sm:text-sm text-[#0171F9] whitespace-nowrap cursor-pointer outline-none hover:bg-[#DFEEFF] focus-visible:ring-2 focus-visible:ring-[#0171F9] ${filtersActive ? "inline-flex" : "hidden sm:inline-flex sm:invisible"}`}
              disabled={!filtersActive}
              tabIndex={filtersActive ? 0 : -1}
              aria-hidden={!filtersActive}
            >
              <span aria-hidden="true">×</span>
              Clear filters
            </button>
          </div>

          <div className="flex flex-row items-stretch sm:items-center gap-2 sm:gap-3 pb-3 sm:pb-4">
            <div className="relative flex-1 sm:flex-none">
              <select
                value={sentimentFilter}
                onChange={(e) => handleSentimentChange(e.target.value as "All" | Sentiment)}
                className="w-full appearance-none pl-9 sm:pl-10 pr-7 sm:pr-8 h-10 sm:h-11 rounded-[10px] border border-[rgba(178,178,178,0.20)] bg-[#FAFCFF] font-inter text-xs sm:text-sm text-transparent [&_option]:text-[#121212] [&_optgroup]:text-[#121212] cursor-pointer outline-none"
              >
                <option value="All">All</option>
                <option value="Positive">Positive</option>
                <option value="Negative">Negative</option>
                <option value="Neutral">Neutral</option>
              </select>
              <FilterValueLabel name="Sentiment" label={sentimentFilter} labels={["All","Positive","Negative","Neutral"]} />
              <span className="pointer-events-none absolute left-2.5 sm:left-3 top-1/2 -translate-y-1/2"><SentimentIcon /></span>
              <span className="pointer-events-none absolute right-2.5 sm:right-3 top-1/2 -translate-y-1/2"><ChevronDownIcon /></span>
            </div>

            <div className="relative flex-1 sm:flex-none">
              <select
                value={statusFilter}
                onChange={(e) => handleStatusChange(e.target.value)}
                className="w-full appearance-none pl-9 sm:pl-10 pr-7 sm:pr-8 h-10 sm:h-11 rounded-[10px] border border-[rgba(178,178,178,0.20)] bg-[#FAFCFF] font-inter text-xs sm:text-sm text-transparent [&_option]:text-[#121212] [&_optgroup]:text-[#121212] cursor-pointer outline-none"
              >
                <option value="All">All</option>
                <option value="Pending">Pending</option>
                <option value="Approved">Approved</option>
                <option value="Rejected">Rejected</option>
              </select>
              <FilterValueLabel name="Status" label={statusFilter} labels={["All","Pending","Approved","Rejected"]} />
              <span className="pointer-events-none absolute left-2.5 sm:left-3 top-1/2 -translate-y-1/2"><StatusFilterIcon /></span>
              <span className="pointer-events-none absolute right-2.5 sm:right-3 top-1/2 -translate-y-1/2"><ChevronDownIcon /></span>
            </div>

            <div className="relative flex-1 sm:flex-none">
              <select
                value={typeFilter}
                onChange={(e) => handleTypeChange(e.target.value as "All" | "report" | "feedback")}
                aria-label="Report type"
                className="w-full appearance-none pl-9 sm:pl-10 pr-7 sm:pr-8 h-10 sm:h-11 rounded-[10px] border border-[rgba(178,178,178,0.20)] bg-[#FAFCFF] font-inter text-xs sm:text-sm text-transparent [&_option]:text-[#121212] [&_optgroup]:text-[#121212] cursor-pointer outline-none"
              >
                <option value="All">All</option>
                <option value="report">Job ID reports</option>
                <option value="feedback">Feedback only</option>
              </select>
              <FilterValueLabel name="Type" label={typeFilter === "report" ? "Job ID reports" : typeFilter === "feedback" ? "Feedback only" : "All"} labels={["All","Job ID reports","Feedback only"]} />
              <span className="pointer-events-none absolute left-2.5 sm:left-3 top-1/2 -translate-y-1/2"><TypeFilterIcon /></span>
              <span className="pointer-events-none absolute right-2.5 sm:right-3 top-1/2 -translate-y-1/2"><ChevronDownIcon /></span>
            </div>
            <div className="w-full sm:w-auto sm:ml-auto">
              <PaginationControls
              page={currentPage}
              pageSize={itemsPerPage}
              total={total}
              onPageChange={setCurrentPage}
              onPageSizeChange={(size) => { setItemsPerPage(size); setCurrentPage(1); }}
              />
            </div>
          </div>
        </div>

        {/* Table */}
        <div className={`overflow-x-auto transition-opacity ${refreshing ? "opacity-60" : ""}`} aria-busy={refreshing}>
          <table className="w-full min-w-max">
            <thead>
              <tr className="border-y border-[#E5E7EB] bg-white">
                <th className="text-left px-2 sm:px-4 lg:px-5 py-2.5 sm:py-3.5 font-inter font-medium text-[12px] sm:text-xs text-[#6F6C70] uppercase whitespace-nowrap">ID</th>
                <th className="text-left px-2 sm:px-4 lg:px-5 py-2.5 sm:py-3.5 font-inter font-medium text-[12px] sm:text-xs text-[#6F6C70] uppercase whitespace-nowrap">Job ID</th>
                <th className="text-left px-2 sm:px-4 lg:px-5 py-2.5 sm:py-3.5 font-inter font-medium text-[12px] sm:text-xs text-[#6F6C70] uppercase whitespace-nowrap">School</th>
                <th className="text-left px-2 sm:px-4 lg:px-5 py-2.5 sm:py-3.5 font-inter font-medium text-[12px] sm:text-xs text-[#6F6C70] uppercase whitespace-nowrap">Teacher</th>
                <th className="text-left px-2 sm:px-4 lg:px-5 py-2.5 sm:py-3.5 font-inter font-medium text-[12px] sm:text-xs text-[#6F6C70] uppercase whitespace-nowrap">Sentiment Analysis</th>
                <th className="text-left px-2 sm:px-4 lg:px-5 py-2.5 sm:py-3.5 font-inter font-medium text-[12px] sm:text-xs text-[#6F6C70] uppercase whitespace-nowrap">Submitted By</th>
                <th className="text-left px-2 sm:px-4 lg:px-5 py-2.5 sm:py-3.5 font-inter font-medium text-[12px] sm:text-xs text-[#6F6C70] uppercase whitespace-nowrap">Submission Date</th>
                <th className="text-left px-2 sm:px-4 lg:px-5 py-2.5 sm:py-3.5 font-inter font-medium text-[12px] sm:text-xs text-[#6F6C70] uppercase whitespace-nowrap">Status</th>
                <th className="text-left px-2 sm:px-4 lg:px-5 py-2.5 sm:py-3.5 font-inter font-medium text-[12px] sm:text-xs text-[#6F6C70] uppercase whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody>
              {paginated.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 sm:px-6 lg:px-8 py-8 text-center font-inter text-sm text-[#6F6C70]">No reports found.</td>
                </tr>
              ) : (
                paginated.map((report: any) => {
                  const sc = getSentiment(report);
                  const isSelected = selectedReport?.id === report.id;
                  return (
                    <tr
                      key={report.id}
                      onClick={() => setSelectedReport(report)}
                      className={`border-b border-[#F2F4F7] cursor-pointer transition-colors hover:bg-[#F8FAFF] ${isSelected ? "bg-[#EFF6FF]" : ""}`}
                    >
                      <td className="px-2 sm:px-4 lg:px-5 py-2.5 sm:py-[17.5px] whitespace-nowrap">
                        <span className="font-inter font-medium text-[12px] sm:text-[13px] lg:text-sm text-[#0B77F9] opacity-80">{`RPT-${report.id}`}</span>
                      </td>
                      <td className="px-2 sm:px-4 lg:px-5 py-2.5 sm:py-[17.5px] whitespace-nowrap">
                        {report.feedback_only ? (
                          <span className="inline-flex items-center px-1.5 sm:px-2.5 py-0.5 sm:py-1 rounded-md bg-[#FFF7ED] font-inter font-medium text-[10px] sm:text-xs text-[#C2410C]">
                            {FEEDBACK_ONLY_LABEL}
                          </span>
                        ) : (
                          <span className="font-inter font-normal text-[12px] sm:text-[13px] lg:text-sm text-[#030711]">{report?.job_id || "—"}</span>
                        )}
                      </td>
                      <td className="px-2 sm:px-4 lg:px-5 py-2.5 sm:py-[17.5px] whitespace-nowrap">
                        <span className="font-inter font-normal text-[12px] sm:text-[13px] lg:text-sm text-[#030711]">{report?.school_name}</span>
                      </td>
                      <td className="px-2 sm:px-4 lg:px-5 py-2.5 sm:py-[17.5px] whitespace-nowrap">
                        <span className="font-inter font-normal text-[12px] sm:text-[13px] lg:text-sm text-[#030711]">{report.teacher_name}</span>
                      </td>
                      <td className="px-2 sm:px-4 lg:px-5 py-2.5 sm:py-[17.5px] whitespace-nowrap">
                        <span className={`inline-flex items-center px-1.5 sm:px-2.5 py-0.5 sm:py-1 rounded-md ${sc.bg} font-inter font-medium text-[10px] sm:text-xs ${sc.text}`}>
                          {sc.label}
                        </span>
                      </td>
                      <td className="px-2 sm:px-4 lg:px-5 py-2.5 sm:py-[17.5px] whitespace-nowrap">
                        <span className="font-inter font-normal text-[12px] sm:text-[13px] lg:text-sm text-[#030711]">{report.post_as == 1 ? "Anonymous" : report.your_name ? report.your_name : "NA"}</span>
                      </td>
                      <td className="px-2 sm:px-4 lg:px-5 py-2.5 sm:py-[17.5px] whitespace-nowrap">
                        <span className="font-inter font-normal text-[12px] sm:text-[13px] lg:text-sm text-[#030711]">{formatDate(report.created_at)}</span>
                      </td>
                      <td className="px-2 sm:px-4 lg:px-5 py-2.5 sm:py-[17.5px] whitespace-nowrap">
                        <span className="inline-flex items-center px-1.5 sm:px-3 py-0.5 sm:py-1 rounded-md border border-[#EFF0F2] bg-[#F6F6F6] font-inter font-normal text-[12px] sm:text-sm text-[#030711]">
                          {report.feedback_only ? FEEDBACK_ONLY_STATUS_LABEL : report.status == 1 ? "Pending" : report.status == 2 ? (isLegacyPublishingPaused(report) ? LEGACY_PUBLISHING_PAUSED_LABEL : ratingUpdateState(report as any) === "none" ? "Approved" : "Approved · Rating update needed") : "Rejected"}
                        </span>
                      </td>
                      <td className="px-2 sm:px-4 lg:px-5 py-2.5 sm:py-[17.5px] whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center gap-1 sm:gap-3">
                          {report.status === 1 && !report.feedback_only && (
                            <>
                              <button
                                onClick={(e) => handleApproveReport(report.id, e)}
                                disabled={isBusy(`approve-${report.id}`) || isLegacyReportBlocked(report)}
                              title={isLegacyReportBlocked(report) ? LEGACY_APPROVAL_PAUSED_TOOLTIP : undefined}
                                className={`${isBusy(`approve-${report.id}`) ? "" : "cursor-pointer"} p-1 sm:p-2 rounded-md bg-[#D1FAE5] hover:opacity-80 disabled:opacity-60 transition-opacity flex items-center justify-center`}
                                aria-label="Approve"
                              >
                                {isBusy(`approve-${report.id}`) ? (
                                  <div className="w-4 h-4 border-2 border-[#32A85B] border-t-transparent rounded-full animate-spin" />
                                ) : (
                                  <CheckIcon />
                                )}
                              </button>
                              <button
                                onClick={(e) => handleRejectReport(report.id, e)}
                                disabled={isBusy(`reject-${report.id}`)}
                                className={`${isBusy(`reject-${report.id}`) ? "" : "cursor-pointer"} p-1 sm:p-2 rounded-md bg-[#FEE2E2] hover:opacity-80 disabled:opacity-60 transition-opacity flex items-center justify-center`}
                                aria-label="Reject"
                              >
                                {isBusy(`reject-${report.id}`) ? (
                                  <div className="w-4 h-4 border-2 border-[#DD393D] border-t-transparent rounded-full animate-spin" />
                                ) : (
                                  <CloseIcon />
                                )}
                              </button>
                            </>
                          )}
                          {report.teacher_id === null && report.teacher_name && !report.feedback_only && (
                            <button
                              onClick={() => setLinkReport(report)}
                              className="cursor-pointer flex items-center justify-center h-8 sm:h-9 px-2 sm:px-3 rounded-md border border-[#EFF0F2] bg-[#F6F6F6] font-inter font-medium text-[11px] sm:text-[12px] text-[#030711] hover:opacity-80 transition-opacity whitespace-nowrap"
                            >
                              Link teacher
                            </button>
                          )}
                          {report.has_teacher_link_history && (
                            <button
                              onClick={() => setHistoryReport(report)}
                              className="cursor-pointer flex items-center justify-center h-8 sm:h-9 px-2 sm:px-3 rounded-md border border-[#EFF0F2] bg-white font-inter font-medium text-[11px] sm:text-[12px] text-[#030711] hover:opacity-80 transition-opacity whitespace-nowrap"
                            >
                              Teacher link
                            </button>
                          )}
                          {hasSummaryFailure(report) && (
                            <button
                              onClick={() => { setSummaryRetryError(null); setSummaryErrorId(String(report.id)); }}
                              className="cursor-pointer flex items-center justify-center h-8 sm:h-9 px-2 sm:px-3 rounded-md border border-[#FECACA] bg-[#FEF2F2] font-inter font-medium text-[11px] sm:text-[12px] text-[#991B1B] hover:opacity-80 transition-opacity whitespace-nowrap"
                            >
                              AI Summary Error
                            </button>
                          )}
                          <button
                            onClick={() => setSelectedReport(report)}
                            className="cursor-pointer flex items-center justify-center h-8 sm:h-9 px-2 sm:px-3.5 rounded-md border border-[#EFF0F2] bg-white font-inter font-normal text-[12px] sm:text-[14px] text-black opacity-80 tracking-[-0.2px] hover:opacity-100 transition-opacity"
                          >
                            View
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

        {/* Pagination */}
        <Pagination
          label="Reports pagination"
          page={currentPage}
          pageSize={itemsPerPage}
          total={total}
          onPageChange={setCurrentPage}
        />
      </div>

      {summaryReport && hasSummaryFailure(summaryReport) && (
        <AiSummaryErrorModal
          report={summaryReport}
          retrying={retryingSummaryId === String(summaryReport.id)}
          lastError={summaryRetryError}
          onRetry={handleRetrySummaries}
          onClose={() => setSummaryErrorId(null)}
        />
      )}

      {linkReport && (
        <LinkTeacherModal
          report={linkReport}
          onClose={() => setLinkReport(null)}
          onLinked={(teacherId, message) => {
            const id = String(linkReport.id);
            setPaginated((prev) =>
              prev.map((r) => (String(r.id) === id ? { ...r, teacher_id: teacherId, has_teacher_link_history: true } : r))
            );
            setLinkReport(null);
            toast.success(message);
          }}
        />
      )}

      {historyReport && (
        <TeacherLinkHistoryModal
          report={historyReport}
          onClose={() => setHistoryReport(null)}
          onCorrected={(teacherId, message) => {
            const id = String(historyReport.id);
            setPaginated((prev) => prev.map((r) => (String(r.id) === id ? { ...r, teacher_id: teacherId } : r)));
            setHistoryReport(null);
            toast.success(message);
          }}
        />
      )}

      {/* Dark backdrop overlay */}
      <div
        className={`fixed inset-0 bg-black z-40 transition-opacity duration-300 ${selectedReport ? "opacity-40 pointer-events-auto" : "opacity-0 pointer-events-none"}`}
        onClick={() => setSelectedReport(null)}
      />

      {/* Right slide-in panel */}
      <div
        className={`fixed top-0 right-0 h-full w-full sm:max-w-[556px] bg-white z-50 shadow-2xl flex flex-col transition-transform duration-300 ease-in-out ${selectedReport ? "translate-x-0" : "translate-x-full"}`}
      >
        {selectedReport && 
            <ViewReport
              selectedReport={selectedReport}
              loadingAction={
                selectedReport
                  ? isBusy(`approve-${selectedReport.id}`)
                    ? `approve-${selectedReport.id}`
                    : isBusy(`reject-${selectedReport.id}`)
                      ? `reject-${selectedReport.id}`
                      : null
                  : null
              }
              setSelectedReport={setSelectedReport}
              handleApproveReport={handleApproveReport}
              handleRejectReport={handleRejectReport}
              ReportDetails={ReportDetails}
              onRatingsCounted={(reportId, countedAt) =>
                setPaginated((prev) =>
                  prev.map((r) => (Number(r.id) === reportId ? { ...r, rating_aggregated_at: countedAt } : r))
                )
              }
            />
 
        }
      </div>
    </main>
  );
}

// useSearchParams (for ?type=feedback) needs a Suspense boundary.
export default function ReportsPage() {
  return (
    <Suspense fallback={<ReportsListSkeleton />}>
      <ReportsPageContent />
    </Suspense>
  );
}
