"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import Pagination from "@/app/components/Pagination";
import type { SchoolYearOption } from "@/app/components/YearSelect";
import { formatAggregateRating } from "@/lib/reviewQuestions";

interface RosterTeacher {
  id: number;
  name: string;
  moved_away: boolean;
  rating_avg: number | string | null;
  rating_review_count: number;
  risk: string | null;
  status?: number | string;
}

const PAGE_SIZE = 20; // the roster API's page size
const TH = "text-left px-2 sm:px-5 py-2.5 sm:py-3.5 font-inter font-medium text-[12px] sm:text-sm text-[#6F6C70] uppercase tracking-wide";
const TD = "px-2 sm:px-5 py-3 sm:py-[17.5px] whitespace-nowrap";
const TEXT = "font-inter font-normal text-[12px] sm:text-[13px] text-[#030711]";
const BADGE = "inline-flex items-center justify-center px-2 sm:px-2.5 py-1 rounded-md font-inter font-medium text-[10px] sm:text-xs";
const RISK: Record<string, string> = {
  High: "bg-[#FFECEC] text-[#E53E3E]",
  Medium: "bg-[#FFF4E0] text-[#FFA600]",
  Low: "bg-[#E6FBF0] text-[#22A45D]",
};

// Read-only list of who was at this school in a year other than the current one.
// Remounted per year (key), so its state never carries over.
export default function YearRoster({ schoolId, year }: { schoolId: string; year: SchoolYearOption }) {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ page: number; teachers: RosterTeacher[]; totalPages: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/admin/schools/${schoolId}/roster?year=${year.start_year}&page=${page}`, { signal: controller.signal })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok || !body.success) throw new Error(body.message || "Failed to fetch teachers");
        setData({ page, teachers: body.teachers, totalPages: body.pagination.totalPages, total: body.pagination.total });
        setError(null);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "Failed to fetch teachers");
      });
    return () => controller.abort();
  }, [schoolId, year.start_year, page]);

  const loading = !error && data?.page !== page;

  return (
    <section className="bg-white rounded-lg overflow-hidden" aria-label={`Teachers in ${year.label}`}>
      <div className="px-4 sm:px-6 py-4">
        <h3 className="font-outfit font-medium text-lg sm:text-2xl text-[#121212]">Teachers in {year.label}</h3>
        <p className="font-inter text-sm text-[#6B7280]">
          Ratings are each teacher&apos;s for that year, across every school they were reviewed at.
        </p>
      </div>
      {error ? (
        <p role="alert" className="px-6 py-8 text-center text-[#E02C2C]">{error}</p>
      ) : loading ? (
        <p role="status" className="px-6 py-8 text-center text-[#6F6C70]">Loading teachers...</p>
      ) : data!.teachers.length === 0 ? (
        <p className="px-6 py-8 text-center text-[#6F6C70]">No teachers recorded for this school in {year.label}.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-max">
            <thead>
              <tr className="border-y border-[#E5E7EB] bg-white">
                {["Teacher", "Rating Reviews", "Avg Rating", "Risk", "Status"].map((column) => (
                  <th key={column} className={TH}>{column}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data!.teachers.map((t) => (
                <tr key={t.id} className="border-b border-[#F2F4F7] hover:bg-[#F8FAFF] transition-colors">
                  <td className={TD}>
                    <Link href={`/admin/teachers/${t.id}`} className={`${TEXT} hover:text-[#0171F9] hover:underline`}>{t.name}</Link>
                    {t.moved_away && <span className="ml-2 font-inter text-[11px] text-[#6B7280]">Moved during the year</span>}
                  </td>
                  <td className={TD}><span className={TEXT}>{t.rating_review_count || 0}</span></td>
                  <td className={TD}>
                    <span className={TEXT}>
                      {t.rating_review_count > 0 ? <>{formatAggregateRating(t.rating_avg)}<span className="text-[#9CA3AF]">/5</span></> : "N/A"}
                    </span>
                  </td>
                  <td className={TD}>
                    <span className={`${BADGE} ${(t.risk && RISK[t.risk]) || "bg-[#F6F6F6] text-[#030711]"}`}>{t.risk ?? "Not sure"}</span>
                  </td>
                  <td className={TD}>
                    <span className="inline-flex items-center px-2 sm:px-2.5 py-1 rounded-md border border-[#EFF0F2] bg-[#F6F6F6] font-inter font-normal text-[11px] sm:text-xs text-[#030711]">
                      {t.status == null ? "—" : String(t.status) === "1" ? "Active" : "Inactive"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && data.total > 0 && (
        <Pagination label="Teachers pagination" page={page} pageSize={PAGE_SIZE} total={data.total} onPageChange={setPage} />
      )}
    </section>
  );
}
