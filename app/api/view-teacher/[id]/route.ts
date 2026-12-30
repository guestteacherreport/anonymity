import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { resolveYearView, yearFields } from "@/lib/schoolYearView";
import { getTeacherHistory } from "@/lib/teacherHistory";
import { getCurrentSession } from "@/lib/schoolAccess";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;

    const { data: teacher, error: teacherError } = await supabase
      .from("teachers")
      // Explicit columns (not "*"): public endpoint. The profile page needs the
      // name, school, location, the aggregate rating fields and the yes / no /
      // maybe counters behind the percentages computed below; the counters
      // themselves are not sent back. `subject` is not selected: no code or
      // migration in this repository confirms a teachers.subject column, and
      // selecting a missing column fails the whole request with a 500
      // (tests/browse-teachers-columns.test.mjs). The page already renders the
      // subject only when the field is present.
      .select(
        "id, name, school_id, city, state, total_reports, rating_avg, rating_review_count, teacher_yes, teacher_no, teacher_maybe, schools(school_name)"
      )
      .eq("id", id)
      .single();

    if (teacherError || !teacher) {
      return NextResponse.json(
        { success: false, message: "Teacher not found" },
        { status: 404 }
      );
    }

    // Set up: one school year's figures (current unless ?year= says otherwise;
    // "all" = the lifetime figures; signed-out visitors: current year only).
    const session = await getCurrentSession();
    const view = await resolveYearView(supabase, req.nextUrl.searchParams.get("year"), session?.user?.role);
    const failure = () =>
      NextResponse.json({ success: false, message: "Failed to fetch teacher details" }, { status: 500 });
    if (!view.ok) return failure();
    if (view.year) {
      const { data: stats, error: statsError } = await supabase
        .from("teacher_year_stats")
        .select("rating_avg, rating_review_count, teacher_yes, teacher_no, teacher_maybe")
        .eq("teacher_id", id)
        .eq("school_year_id", view.year.id)
        .maybeSingle();
      if (statsError) return failure();
      // No row: a clean year.
      Object.assign(teacher, {
        rating_avg: null,
        rating_review_count: 0,
        teacher_yes: 0,
        teacher_no: 0,
        teacher_maybe: 0,
        ...stats,
      });
    }

    // A past (or later) year: the school for THAT year, by the same rule Browse
    // Teachers lists the teacher under (view teachers_by_year); null = none that
    // year. school_id and schools stay the current school, because report access
    // and "Request Access" go by it.
    let yearSchool: { id: number; school_name: string } | null | undefined;
    if (view.year && !view.year.is_current) {
      const { data: row, error: rowError } = await supabase
        .from("teachers_by_year")
        .select("school_id, school_name")
        .eq("id", id)
        .eq("school_year_id", view.year.id)
        .maybeSingle();
      if (rowError) return failure();
      yearSchool = row?.school_id ? { id: row.school_id, school_name: row.school_name } : null;
    }

    // Every year this visitor may see, so the page can list the schools.
    const history = await getTeacherHistory(supabase, id, view.years);
    if (history === null) return failure();

    // General info only - counts, not report content. Detailed report
    // content is only served (and access-controlled) via the separate
    // /reports endpoint, mirroring the school detail page.
    const published = () => {
      const query = supabase
        .from("reports")
        .select("*", { count: "exact" })
        .eq("teacher_id", id)
        .eq("status", 2)
        .eq("feedback_only", false)
        .not("published_at", "is", null)
        .eq("rating_version", 2);
      return view.year ? query.eq("school_year_id", view.year.id) : query;
    };

    const { count: totalReports, error: reportsError } = await published().limit(0);

    if (reportsError) {
      return NextResponse.json(
        { success: false, message: reportsError.message },
        { status: 500 }
      );
    }

    const [
      { count: yesCount },
      { count: noCount },
      { count: maybeCount },
    ] = await Promise.all([
      published().eq("return_to_teacher", 1).limit(0),
      published().eq("return_to_teacher", 2).limit(0),
      published().eq("return_to_teacher", 3).limit(0),
    ]);

    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { teacher_yes, teacher_no, teacher_maybe, ...publicTeacher } = teacher;

    return NextResponse.json({
      success: true,
      ...yearFields(view),
      history,
      teacher: {
        ...publicTeacher,
        // Only when another year than the current one is shown.
        ...(yearSchool !== undefined && { year_school: yearSchool }),
        // "Total Reports" counts published version-2 reports only; version-1
        // (legacy) reports are shown on the admin Reports listing page alone.
        // Live count, not the stored teachers.total_reports (which includes V1).
        total_reports: totalReports || 0,
        total_reviews: totalReports || 0,
        return_to_teacher_yes_percentage:
          teacher_yes + teacher_no + teacher_maybe > 0
            ? Number(
              (
                (teacher_yes * 100) /
                (teacher_yes +
                  teacher_no +
                  teacher_maybe)
              ).toFixed(1)
            )
            : 0,

        return_to_teacher_no_percentage:
          teacher_yes + teacher_no + teacher_maybe > 0
            ? Number(
              (
                (teacher_no * 100) /
                (teacher_yes +
                  teacher_no +
                  teacher_maybe)
              ).toFixed(1)
            )
            : 0,

        return_to_teacher_maybe_percentage:
          teacher_yes + teacher_no + teacher_maybe > 0
            ? Number(
              (
                (teacher_maybe * 100) /
                (teacher_yes +
                  teacher_no +
                  teacher_maybe)
              ).toFixed(1)
            )
            : 0,
        positive_reports: yesCount || 0,
        negative_reports: noCount || 0,
        neutral_reports: maybeCount || 0,
      },
    });
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        message: "Failed to fetch teacher details",
      },
      { status: 500 }
    );
  }
}
