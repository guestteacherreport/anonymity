import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { getCurrentSession, hasSchoolReportAccess } from "@/lib/schoolAccess";
import { parseLimitParam, parsePageParam, totalPastLastPage } from "@/lib/pagination";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;

    // =========================
    // ACCESS CONTROL
    // =========================
    // Teacher reports are a subset of their school's reports, so access is
    // governed by the same school-level grant used on the school detail page.
    const { data: teacher, error: teacherError } = await supabase
      .from("teachers")
      .select("school_id")
      .eq("id", id)
      .maybeSingle();

    if (teacherError || !teacher) {
      return NextResponse.json(
        { success: false, message: "Teacher not found" },
        { status: 404 }
      );
    }

    const session = await getCurrentSession();
    const role = session?.user?.role;
    const userId = session?.user?.id;

    const allowed = await hasSchoolReportAccess(role, userId, String(teacher.school_id));

    if (!allowed) {
      return NextResponse.json(
        {
          success: false,
          code: "ACCESS_REQUIRED",
          message: session
            ? "You do not have approved access to this teacher's school reports."
            : "You must be logged in with approved access to view detailed reports.",
        },
        { status: 403 }
      );
    }

    const page = parsePageParam(req.nextUrl.searchParams.get("page"));
    const limit = parseLimitParam(req.nextUrl.searchParams.get("limit"));

    const status =
      req.nextUrl.searchParams.get("status") || "All";

    const offset = (page - 1) * limit;

    // Explicit column list (rather than "*") so internal-only fields like
    // user_id never ride along in this guest-teacher-facing response, even
    // though the UI doesn't currently render them.
    let reportsQuery = supabase
      .from("reports")
      .select(
        "id, your_name, teacher_id, teacher_name, created_at, AI_sentiment, feedback, tags, classroom_behavior, lesson_preparedness, staff_friendliness, school_cleanliness, support_level, rating_version, rating_classroom_behavior, rating_lesson_preparedness, rating_classroom_management, rating_classroom_tidiness, rating_student_engagement, rating_staff_friendliness, rating_school_cleanliness, rating_support_level, rating_school_leadership, rating_welcoming_school_environment, rating_teacher_average, rating_school_average, return_to_school, return_to_teacher, teacher_comment, school_comment",
        { count: "exact" }
      )
      .eq("status", 2)
      .eq("feedback_only", false)
      .not("published_at", "is", null)
      .eq("rating_version", 2)

      .eq("teacher_id", id);

    if (
      status === "Positive"
    ) {
      reportsQuery = reportsQuery.eq("return_to_teacher", 1);
    }
    else if (
      status === "Neutral"
    ) {
      reportsQuery = reportsQuery.eq("return_to_teacher", 3);
    }
    else if (
      status === "Negative"
    ) {
      reportsQuery = reportsQuery.eq("return_to_teacher", 2);
    }

    const {
      data: reportsData,
      count: totalReports,
      error: reportsError,
    } = await reportsQuery
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(offset, offset + limit - 1);

    if (reportsError) {
      const pastEnd = await totalPastLastPage(reportsError, reportsQuery);
      if (pastEnd !== null) {
        return NextResponse.json({
          success: true,
          reports: [],
          pagination: { page, limit, total: pastEnd, totalPages: Math.ceil(pastEnd / limit) },
        });
      }
      return NextResponse.json(
        {
          success: false,
          message: reportsError.message,
        },
        { status: 500 }
      );
    }

    const reports = (reportsData || []).map((row: any) => ({
      ...row,
      tags: row.tags || [],
    }));

    return NextResponse.json({
      success: true,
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
        message: "Failed to fetch reports",
      },
      { status: 500 }
    );
  }
}
