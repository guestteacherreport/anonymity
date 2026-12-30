import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { requireAdmin } from "@/lib/apiAuth";
import { parsePageParam } from "@/lib/pagination";
import { listSchoolYears } from "@/lib/schoolYearRecords";

const PAGE_SIZE = 20;

// Who was at this school in one school year (?year=2025), from the recorded
// memberships, with each teacher's figures for that year. Read-only. The figures
// cover every school the teacher was reviewed at that year.
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const failed = () => NextResponse.json({ success: false, message: "Failed to fetch teachers" }, { status: 500 });
  try {
    const auth = await requireAdmin();
    if (auth.response) return auth.response;

    const schoolId = Number((await params).id);
    if (!Number.isInteger(schoolId) || schoolId <= 0) {
      return NextResponse.json({ success: false, message: "Invalid school id" }, { status: 400 });
    }

    const years = await listSchoolYears(supabase);
    if (!years.ok) return failed();
    const year = years.value.find((y) => String(y.start_year) === req.nextUrl.searchParams.get("year"));
    if (!year) return NextResponse.json({ success: false, message: "Unknown school year" }, { status: 400 });

    const page = parsePageParam(req.nextUrl.searchParams.get("page"));
    const { data, error, count } = await supabase
      .from("teacher_school_years")
      .select("teacher_id, ended_at, teachers(name, status)", { count: "exact" })
      .eq("school_id", schoolId)
      .eq("school_year_id", year.id)
      .order("teacher_id", { ascending: true })
      .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);
    if (error) return failed();

    const rows = (data ?? []) as unknown as { teacher_id: number; ended_at: string | null; teachers: { name: string; status?: number | string | null } | null }[];
    const stats = rows.length
      ? await supabase
          .from("teacher_year_stats")
          .select("teacher_id, rating_avg, rating_review_count, risk")
          .eq("school_year_id", year.id)
          .in("teacher_id", rows.map((r) => r.teacher_id))
      : { data: [], error: null };
    if (stats.error) return failed();

    return NextResponse.json({
      success: true,
      teachers: rows.map((r) => {
        const s = (stats.data ?? []).find((x) => Number(x.teacher_id) === Number(r.teacher_id));
        return {
          id: r.teacher_id,
          name: r.teachers?.name ?? "",
          // Active / inactive as it is now; it is not recorded per year.
          ...(r.teachers?.status != null ? { status: r.teachers.status } : {}),
          moved_away: r.ended_at !== null,
          rating_avg: s?.rating_avg ?? null,
          rating_review_count: s?.rating_review_count ?? 0,
          risk: s?.risk ?? null,
        };
      }),
      pagination: { page, total: count ?? 0, totalPages: Math.ceil((count ?? 0) / PAGE_SIZE) },
    });
  } catch (error) {
    console.error("Admin school roster failure:", error);
    return failed();
  }
}
