import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";

export async function GET(req: NextRequest) {
  try {
    const search =
      req.nextUrl.searchParams.get("search") || "";

    const page = parseInt(
      req.nextUrl.searchParams.get("page") || "1"
    );

    const limit = parseInt(
      req.nextUrl.searchParams.get("limit") || "10"
    );

    const risk =
      req.nextUrl.searchParams.get("risk");

    const state =
      req.nextUrl.searchParams.get("state");

    const offset = (page - 1) * limit;

    // =========================
    // BASE QUERY (VIEW)
    // =========================
    let query = supabase
      .from("schools") // IMPORTANT CHANGE
      // teachers(count) counts each school's teachers live (active and
      // inactive), so the list never relies on the stored, unmaintained
      // schools.teacher_count column.
      .select("*, teachers(count)", { count: "exact" })
      .order("school_name",{ ascending: true });

    // =========================
    // SEARCH FILTER
    // =========================


    if (search.trim()) {
      const safeSearch = search
        .trim()
        .replace(/,/g, "");

      query = query.or(
        [
          `school_name.ilike.%${safeSearch}%`,
          `city.ilike.%${safeSearch}%`,
          `state.ilike.%${safeSearch}%`,
        ].join(",")
      );
    }

    // =========================
    // STATE FILTER
    // =========================
    // Case-insensitive so stray casing in imported data (e.g. "Al") still
    // matches, and DC also matches rows stored as "District of Columbia".
    // State codes contain no LIKE wildcards, so ilike acts as an exact match.
    if (state && state !== "All") {
      const code = state.trim().replace(/[,()%_]/g, "");
      query =
        code.toUpperCase() === "DC"
          ? query.or("state.ilike.DC,state.ilike.District of Columbia")
          : query.ilike("state", code);
    }

    // =========================
    // RISK FILTER (NOW WORKS)
    // =========================
    if (risk && risk !== "All") {
      query = query.eq("calculated_risk", risk);
    }

    // =========================
    // SORT + PAGINATION
    // =========================
    query = query
      .order("created_at", { ascending: false })
      .order("id", { ascending: false }) // stability
      .range(offset, offset + limit - 1);

    const { data: rawSchools, error, count } = await query;

    if (error) {
      console.error("Supabase Error:", error);

      return NextResponse.json(
        {
          success: false,
          message: error.message,
        },
        { status: 500 }
      );
    }

    // Replace the stored teacher_count with the live count, matching the
    // school detail page's Teachers tab (all teachers with this school_id).
    const schools = (rawSchools || []).map(
      ({ teachers, ...school }: { teachers?: { count: number }[] | null; [key: string]: unknown }) => ({
        ...school,
        teacher_count: teachers?.[0]?.count ?? 0,
      })
    );

    // =========================
    // STATES LIST (still from base table)
    // =========================
    // const { data: statesData } = await supabase
    //   .from("schools")
    //   .select("state");

    // const states = [
    //   ...new Set(
    //     (statesData || [])
    //       .map((s: any) => s.state)
    //       .filter(Boolean)
    //   ),
    // ].sort();

    return NextResponse.json({
      success: true,
      schools, // now includes analytics fields
      total: count || 0,
      page,
      limit,
      totalPages: Math.ceil((count || 0) / limit),
    });
  } catch (error) {
    console.error("Error fetching schools:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Failed to fetch schools",
      },
      { status: 500 }
    );
  }
}