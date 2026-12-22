import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { applyNameSearch, tokenPatterns } from "@/lib/browseList";
import { parseLimitParam, parsePageParam, totalPastLastPage } from "@/lib/pagination";

export async function GET(req: NextRequest) {
  try {
    const searchParams = req.nextUrl.searchParams;

    const location =
      searchParams.get("location")?.trim() || "";

    const subjects = searchParams.getAll("subject");

    const ratings = searchParams.getAll("rating");

    const page = parsePageParam(searchParams.get("page"));

    const limit = parseLimitParam(searchParams.get("limit"));

    const risk = searchParams.get("risk");

    const state = searchParams.get("state");

    const searchByTeacher = searchParams.get("searchByTeacher");

    const searchBySchool = searchParams.get("searchBySchool");

    const offset = (page - 1) * limit;

    let schoolIds: string[] = [];

    // Name search is word-based (see lib/browseList.ts): every word must be
    // present, in any order, ignoring commas, periods and middle initials, so
    // "Mary Galindo" finds the stored name "Galindo, Mary". A term with no
    // letters or digits is no search at all.
    const hasTeacherSearch = tokenPatterns(searchByTeacher).length > 0;
    const hasSchoolSearch = tokenPatterns(searchBySchool).length > 0;

    if (hasSchoolSearch) {
      const { data: schools } = await applyNameSearch(
        supabase.from("schools").select("id"),
        "school_name",
        searchBySchool
      );

      schoolIds = schools?.map(s => s.id) || [];
    }

    let query = supabase
      .from("teachers")
      // Explicit columns (not "*"): public endpoint. Exactly what the Browse
      // Teachers card shows (name, school, location, stored risk badge, ratings
      // and counts, return %, AI summary text); filters and sorting use other
      // columns inside the query only. high_risk_*, rating_sum and the yes / no /
      // maybe counters are not returned.
      // Every column here must be one the repository already reads or writes on
      // `teachers` (tests/browse-teachers-columns.test.mjs lists the evidence).
      // `subject` is deliberately NOT selected: no query, migration or write in
      // this repository confirms that column exists, and the card does not
      // render it. A missing column fails the whole request with a 500.
      .select(
        `
        id, name, school_id, city, state, risk,
        rating_avg, rating_review_count,
        return_to_teacher_percentage, ai_summary,
        schools (
      school_name
    )
      `,
        { count: "exact" }
      ).order("name", {
        ascending: true,
      });

    if (hasTeacherSearch) {
      query = applyNameSearch(query, "name", searchByTeacher);
    }

    if (hasSchoolSearch && schoolIds.length === 0) {
      return NextResponse.json({
        success: true,
        schoolIds,
        teachers: [],
        pagination: {
          total: 0,
          page,
          limit,
          totalPages: 0,
        },
      });
    }

    if (hasSchoolSearch && schoolIds.length > 0) {
      query = query.in("school_id", schoolIds);
    }

    if (location) {
      query = query.or(
        `city.ilike.%${location}%,zipcode.ilike.%${location}%`
      );
    }

    if (subjects.length > 0) {
      const subjectFilters = subjects.map(
        (subject) =>
          `subject.ilike.%${subject}%`
      );

      query = query.or(subjectFilters.join(","));
    }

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

    if (state && state !== "All") {
      query = query.eq("state", state);
    }

    if (risk && risk !== "All") {
      // teachers.risk is also written by the legacy publishers; only a teacher
      // with a version-2 rating review has a risk that counts. (teachers keep
      // their risk in "risk"; calculated_risk is a schools column.)
      query = query.gt("rating_review_count", 0).eq("risk", risk);
    }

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

    query = query.range(
      offset,
      offset + limit - 1
    );

    const {
      data: teachers,
      error,
      count,
    } = await query;

    // A page past the last row is not a failure: no rows, the real total.
    const pastEnd = await totalPastLastPage(error, query);
    if (pastEnd !== null) {
      return NextResponse.json({
        success: true,
        teachers: [],
        pagination: {
          total: pastEnd,
          page,
          limit,
          totalPages: Math.ceil(pastEnd / limit),
        },
      });
    }

    if (error) {
      console.error(
        "Error fetching teachers:",
        error
      );

      return NextResponse.json(
        {
          success: false,
          message:
            "Failed to fetch teachers data",
        },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      // total_reports = published version-2 reports (rating_review_count); the
      // stored teachers.total_reports includes legacy version-1 reports, which
      // are shown on the admin Reports listing page alone.
      teachers: (teachers || []).map((t: any) => ({ ...t, total_reports: t.rating_review_count ?? 0 })),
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
