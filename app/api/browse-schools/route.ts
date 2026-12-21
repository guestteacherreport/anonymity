import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { applyNameSearch, tokenPatterns } from "@/lib/browseList";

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

    const page = Math.max(
      parseInt(searchParams.get("page") || "1", 10),
      1
    );

    const limit = Math.min(
      Math.max(
        parseInt(searchParams.get("limit") || "10", 10),
        1
      ),
      100
    );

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
    // =========================
    // BASE QUERY
    // =========================
    let query = supabase
      .from("schools")
      .select(
        `
        id,
        school_name,
        city,
        state,
        zipcode,
        avg_rating,
        total_reports,
        display_avg_rating,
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
    if(year){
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

      query = query.gt("display_avg_rating", minRating);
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
      query = query.eq(
        "calculated_risk",
        risk
      );
    }

    // =========================
    // SORTING
    // =========================
    query = query
      .order("display_avg_rating", {
        ascending: false,
      })
      .order("total_reports", {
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
      schools: schools || [],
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