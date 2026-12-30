import { supabase } from "@/lib/supabase";
import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/apiAuth";
import { RANGE_NOT_SATISFIABLE, parseLimitParam, parsePageParam } from "@/lib/pagination";
import { getCurrentSchoolYearRecord } from "@/lib/schoolYearRecords";
import { listCurrentYearHighRisk } from "@/lib/highRiskYear";

// The label apply_report_aggregates stores (classifyRiskFromTotals: sum < 3 x count).
const HIGH_RISK = "High";

export async function GET(request: NextRequest) {
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  const { searchParams } = new URL(request.url);

  // Invalid or missing values fall back to page 1 / 10 rows; the size is capped
  // (lib/pagination.ts). The dashboard widget asks for limit=2, the View All
  // page for 10: the page size is whatever the caller requests.
  const page = parsePageParam(searchParams.get("page"));
  const limit = parseLimitParam(searchParams.get("limit"));
  const search = searchParams.get("search") || "";

  const offset = (page - 1) * limit;
  try {
    // Set up: the alerts are about the current year. A new year starts clean.
    const current = await getCurrentSchoolYearRecord(supabase);
    if (!current.ok) return NextResponse.json({ error: "Failed to fetch high-risk teachers" }, { status: 500 });
    if (current.value?.id) {
      const result = await listCurrentYearHighRisk(supabase, current.value, { page, limit, search });
      return NextResponse.json(result.body, { status: result.status });
    }

    let query = supabase
      .from("teachers")
      .select(`
          id,
          name,
          school_id,
          high_risk_reports,
          high_risk_percentage,
          risk,
          rating_avg,
          rating_review_count,
          schools(school_name),
          ai_summary
        `, { count: "exact" })
      // Eligibility = the stored Teacher Aggregate Risk (teachers.risk, written
      // by apply_report_aggregates from the exact average of the five Teacher
      // questions): High only. rating_review_count > 0 means that risk comes from
      // counted new-format ratings; a teacher whose "risk" was only ever set by the
      // old "Would you return?" formula has no aggregate rating and is not an alert.
      // high_risk_reports (the old return-question counter) plays no part here.
      .eq("risk", HIGH_RISK)
      .gt("rating_review_count", 0)
      // Lowest Teacher Rating first (rating_avg is the stored two-decimal average).
      .order("rating_avg", { ascending: true })
      // Total order, so a teacher can't repeat or vanish between pages.
      .order("id", { ascending: true })
      .range(offset, offset + limit - 1);



    if (search.trim()) {
      query = query.ilike(
        "name",
        `%${search}%`
      );
    }

    const { data, error, count } = await query;

    // A page past the last row is not a failure: no rows plus the real total.
    if (error && error.code === RANGE_NOT_SATISFIABLE) {
      let countQuery = supabase
        .from("teachers")
        .select("id", { count: "exact" })
        .eq("risk", HIGH_RISK)
        .gt("rating_review_count", 0);
      if (search.trim()) countQuery = countQuery.ilike("name", `%${search}%`);
      const { count: total, error: countError } = await countQuery.limit(0);
      if (!countError) {
        return NextResponse.json({
          data: [],
          total: total || 0,
          page,
          limit,
          totalPages: Math.ceil((total || 0) / limit),
        });
      }
    }

    if (error) {
      console.error("Error fetching teachers:", error);
      return NextResponse.json(
        { error: "Failed to fetch teachers" },
        { status: 500 }
      );
    }
    const teachers = (data || [])
      .map((teacher: any) => {


        return {
          id: teacher.id,
          name: teacher.name,
          school_id: teacher.school_id,
          school_name: teacher.schools?.school_name || "Unknown School",
          // Published version-2 reports (legacy version-1 reports are not counted).
          total_reports: teacher.rating_review_count ?? 0,
          high_risk_reports: teacher.high_risk_reports || 0,
          // Old return-question figure, kept for the card text (may be 0).
          highRiskPercentage: Number(teacher.high_risk_percentage) || 0,
          risk: teacher.risk,
          rating_avg: teacher.rating_avg,
          rating_review_count: teacher.rating_review_count,
          ai_summary: teacher.ai_summary || ""
        };
      });

    return NextResponse.json({
      data: teachers,
      total: count || 0,
      page,
      limit,
      totalPages: Math.ceil((count || 0) / limit),
    });
  } catch (error) {
    console.error("Error fetching high-risk teachers:", error);
    return NextResponse.json(
      { error: "Failed to fetch high-risk teachers" },
      { status: 500 }
    );
  }
}
