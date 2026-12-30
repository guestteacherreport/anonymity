import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { applyNameSearch, tokenPatterns } from "@/lib/browseList";
import { parseLimitParam, parsePageParam, totalPastLastPage } from "@/lib/pagination";
import { getCurrentSchoolYearRecord } from "@/lib/schoolYearRecords";
import { resolveYearView, yearFields } from "@/lib/schoolYearView";
import { getCurrentSession } from "@/lib/schoolAccess";

export async function GET(req: NextRequest) {
  try {
    // =========================
    // QUERY PARAMS
    // =========================
    const searchParams = req.nextUrl.searchParams;


    const location =
      searchParams.get("location")?.trim() || "";

    const grades = searchParams.getAll("grade");

    const ratings = searchParams.getAll("rating");

    const page = parsePageParam(searchParams.get("page"));

    const limit = parseLimitParam(searchParams.get("limit"));

    const risk = searchParams.get("risk");
    const year = searchParams.get("year");

    const state = searchParams.get("state");

    const searchByTeacher = searchParams.get("searchByTeacher");

    const searchBySchool = searchParams.get("searchBySchool");

    const offset = (page - 1) * limit;

    let teacherSchoolIds: string[] = [];

    // Name search is word-based (see lib/browseList.ts): every word must be
    // present, in any order, ignoring punctuation and middle initials. A term
    // with no letters or digits is no search at all.
    const hasTeacherSearch = tokenPatterns(searchByTeacher).length > 0;
    const hasSchoolSearch = tokenPatterns(searchBySchool).length > 0;

    if (hasTeacherSearch) {
      const { data: teachers } = await applyNameSearch(
        supabase.from("teachers").select("school_id"),
        "name",
        searchByTeacher
      );

      teacherSchoolIds = teachers?.map(t => t.school_id) || [];
    }
    // Once school years are set up, ratings and risk are one year's: the current
    // one, or a past one for admins and guest teachers (lib/schoolYearView.ts).
    const current = await getCurrentSchoolYearRecord(supabase);
    if (!current.ok) {
      return NextResponse.json(
        { success: false, message: "Failed to fetch schools data" },
        { status: 500 }
      );
    }

    let table = current.value?.id ? "schools_current_year" : "schools";
    let pastYearId: number | null = null;
    let yearOptions: Partial<ReturnType<typeof yearFields>> = {};
    if (current.value?.id) {
      const session = await getCurrentSession();
      // The page sends the label ("2025-2026"); the year is its first part.
      const view = await resolveYearView(supabase, year?.slice(0, 4) ?? null, session?.user?.role);
      if (!view.ok) {
        return NextResponse.json(
          { success: false, message: "Failed to fetch schools data" },
          { status: 500 }
        );
      }
      if (view.canViewPast && view.year) {
        yearOptions = yearFields(view);
        if (view.year.id !== current.value.id) {
          table = "schools_by_year";
          pastYearId = view.year.id;
        }
      }
    }

    // =========================
    // BASE QUERY
    // =========================
    let query = supabase
      .from(table)
      .select(
        `
        id,
        school_name,
        city,
        state,
        zipcode,
        rating_avg,
        rating_review_count,
        calculated_risk,
        return_to_school_percentage,
        sentiment,
        created_at,
        grade_level,
        ai_summary
      `,
        { count: "exact" }
      ).order("school_name", {
        ascending: true,
      });

    if (pastYearId !== null) {
      query = query.eq("school_year_id", pastYearId);
    }

    // =========================
    // SEARCH
    // =========================
    if (hasSchoolSearch) {
      query = applyNameSearch(query, "school_name", searchBySchool);
    }

    if (hasTeacherSearch && teacherSchoolIds.length == 0) {
      return NextResponse.json({
          success: true,
          teacherSchoolIds,
          schools: [],
          pagination: {
            total: 0,
            page,
            limit,
            totalPages: 0,
          },
        });
    }

    if (hasTeacherSearch && teacherSchoolIds.length > 0) {
      query = query.in("id", teacherSchoolIds);
    }
    // The old per-school School Year text. Once school years are set up every
    // school is in the current year and the rollover does not rewrite that text,
    // so it no longer filters anything.
    if (year && !current.value?.id) {
      query = query.eq("school_year", year);
    }

    // =========================
    // LOCATION FILTER
    // =========================
    if (location) {
      query = query.or(
        `city.ilike.%${location}%,zipcode.ilike.%${location}%`
      );
    }

    // =========================
    // GRADE FILTER
    // =========================
    if (grades.length > 0) {
      const gradeFilters = grades.map(
        (grade) =>
          `grade_level.cs.${JSON.stringify([grade])}`
      );

      query = query.or(gradeFilters.join(","));
    }

    // =========================
    // RATING FILTER
    // =========================
    if (ratings.length > 0) {
      const values = ratings.map((r) =>
        parseFloat(r.replace("+", ""))
      );

      const minRating = Math.min(...values);

      // Version-2 rating only: a teacher / school with no version-2 rating review
      // never qualifies, and the legacy avg_rating is never a fallback
      // (display_avg_rating is not used because it falls back to it).
      query = query
        .gt("rating_review_count", 0)
        .gte("rating_avg", minRating);
    }

    // =========================
    // STATE FILTER
    // =========================
    if (state && state !== "All") {
      query = query.eq("state", state);
    }

    // =========================
    // RISK FILTER
    // =========================
    if (risk && risk !== "All") {
      // Legacy publishers also write calculated_risk; only a school with a
      // version-2 rating review has a risk that counts.
      query = query.gt("rating_review_count", 0).eq(
        "calculated_risk",
        risk
      );
    }

    // =========================
    // SORTING
    // =========================
    query = query
      // Version-2 rating, highest first; unrated (no version-2 review) last.
      .order("rating_avg", {
        ascending: false,
        nullsFirst: false,
      })
      .order("rating_review_count", {
        ascending: false,
      })
      .order("id", {
        ascending: false,
      });

    // =========================
    // PAGINATION
    // =========================
    query = query.range(
      offset,
      offset + limit - 1
    );

    // =========================
    // EXECUTE
    // =========================
    const {
      data: schools,
      error,
      count,
    } = await query;

    // A page past the last row is not a failure: no rows, the real total.
    const pastEnd = await totalPastLastPage(error, query);
    if (pastEnd !== null) {
      return NextResponse.json({
        success: true,
        schools: [],
        pagination: {
          total: pastEnd,
          page,
          limit,
          totalPages: Math.ceil(pastEnd / limit),
        },
      });
    }

    // =========================
    // ERROR HANDLING
    // =========================
    if (error) {
      console.error(
        "Error fetching schools:",
        error
      );

      return NextResponse.json(
        {
          success: false,
          message:
            "Failed to fetch schools data",
        },
        { status: 500 }
      );
    }

    // =========================
    // RESPONSE
    // =========================
    return NextResponse.json({
      success: true,
      // total_reports = published version-2 reports (rating_review_count); the
      // stored schools.total_reports includes legacy version-1 reports, which
      // are shown on the admin Reports listing page alone.
      schools: (schools || []).map((s: any) => ({ ...s, total_reports: s.rating_review_count ?? 0 })),
      // Set once school years are set up: the page then has no year to choose.
      school_year: current.value?.label ?? null,
      // Only for those who may choose another year.
      ...yearOptions,
      pagination: {
        total: count || 0,
        page,
        limit,
        totalPages: Math.ceil(
          (count || 0) / limit
        ),
      },
    });
  } catch (error: any) {
    console.error(
      "Unexpected server error:",
      error
    );

    return NextResponse.json(
      {
        success: false,
        message: error.message,
      },
      { status: 500 }
    );
  }
}