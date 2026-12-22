import { supabase } from "@/lib/supabase";
import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/apiAuth";

export async function GET() {
  try {
    const auth = await requireAdmin();
    if (auth.response) return auth.response;

    const now = new Date();

    const currentMonthStart = new Date(
      now.getFullYear(),
      now.getMonth(),
      1
    );

    const lastMonthStart = new Date(
      now.getFullYear(),
      now.getMonth() - 1,
      1
    );

    const thisWeekStart = new Date(now);
    thisWeekStart.setDate(now.getDate() - now.getDay());
    thisWeekStart.setHours(0, 0, 0, 0);

    const lastWeekStart = new Date(thisWeekStart);
    lastWeekStart.setDate(lastWeekStart.getDate() - 7);

    const lastWeekEnd = new Date(thisWeekStart);
    lastWeekEnd.setMilliseconds(-1);

    // Every report count below uses the same population as the public pages:
    // approved (status 2), not feedback-only, and actually published
    // (published_at set). An approved report still waiting for its scheduled
    // publication is not counted until the cron publishes it.
    const [
      totalSchoolsResult,

      currentMonthReportsResult,
      lastMonthReportsResult,

      thisWeekReportsResult,
      lastWeekReportsResult,

      positiveReportsResult,
      neutralReportsResult,
      negativeReportsResult,
      negativeReportsCurrentMonthResult,
      negativeReportsLastMonthResult,

      currentMonthSchoolsResult,
      lastMonthSchoolsResult,
    ] = await Promise.all([


      // Total unique schools (RPC)
      supabase.rpc("get_unique_school_count"),

      // Current month reports
      supabase
        .from("reports")
        .select("*", { count: "exact" })
        .eq("status",2)
        .eq("feedback_only", false)
        .not("published_at", "is", null)
        .eq("rating_version", 2)
        .gte("created_at", currentMonthStart.toISOString())
        .lt("created_at", now.toISOString())
        .limit(0),

      // Last month reports
      supabase
        .from("reports")
        .select("*", { count: "exact" })
        .eq("status",2)
        .eq("feedback_only", false)
        .not("published_at", "is", null)
        .eq("rating_version", 2)
        .gte("created_at", lastMonthStart.toISOString())
        .lt("created_at", currentMonthStart.toISOString())
        .limit(0),

      // This week reports
      supabase
        .from("reports")
        .select("*", { count: "exact" })
        .eq("status",2)
        .eq("feedback_only", false)
        .not("published_at", "is", null)
        .eq("rating_version", 2)
        .gte("created_at", thisWeekStart.toISOString())
        .lt("created_at", now.toISOString())
        .limit(0),

      // Last week reports
      supabase
        .from("reports")
        .select("*", { count: "exact" })
        .eq("status",2)
        .eq("feedback_only", false)
        .not("published_at", "is", null)
        .eq("rating_version", 2)
        .gte("created_at", lastWeekStart.toISOString())
        .lte("created_at", lastWeekEnd.toISOString())
        .limit(0),

      // Total positive reports
      supabase
        .from("reports")
        .select("*", { count: "exact" })
        .eq("status",2)
        .eq("feedback_only", false)
        .not("published_at", "is", null)
        .eq("rating_version", 2)
        .eq("AI_sentiment", "Positive")
        .limit(0),

      // Total neutral reports
      supabase
        .from("reports")
        .select("*", { count: "exact" })
        .eq("status",2)
        .eq("feedback_only", false)
        .not("published_at", "is", null)
        .eq("rating_version", 2)
        .eq("AI_sentiment", "Neutral")
        .limit(0),

      // Total negative reports
      supabase
        .from("reports")
        .select("*", { count: "exact" })
        .eq("status",2)
        .eq("feedback_only", false)
        .not("published_at", "is", null)
        .eq("rating_version", 2)
        .eq("AI_sentiment", "Negative")
        .limit(0),

      // Current month negative reports
      supabase
        .from("reports")
        .select("*", { count: "exact" })
        .eq("AI_sentiment", "Negative")
        .eq("status",2)
        .eq("feedback_only", false)
        .not("published_at", "is", null)
        .eq("rating_version", 2)
        .gte("created_at", currentMonthStart.toISOString())
        .lt("created_at", now.toISOString())
        .limit(0),

      // Last month negative reports
      supabase
        .from("reports")
        .select("*", { count: "exact" })
        .eq("AI_sentiment", "Negative")
        .eq("status",2)
        .eq("feedback_only", false)
        .not("published_at", "is", null)
        .eq("rating_version", 2)
        .gte("created_at", lastMonthStart.toISOString())
        .lt("created_at", currentMonthStart.toISOString())
        .limit(0),

      supabase.rpc("get_unique_school_count_by_date", {
        start_date: currentMonthStart.toISOString(),
        end_date: now.toISOString(),
      }),

      supabase.rpc("get_unique_school_count_by_date", {
        start_date: lastMonthStart.toISOString(),
        end_date: currentMonthStart.toISOString(),
      }),
    ]);

    const errors = [
      totalSchoolsResult.error,
      currentMonthReportsResult.error,
      lastMonthReportsResult.error,
      thisWeekReportsResult.error,
      lastWeekReportsResult.error,
      positiveReportsResult.error,
      neutralReportsResult.error,
      negativeReportsResult.error,
      negativeReportsCurrentMonthResult.error,
      negativeReportsLastMonthResult.error,
      currentMonthSchoolsResult.error,
      lastMonthSchoolsResult.error,
    ];

    if (errors.some(Boolean)) {
      throw new Error("Failed to fetch dashboard stats");
    }

    const totalSchools = totalSchoolsResult.data || 0;

    const currentMonthSchools =
      Number(currentMonthSchoolsResult.data) || 0;

    const lastMonthSchools =
      Number(lastMonthSchoolsResult.data) || 0;

    const schoolChange =
      currentMonthSchools - lastMonthSchools;

    const totalReports = (positiveReportsResult.count || 0) + (neutralReportsResult.count || 0) + (negativeReportsResult.count || 0);

    return NextResponse.json({
      totalReports: totalReports || 0,

      totalReportsCurrentMonth:
        currentMonthReportsResult.count || 0,

      totalReportsLastMonth:
        lastMonthReportsResult.count || 0,

      reportsThisWeek:
        thisWeekReportsResult.count || 0,

      reportsLastWeek:
        lastWeekReportsResult.count || 0,

      positiveReports: positiveReportsResult.count || 0,

      neutralReports: neutralReportsResult.count || 0,

      negativeReports:
        negativeReportsResult.count || 0,

      negativeReportsCurrentMonth:
        negativeReportsCurrentMonthResult.count || 0,

      negativeReportsLastMonth:
        negativeReportsLastMonthResult.count || 0,

      totalSchools,
      schoolChange,
    });
  } catch (error) {
    console.error("Dashboard stats error:", error);

    return NextResponse.json(
      {
        error: "Failed to fetch dashboard stats",
      },
      {
        status: 500,
      }
    );
  }
}