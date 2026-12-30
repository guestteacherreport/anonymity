import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { resolveYearView, yearFields } from "@/lib/schoolYearView";
import { getCurrentSession } from "@/lib/schoolAccess";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    // =========================
    // 1. SCHOOL DETAILS (FAST)
    // =========================
    const { data: school, error: schoolError } = await supabase
      .from("schools")
      // Explicit columns (not "*"): public endpoint. School profile and the Submit
      // Report prefill need name, location, grade levels, association / district,
      // the aggregate rating fields, report counters and the yes / no / maybe
      // counters behind the percentages computed below (not sent back).
      .select(
        "id, school_name, city, state, grade_level, school_association, school_district_name, total_reports, total_reviews, rating_avg, rating_review_count, positive_reports, neutral_reports, negative_reports, school_yes, school_no, school_maybe, teacher_yes, teacher_no, teacher_maybe"
      )
      .eq("id", id)
      .single();

    if (schoolError || !school) {
      return NextResponse.json(
        { success: false, message: "School not found" },
        { status: 404 }
      );
    }


    // Set up: one school year's figures (current unless ?year= says otherwise;
    // "all" = the lifetime figures; signed-out visitors: current year only). Counted ratings for a year are kept in
    // school_year_stats; no row means a clean year.
    const session = await getCurrentSession();
    const view = await resolveYearView(supabase, req.nextUrl.searchParams.get("year"), session?.user?.role);
    if (!view.ok) {
      return NextResponse.json(
        { success: false, message: "Failed to fetch school details" },
        { status: 500 }
      );
    }
    if (view.year) {
      const { data: stats, error: statsError } = await supabase
        .from("school_year_stats")
        .select("rating_avg, rating_review_count, school_yes, school_no, school_maybe, teacher_yes, teacher_no, teacher_maybe")
        .eq("school_id", id)
        .eq("school_year_id", view.year.id)
        .maybeSingle();
      if (statsError) {
        return NextResponse.json(
          { success: false, message: "Failed to fetch school details" },
          { status: 500 }
        );
      }
      Object.assign(school, {
        rating_avg: null,
        rating_review_count: 0,
        school_yes: 0, school_no: 0, school_maybe: 0,
        teacher_yes: 0, teacher_no: 0, teacher_maybe: 0,
        ...stats,
      });
    }

    // =========================
    // 3. SAFE STATS
    // =========================
    const safeStats = {


      school_yes: school.school_yes || 0,
      school_no: school.school_no || 0,
      school_maybe: school.school_maybe || 0,

      teacher_yes: school.teacher_yes || 0,
      teacher_no: school.teacher_no || 0,
      teacher_maybe: school.teacher_maybe || 0,
    };


    // Report counts are live and version-2 only (published, approved, not
    // feedback-only). Legacy version-1 reports are shown on the admin Reports
    // listing page alone, so the stored school counters (which include them) are
    // not used for these numbers.
    const v2Published = () => {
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

    const [total, positive, neutral, negative] = await Promise.all([
      v2Published().limit(0),
      v2Published().eq("AI_sentiment", "Positive").limit(0),
      v2Published().eq("AI_sentiment", "Neutral").limit(0),
      v2Published().eq("AI_sentiment", "Negative").limit(0),
    ]);

    const failed = [total, positive, neutral, negative].find((r) => r.error);
    if (failed?.error) {
      return NextResponse.json(
        { success: false, message: failed.error.message },
        { status: 500 }
      );
    }

    // The raw yes / no / maybe counters are only needed for the percentages below.
    const {
      /* eslint-disable @typescript-eslint/no-unused-vars */
      school_yes: _sy, school_no: _sn, school_maybe: _sm,
      teacher_yes: _ty, teacher_no: _tn, teacher_maybe: _tm,
      /* eslint-enable @typescript-eslint/no-unused-vars */
      ...publicSchool
    } = school;

    // =========================
    // 5. RESPONSE
    // =========================
    return NextResponse.json({
      success: true,

      // Empty until school years are set up: there is nothing to choose.
      ...yearFields(view),

      school: {
        ...publicSchool,
        total_reports: total.count || 0,
        total_reviews: total.count || 0,
        positive_reports: positive.count || 0,
        neutral_reports: neutral.count || 0,
        negative_reports: negative.count || 0,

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