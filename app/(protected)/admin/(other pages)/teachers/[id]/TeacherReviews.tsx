"use client";

import { useEffect, useState } from "react";
import ViewReport from "@/app/components/ViewReport";
import Pagination from "@/app/components/Pagination";
import { formatDate, getSentiment } from "@/lib/function";
import { RatingBar, ScoreCircle, StarRating } from "@/lib/icons";
import { getRatingGroups, ratingUpdateState } from "@/lib/reviewQuestions";
import { DEFAULT_PAGE_SIZE } from "@/lib/pagination";
import type { Report } from "@/lib/types";

// One teacher's published reviews for a school year, laid out like the Reports
// list: a table with a View button that opens the same side panel. Only
// published reviews are listed, so there is nothing to approve or reject here.

const TH = "text-left px-2 sm:px-4 lg:px-5 py-2.5 sm:py-3.5 font-inter font-medium text-[12px] sm:text-xs text-[#6F6C70] uppercase whitespace-nowrap";
const TD = "px-2 sm:px-4 lg:px-5 py-2.5 sm:py-[17.5px] whitespace-nowrap";
const TEXT = "font-inter font-normal text-[12px] sm:text-[13px] lg:text-sm text-[#030711]";
const COLUMNS = ["ID", "Job ID", "School", "Teacher", "Rating", "Sentiment Analysis", "Submitted By", "Submission Date", "Status", "Actions"];

const noAction = () => {};

export default function TeacherReviews({ teacherId, year }: { teacherId: string; year: string }) {
  const [page, setPage] = useState(1);
  const [version, setVersion] = useState(0); // bumped after a rating retry
  const [result, setResult] = useState<{ page: number; rows: Report[]; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Report | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ teacherId, published: "1", page: String(page), limit: String(DEFAULT_PAGE_SIZE) });
    if (year) params.set("year", year);
    fetch(`/api/reports?${params}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Failed to fetch reviews");
        const data = await response.json();
        setResult({ page, rows: data.data || [], total: data.total || 0 });
        setError(null);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "Failed to fetch reviews");
      });
    return () => controller.abort();
  }, [teacherId, year, page, version]);

  const ReportDetails = () => {
    const groups = getRatingGroups(selected as never);
    if (!groups) return null;
    const sections = [
      { title: "Teacher Rating", average: groups.teacherAverage ?? 0, items: groups.teacher },
      { title: "School Rating", average: groups.schoolAverage ?? 0, items: groups.school },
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
  };

  const loading = !error && result?.page !== page;

  return (
    <section className="rounded-lg bg-white overflow-hidden" aria-labelledby="reviews-title">
      <h2 id="reviews-title" className="px-5 py-4 font-outfit text-xl font-semibold text-[#121212]">Reviews</h2>
      {error ? (
        <p role="alert" className="px-5 pb-6 font-inter text-sm text-[#E53E3E]">{error}</p>
      ) : !result ? (
        <p role="status" className="px-5 pb-6 font-inter text-sm text-[#6B7280]">Loading reviews...</p>
      ) : (
        <>
          <div className={`overflow-x-auto transition-opacity ${loading ? "opacity-60" : ""}`} aria-busy={loading}>
            <table className="w-full min-w-max">
              <thead>
                <tr className="border-y border-[#E5E7EB] bg-white">
                  {COLUMNS.map((column) => (
                    <th key={column} className={column === "Actions" ? `${TH} sticky right-0 bg-white` : TH}>{column}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {result.rows.length === 0 ? (
                  <tr>
                    <td colSpan={COLUMNS.length} className="px-4 py-8 text-center font-inter text-sm text-[#6F6C70]">No reviews for this year.</td>
                  </tr>
                ) : (
                  result.rows.map((report) => {
                    const sentiment = getSentiment(report);
                    return (
                      <tr
                        key={report.id}
                        onClick={() => setSelected(report)}
                        className={`border-b border-[#F2F4F7] cursor-pointer transition-colors hover:bg-[#F8FAFF] ${selected?.id === report.id ? "bg-[#EFF6FF]" : ""}`}
                      >
                        <td className={TD}>
                          <span className="font-inter font-medium text-[12px] sm:text-[13px] lg:text-sm text-[#0B77F9] opacity-80">{`RPT-${report.id}`}</span>
                        </td>
                        <td className={TD}><span className={TEXT}>{report.job_id || "—"}</span></td>
                        <td className={TD}><span className={TEXT}>{report.school_name}</span></td>
                        <td className={TD}><span className={TEXT}>{report.teacher_name}</span></td>
                        <td className={TD}>
                          <span className={`${TEXT} font-semibold`}>
                            {report.rating_teacher_average == null ? "—" : `${Number(Number(report.rating_teacher_average).toFixed(1))}/5`}
                          </span>
                        </td>
                        <td className={TD}>
                          <span className={`inline-flex items-center px-1.5 sm:px-2.5 py-0.5 sm:py-1 rounded-md ${sentiment.bg} font-inter font-medium text-[10px] sm:text-xs ${sentiment.text}`}>
                            {sentiment.label}
                          </span>
                        </td>
                        <td className={TD}><span className={TEXT}>{report.post_as == 1 ? "Anonymous" : report.your_name || "NA"}</span></td>
                        <td className={TD}><span className={TEXT}>{formatDate(report.created_at)}</span></td>
                        <td className={TD}>
                          <span className="inline-flex items-center px-1.5 sm:px-3 py-0.5 sm:py-1 rounded-md border border-[#EFF0F2] bg-[#F6F6F6] font-inter font-normal text-[12px] sm:text-sm text-[#030711]">
                            {ratingUpdateState(report as never) === "none" ? "Approved" : "Approved · Rating update needed"}
                          </span>
                        </td>
                        <td className={`${TD} sticky right-0 bg-white`}>
                          <button
                            type="button"
                            onClick={() => setSelected(report)}
                            className="cursor-pointer flex items-center justify-center h-8 sm:h-9 px-2 sm:px-3.5 rounded-md border border-[#EFF0F2] bg-white font-inter font-normal text-[12px] sm:text-[14px] text-black opacity-80 hover:opacity-100 transition-opacity"
                          >
                            View
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          <Pagination label="Reviews pagination" page={page} pageSize={DEFAULT_PAGE_SIZE} total={result.total} onPageChange={setPage} />
        </>
      )}

      {/* Dark backdrop and right slide-in panel, as on the Reports page */}
      <div
        className={`fixed inset-0 bg-black z-40 transition-opacity duration-300 ${selected ? "opacity-40 pointer-events-auto" : "opacity-0 pointer-events-none"}`}
        onClick={() => setSelected(null)}
      />
      <div
        className={`fixed top-0 right-0 h-full w-full sm:max-w-[556px] bg-white z-50 shadow-2xl flex flex-col transition-transform duration-300 ease-in-out ${selected ? "translate-x-0" : "translate-x-full"}`}
      >
        {selected && (
          <ViewReport
            selectedReport={selected}
            loadingAction={null}
            setSelectedReport={setSelected}
            handleApproveReport={noAction}
            handleRejectReport={noAction}
            ReportDetails={ReportDetails}
            onRatingsCounted={() => setVersion((v) => v + 1)}
          />
        )}
      </div>
    </section>
  );
}
