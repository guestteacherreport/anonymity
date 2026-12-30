"use client";

import Link from "next/link";
import type { TeacherHistoryYear } from "@/lib/teacherHistory";

// Every school a teacher has been at, year by year.
export default function TeacherHistory({
  history,
  schoolHref,
}: {
  history: TeacherHistoryYear[];
  schoolHref: (id: number) => string;
}) {
  if (history.length === 0) return null;
  return (
    <section aria-labelledby="history-title" className="bg-white rounded-xl shadow-[0_4px_6px_-1px_rgba(0,0,0,0.10)] p-4 sm:p-6 mb-6 sm:mb-10">
      <h2 id="history-title" className="font-[Outfit] text-xl font-semibold text-[#121212] mb-3">
        Schools by year
      </h2>
      <ul className="divide-y divide-black/5">
        {history.map((year) => (
          <li key={year.start_year} className="flex flex-col sm:flex-row sm:items-start gap-1 sm:gap-6 py-3 font-inter text-sm">
            <span className="w-32 shrink-0 font-semibold text-[#121212]">
              {year.label}
              {year.is_current ? " (current)" : ""}
            </span>
            <span className="flex-1 text-[#414141]">
              {year.schools.length === 0 ? (
                "No school recorded"
              ) : (
                <span className="flex flex-col gap-1">
                  {year.schools.map((school) => (
                    <span key={school.id}>
                      <Link href={schoolHref(school.id)} className="text-[#0171F9] hover:underline">
                        {school.school_name}
                      </Link>
                      {` · ${school.reviews} review${school.reviews === 1 ? "" : "s"}`}
                    </span>
                  ))}
                </span>
              )}
            </span>
            <span className="text-[#6B7280]">
              {year.rating_review_count > 0 ? `Rating ${Number(Number(year.rating_avg).toFixed(1))}/5` : "No rating"}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
