import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import {
  RANGE_NOT_SATISFIABLE,
  parseLimitParam,
  parsePageParam,
  sanitizeOrSearch,
} from "@/lib/pagination";
import { requireAdmin } from "@/lib/apiAuth";
import { getCurrentSchoolYearRecord } from "@/lib/schoolYearRecords";

// Once school years are set up the list shows the current year's figures. A
// school with no activity has no statistics row: a clean record.
const CLEAN_YEAR = {
  rating_avg: null,
  rating_review_count: 0,
  calculated_risk: null,
  return_to_school_percentage: 0,
  school_yes: 0, school_no: 0, school_maybe: 0,
  teacher_yes: 0, teacher_no: 0, teacher_maybe: 0,
  positive_reports: 0, neutral_reports: 0, negative_reports: 0,
  high_risk_reports: 0,
};
const YEAR_COLUMNS = `school_id, ${Object.keys(CLEAN_YEAR).join(", ")}`;

// Admin only: the Admin > Schools list. It returns whole school rows, all-years
// ratings and counters included, so it must never answer a visitor. Public
// browsing uses /api/browse-schools and /api/schoolSearch.
export async function GET(req: NextRequest) {
  try {
    const auth = await requireAdmin();
    if (auth.response) return auth.response;

    const current = await getCurrentSchoolYearRecord(supabase);
    if (!current.ok) {
      return NextResponse.json({ success: false, message: current.message }, { status: current.status });
    }
    const year = current.value?.id ? current.value : null;

    const search =
      req.nextUrl.searchParams.get("search") || "";

    // Normalised so a hand-edited URL can't request a negative offset or an
    // unbounded page.
    const page = parsePageParam(req.nextUrl.searchParams.get("page"));
    const limit = parseLimitParam(req.nextUrl.searchParams.get("limit"));

    const risk =
      req.nextUrl.searchParams.get("risk");

    const state =
      req.nextUrl.searchParams.get("state");

    const offset = (page - 1) * limit;

    // The same filters feed the page query and the out-of-range count query,
    // so the total always reflects the active search and filters.
    // The query builder's generic types are too deep to infer through a helper.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const applyFilters = (q: any) => {
      // Search (comma/parentheses stripped: they delimit .or() conditions)
      const safeSearch = sanitizeOrSearch(search);
      if (safeSearch) {
        q = q.or(
          [
            `school_name.ilike.%${safeSearch}%`,
            `city.ilike.%${safeSearch}%`,
            `state.ilike.%${safeSearch}%`,
          ].join(",")
        );
      }

      // Case-insensitive so stray casing in imported data (e.g. "Al") still
      // matches, and DC also matches rows stored as "District of Columbia".
      // State codes contain no LIKE wildcards, so ilike acts as an exact match.
      if (state && state !== "All") {
        const code = state.trim().replace(/[,()%_]/g, "");
        q =
          code.toUpperCase() === "DC"
            ? q.or("state.ilike.DC,state.ilike.District of Columbia")
            : q.ilike("state", code);
      }

      if (risk && risk !== "All") {
        // calculated_risk is also written by the legacy publishers; only a school
        // with a version-2 rating review has a risk that counts (the same rule the
        // public /api/browse-schools filter uses, and the badge below).
        q = year
          ? q.eq("school_year_stats.school_year_id", year.id).eq("school_year_stats.calculated_risk", risk)
          : q.gt("rating_review_count", 0).eq("calculated_risk", risk);
      }

      return q;
    };

    // teachers(count) counts each school's teachers live (active and
    // inactive), so the list never relies on the stored, unmaintained
    // schools.teacher_count column. Ordering is total (id breaks ties), so a
    // row can't move between pages.
    // A current-year risk filter joins that year's statistics.
    const riskJoin = year && risk && risk !== "All" ? ", school_year_stats!inner(school_year_id)" : "";
    const { data: rawSchools, error, count } = await applyFilters(
      supabase
        .from("schools")
        .select(`*, teachers(count)${riskJoin}`, { count: "exact" })
    )
      .order("school_name", { ascending: true })
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(offset, offset + limit - 1);

    if (error) {
      // A page past the last row (stale URL, deleted schools, a changed
      // filter) is not a failure: return no rows plus the real total so the
      // client can move to the last valid page.
      if (error.code === RANGE_NOT_SATISFIABLE) {
        const { count: total, error: countError } = await applyFilters(
          supabase.from("schools").select(`id${riskJoin}`, { count: "exact" })
        ).limit(0);

        if (!countError) {
          return NextResponse.json({
            success: true,
            schools: [],
            total: total || 0,
            page,
            limit,
            totalPages: Math.ceil((total || 0) / limit),
          });
        }
      }

      console.error("Supabase Error:", error);

      return NextResponse.json(
        {
          success: false,
          message: error.message,
        },
        { status: 500 }
      );
    }

    const yearStats = new Map<number, Record<string, unknown>>();
    if (year && (rawSchools || []).length > 0) {
      const { data: stats, error: statsError } = await supabase
        .from("school_year_stats")
        .select(YEAR_COLUMNS)
        .eq("school_year_id", year.id)
        .in("school_id", (rawSchools || []).map((s: { id: number }) => s.id));
      if (statsError) {
        console.error("Admin schools year statistics error:", statsError);
        return NextResponse.json({ success: false, message: "Failed to fetch schools" }, { status: 500 });
      }
      for (const row of (stats || []) as unknown as Record<string, unknown>[]) {
        const { school_id, ...figures } = row;
        yearStats.set(Number(school_id), figures);
      }
    }

    // Replace the stored teacher_count with the live count, matching the
    // school detail page's Teachers tab (all teachers with this school_id).
    const schools = (rawSchools || []).map(
      ({
        teachers,
        ...school
      }: { teachers?: { count: number }[] | null; [key: string]: unknown }) => {
        delete school.school_year_stats; // only joined for the risk filter
        const shown: Record<string, unknown> = year
          ? { ...school, ...CLEAN_YEAR, ...yearStats.get(Number(school.id)), school_year: year.label }
          : school;
        return {
          ...shown,
          // Published version-2 reports only; the stored total_reports includes
          // legacy version-1 reports (shown on the admin Reports listing page alone).
          total_reports: Number(shown.rating_review_count) || 0,
          teacher_count: teachers?.[0]?.count ?? 0,
        };
      }
    );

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
