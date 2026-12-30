// A teacher's schools, year by year: recorded memberships (teacher_school_years)
// plus the schools of published reviews, so a review for a year before records
// began still shows where it was. Only the years passed in are read, which is
// how a signed-out visitor gets the current year alone.

import type { SchoolYearRecord } from "@/lib/schoolYearRecords";

export interface TeacherHistoryYear {
  start_year: number;
  label: string;
  is_current: boolean;
  rating_avg: number | string | null;
  rating_review_count: number;
  schools: { id: number; school_name: string; reviews: number }[];
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = { from: (table: string) => any };

export async function getTeacherHistory(
  db: Db,
  teacherId: string | number,
  years: SchoolYearRecord[]
): Promise<TeacherHistoryYear[] | null> {
  if (years.length === 0) return [];
  const yearIds = years.map((y) => y.id);

  const [memberships, reports, stats] = await Promise.all([
    db.from("teacher_school_years").select("school_id, school_year_id").eq("teacher_id", teacherId).in("school_year_id", yearIds),
    db
      .from("reports")
      .select("school_id, school_year_id")
      .eq("teacher_id", teacherId)
      .eq("status", 2)
      .eq("feedback_only", false)
      .not("published_at", "is", null)
      .eq("rating_version", 2)
      .in("school_year_id", yearIds),
    db.from("teacher_year_stats").select("school_year_id, rating_avg, rating_review_count").eq("teacher_id", teacherId).in("school_year_id", yearIds),
  ]);
  if (memberships.error || reports.error || stats.error) return null;

  type Row = { school_id: number; school_year_id: number };
  const rows = [...(memberships.data ?? []), ...(reports.data ?? [])] as Row[];
  const schoolIds = [...new Set(rows.map((r) => Number(r.school_id)).filter(Boolean))];

  const names = new Map<number, string>();
  if (schoolIds.length > 0) {
    const { data, error } = await db.from("schools").select("id, school_name").in("id", schoolIds);
    if (error) return null;
    for (const s of data ?? []) names.set(Number(s.id), s.school_name);
  }

  return [...years]
    .sort((a, b) => b.start_year - a.start_year)
    .map((year) => {
      const reviews = new Map<number, number>();
      for (const r of (memberships.data ?? []) as Row[]) {
        if (r.school_year_id === year.id) reviews.set(Number(r.school_id), 0);
      }
      for (const r of (reports.data ?? []) as Row[]) {
        if (r.school_year_id === year.id && r.school_id) {
          reviews.set(Number(r.school_id), (reviews.get(Number(r.school_id)) ?? 0) + 1);
        }
      }
      const stat = (stats.data ?? []).find((s: Row) => s.school_year_id === year.id);
      return {
        start_year: year.start_year,
        label: year.label,
        is_current: year.is_current,
        rating_avg: stat?.rating_avg ?? null,
        rating_review_count: Number(stat?.rating_review_count ?? 0),
        schools: [...reviews].map(([id, count]) => ({ id, school_name: names.get(id) ?? "Unknown school", reviews: count })),
      };
    })
    .filter((y) => y.is_current || y.schools.length > 0);
}
