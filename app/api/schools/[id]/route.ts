import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { requireAdmin } from "@/lib/apiAuth";
import { parseLimitParam, parsePageParam, totalPastLastPage } from "@/lib/pagination";
import { resolveYearView, yearFields } from "@/lib/schoolYearView";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    // Admin-only: returns full report rows (incl. user_id) and skips the
    // per-school access gate the public /api/view-school endpoints enforce.
    const auth = await requireAdmin();
    if (auth.response) return auth.response;

    const { id } = await params;

    const page = parsePageParam(req.nextUrl.searchParams.get("page"));
    const limit = parseLimitParam(req.nextUrl.searchParams.get("limit"));
    const offset = (page - 1) * limit;

    // =========================
    // 1. SCHOOL DETAILS (FAST)
    // =========================
    const { data: school, error: schoolError } = await supabase
      .from("schools")
      .select("*")
      .eq("id", id)
      .single();

    if (schoolError || !school) {
      return NextResponse.json(
        { success: false, message: "School not found" },
        { status: 404 }
      );
    }

    // Set up: one school year's figures and reports (current unless ?year= says
    // otherwise; "all" = the lifetime figures).
    const view = await resolveYearView(supabase, req.nextUrl.searchParams.get("year"), "admin");
    if (!view.ok) {
      return NextResponse.json({ success: false, message: "Failed to fetch school details" }, { status: 500 });
    }
    if (view.year) {
      const { data: stats, error: statsError } = await supabase
        .from("school_year_stats")
        .select("rating_avg, rating_review_count, calculated_risk, school_yes, school_no, school_maybe, teacher_yes, teacher_no, teacher_maybe")
        .eq("school_id", id)
        .eq("school_year_id", view.year.id)
        .maybeSingle();
      if (statsError) {
        return NextResponse.json({ success: false, message: "Failed to fetch school details" }, { status: 500 });
      }
      Object.assign(school, {
        rating_avg: null,
        rating_review_count: 0,
        calculated_risk: null,
        school_yes: 0, school_no: 0, school_maybe: 0,
        teacher_yes: 0, teacher_no: 0, teacher_maybe: 0,
        ...stats,
      });
    }

    // =========================
    // 2. MONTHLY COUNTS (published version-2 reports only)
    // =========================
    // school_monthly_stats also counts legacy version-1 reports, which are shown
    // on the admin Reports listing page alone, so the months are counted live.
    const nowDate = new Date();
    const monthStart = new Date(Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth(), 1));
    const lastMonthStart = new Date(Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth() - 1, 1));
    const publishedV2 = () => {
      const query = supabase
        .from("reports")
        .select("id", { count: "exact" })
        .eq("school_id", id)
        .eq("status", 2)
        .eq("feedback_only", false)
        .not("published_at", "is", null)
        .eq("rating_version", 2);
      return view.year ? query.eq("school_year_id", view.year.id) : query;
    };

    const [thisMonthCount, lastMonthCount] = await Promise.all([
      publishedV2().gte("published_at", monthStart.toISOString()).limit(0),
      publishedV2()
        .gte("published_at", lastMonthStart.toISOString())
        .lt("published_at", monthStart.toISOString())
        .limit(0),
    ]);

    // =========================
    // 3. SAFE STATS
    // =========================
    const safeStats = {
      this_month: thisMonthCount.count || 0,
      last_month: lastMonthCount.count || 0,

      school_yes: school.school_yes || 0,
      school_no: school.school_no || 0,
      school_maybe: school.school_maybe || 0,

      teacher_yes: school.teacher_yes || 0,
      teacher_no: school.teacher_no || 0,
      teacher_maybe: school.teacher_maybe || 0,
    };

    // =========================
    // 4. REPORTS (PAGINATION ONLY)
    // =========================
    const now = new Date().toISOString();
    let reportsQuery = supabase
      .from("reports")
      .select("*", { count: "exact" })
      .eq("school_id", id)
      .eq("status", 2)
      .eq("feedback_only", false)
      .not("published_at", "is", null)
      .eq("rating_version", 2);
    if (view.year) reportsQuery = reportsQuery.eq("school_year_id", view.year.id);
    const { data: reportsData, count: totalReports0, error: reportsError } =
      await reportsQuery
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(offset, offset + limit - 1);

    // A page past the last row is not a failure: no rows, the real total.
    const pastEnd = await totalPastLastPage(reportsError, reportsQuery);
    const totalReports = pastEnd ?? totalReports0;

    if (reportsError && pastEnd === null) {
      return NextResponse.json(
        { success: false, message: reportsError.message },
        { status: 500 }
      );
    }

    // ai_summary_* failure columns are admin-only; never send them publicly.
    const reports = (reportsData || []).map(
      ({ ai_summary_school_error, ai_summary_teacher_error, ai_summary_failed_at, ...row }: any) => ({
        ...row,
        tags: row.tags || [],
      })
    );

    // =========================
    // 5. RESPONSE
    // =========================
    return NextResponse.json({
      success: true,
      ...yearFields(view),

      school: {
        ...school,
        // Published version-2 reports only (the stored counters include legacy ones).
        total_reports: totalReports || 0,
        total_reviews: totalReports || 0,
        reports_this_month: safeStats.this_month,
        reports_last_month: safeStats.last_month,

        return_to_school_yes_percentage:
          safeStats.school_yes + safeStats.school_no + safeStats.school_maybe > 0
            ? Number(
                (
                  (safeStats.school_yes * 100) /
                  (safeStats.school_yes +
                    safeStats.school_no +
                    safeStats.school_maybe)
                ).toFixed(1)
              )
            : 0,

        return_to_school_no_percentage:
          safeStats.school_yes + safeStats.school_no + safeStats.school_maybe > 0
            ? Number(
                (
                  (safeStats.school_no * 100) /
                  (safeStats.school_yes +
                    safeStats.school_no +
                    safeStats.school_maybe)
                ).toFixed(1)
              )
            : 0,

        return_to_school_maybe_percentage:
          safeStats.school_yes + safeStats.school_no + safeStats.school_maybe > 0
            ? Number(
                (
                  (safeStats.school_maybe * 100) /
                  (safeStats.school_yes +
                    safeStats.school_no +
                    safeStats.school_maybe)
                ).toFixed(1)
              )
            : 0,

        return_to_teacher_yes_percentage:
          safeStats.teacher_yes + safeStats.teacher_no + safeStats.teacher_maybe > 0
            ? Number(
                (
                  (safeStats.teacher_yes * 100) /
                  (safeStats.teacher_yes +
                    safeStats.teacher_no +
                    safeStats.teacher_maybe)
                ).toFixed(1)
              )
            : 0,

        return_to_teacher_no_percentage:
          safeStats.teacher_yes + safeStats.teacher_no + safeStats.teacher_maybe > 0
            ? Number(
                (
                  (safeStats.teacher_no * 100) /
                  (safeStats.teacher_yes +
                    safeStats.teacher_no +
                    safeStats.teacher_maybe)
                ).toFixed(1)
              )
            : 0,

        return_to_teacher_maybe_percentage:
          safeStats.teacher_yes + safeStats.teacher_no + safeStats.teacher_maybe > 0
            ? Number(
                (
                  (safeStats.teacher_maybe * 100) /
                  (safeStats.teacher_yes +
                    safeStats.teacher_no +
                    safeStats.teacher_maybe)
                ).toFixed(1)
              )
            : 0,
      },

      reports,

      pagination: {
        page,
        limit,
        total: totalReports || 0,
        totalPages: Math.ceil((totalReports || 0) / limit),
      },
    });
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        message: "Failed to fetch school details",
      },
      { status: 500 }
    );
  }
}
