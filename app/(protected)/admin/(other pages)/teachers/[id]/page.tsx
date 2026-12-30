"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import YearSelect, { type SchoolYearOption } from "@/app/components/YearSelect";
import TeacherHistory from "@/app/components/TeacherHistory";
import CorrectSchool from "./CorrectSchool";
import TeacherReviews from "./TeacherReviews";
import type { TeacherHistoryYear } from "@/lib/teacherHistory";

// One teacher for an admin: statistics and reviews for a school year, and the
// schools they have been at. Editing and transfers stay on the list; the one
// change made here is correcting a school entered by mistake.
// Uses the same endpoints as the public teacher page, which give admins every year.

interface Profile {
  teacher: {
    name: string;
    schools?: { school_name: string } | null;
    school_id: number | null;
    rating_avg: number | string | null;
    rating_review_count: number | null;
    total_reports: number;
    return_to_teacher_yes_percentage: number;
    return_to_teacher_maybe_percentage: number;
    return_to_teacher_no_percentage: number;
  };
  school_years: SchoolYearOption[];
  selected_year: string;
  history: TeacherHistoryYear[];
}

async function call(url: string, signal: AbortSignal) {
  const response = await fetch(url, { cache: "no-store", signal });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.success) throw new Error(data.message || "Failed to fetch teacher");
  return data;
}

export default function AdminTeacherPage() {
  const teacherId = (useParams()?.id ?? "") as string;
  const [year, setYear] = useState("");
  const [switchingYear, setSwitchingYear] = useState(false);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0); // bumped after a correction

  useEffect(() => {
    const controller = new AbortController();
    const query = year ? `year=${year}` : "";
    call(`/api/view-teacher/${teacherId}?${query}`, controller.signal)
      .then((p) => {
        setProfile(p);
        setError(null);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "Failed to fetch teacher");
      })
      .finally(() => {
        if (!controller.signal.aborted) setSwitchingYear(false);
      });
    return () => controller.abort();
  }, [teacherId, year, version]);

  const teacher = profile?.teacher;

  return (
    <main className="flex-1 overflow-y-auto p-6 lg:p-8 bg-[#F3F4F7]">
      <Link href="/admin/teachers" className="font-inter text-sm font-medium text-[#0171F9]">← Teachers</Link>
      {error ? (
        <p role="alert" className="mt-6 font-inter text-sm text-[#E53E3E]">{error}</p>
      ) : !profile || !teacher ? (
        <p role="status" className="mt-6 font-inter text-sm text-[#6B7280]">Loading teacher...</p>
      ) : (
        <>
          <div className="mt-4 mb-4 flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="font-outfit text-2xl sm:text-3xl font-semibold text-[#121212]">{teacher.name}</h1>
              <p className="font-inter text-sm text-[#6B7280]">
                Now at{" "}
                {teacher.school_id ? (
                  <Link href={`/admin/schools/${teacher.school_id}`} className="text-[#0171F9]">{teacher.schools?.school_name}</Link>
                ) : (
                  "no school"
                )}
              </p>
            </div>
            <YearSelect
              years={profile.school_years}
              selected={year || profile.selected_year}
              loading={switchingYear}
              canViewPast
              onChange={(value) => {
                setYear(value);
                setSwitchingYear(true);
              }}
            />
          </div>

          <dl className="mb-6 grid gap-4 rounded-xl bg-white p-5 sm:grid-cols-3 font-inter">
            <div>
              <dt className="text-sm text-[#6B7280]">Rating</dt>
              <dd className="text-lg font-semibold text-[#121212]">
                {teacher.rating_review_count ? `${Number(Number(teacher.rating_avg).toFixed(1))}/5 (${teacher.rating_review_count})` : "N/A"}
              </dd>
            </div>
            <div>
              <dt className="text-sm text-[#6B7280]">Published reports</dt>
              <dd className="text-lg font-semibold text-[#121212]">{teacher.total_reports}</dd>
            </div>
            <div>
              <dt className="text-sm text-[#6B7280]">Would return: yes / maybe / no</dt>
              <dd className="text-lg font-semibold text-[#121212]">
                {teacher.return_to_teacher_yes_percentage}% / {teacher.return_to_teacher_maybe_percentage}% / {teacher.return_to_teacher_no_percentage}%
              </dd>
            </div>
          </dl>

          <TeacherHistory history={profile.history} schoolHref={(id) => `/admin/schools/${id}`} />

          {profile.school_years.length > 0 && teacher.school_id != null && (
            <CorrectSchool
              teacherId={teacherId}
              currentSchoolId={teacher.school_id}
              currentSchoolName={teacher.schools?.school_name ?? "The current school"}
              onCorrected={() => setVersion((v) => v + 1)}
            />
          )}

          <TeacherReviews key={`${year}-${version}`} teacherId={teacherId} year={year} />
        </>
      )}
    </main>
  );
}
