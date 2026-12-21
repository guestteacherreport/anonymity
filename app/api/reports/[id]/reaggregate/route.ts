import { after } from "next/server";
import { supabase } from "@/lib/supabase";
import { requireAdmin } from "@/lib/apiAuth";
import { parsePositiveId } from "@/lib/reviewQuestions";
import {
  applyAggregates,
  monthOf,
  recordAggregationFailure,
} from "@/lib/ratedReportAggregation";
import { generateRatingSummaries } from "@/lib/ratingSummaries";

// Feature 2.3 - admin-only manual retry of the rating update for ONE published
// new-format report whose ratings were never counted (rating_aggregated_at is
// null), for example after the automatic retries gave up.
//
// Safe to click twice or to run alongside the cron: apply_report_aggregates()
// locks the report row and checks the "already counted" marker under that lock,
// so a report is counted exactly once. This route never publishes, approves or
// changes any status - it only asks the database to count an already published
// report. The automatic attempt cap does not apply here.
//
// The response is sent as soon as the counting transaction has committed. The
// optional AI text summaries run afterwards (after()), so a slow or timed-out
// summary can never turn an already committed count into a reported failure.

// SQLSTATEs raised by apply_report_aggregates for a report that cannot be
// counted at all (retrying will not help): no school, report missing,
// incomplete ratings, school missing.
const DATA_DEFECT_CODES = new Set(["GTR01", "GTR02", "GTR03", "GTR04"]);

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireAdmin();
    if (auth.response) return auth.response;

    const { id: rawId } = await params;
    const id = parsePositiveId(rawId);
    if (id === null) {
      return Response.json({ error: "Invalid report id" }, { status: 400 });
    }

    const { data: report, error: reportError } = await supabase
      .from("reports")
      .select(
        "id, school_id, teacher_id, status, published_at, feedback_only, rating_version, rating_aggregated_at"
      )
      .eq("id", id)
      .maybeSingle();

    if (reportError) {
      console.error(`Reaggregate: could not load report ${id}:`, reportError);
      return Response.json({ error: "Could not load the report" }, { status: 500 });
    }
    if (!report) {
      return Response.json({ error: "Report not found" }, { status: 404 });
    }

    // Eligibility. Each rejection happens before any write.
    if (report.feedback_only === true) {
      return Response.json(
        { error: "Feedback-only submissions are never counted", code: "NOT_ELIGIBLE" },
        { status: 409 }
      );
    }
    if (report.rating_version !== 2) {
      return Response.json(
        { error: "Only new-format reports have a rating update to retry", code: "NOT_ELIGIBLE" },
        { status: 409 }
      );
    }
    if (report.status !== 2 || !report.published_at) {
      return Response.json(
        {
          error: "The report must be approved and published before its ratings can be counted",
          code: "NOT_ELIGIBLE",
        },
        { status: 409 }
      );
    }

    // Already counted: nothing to do (idempotent).
    if (report.rating_aggregated_at) {
      return Response.json({
        success: true,
        alreadyApplied: true,
        message: "This report's ratings were already counted.",
      });
    }

    let result: Awaited<ReturnType<typeof applyAggregates>>;
    try {
      // One attempt, no automatic second try. The report's own publication
      // month is used (never "now") so monthly statistics land correctly.
      result = await applyAggregates(report.id, monthOf(report.published_at));
    } catch (aggregationError: unknown) {
      const code = (aggregationError as { code?: string } | null)?.code;
      console.error(`Reaggregate: report ${id} failed:`, aggregationError);

      if (code && DATA_DEFECT_CODES.has(code)) {
        return Response.json(
          {
            error:
              "This report cannot be counted because its data is incomplete (for example a missing school or rating). Retrying will not help.",
            code: "DATA_DEFECT",
          },
          { status: 422 }
        );
      }

      // Transient failure: record exactly one failed event and let the admin retry.
      await recordAggregationFailure(report.id);
      return Response.json(
        {
          error: "The rating update failed again. Nothing was changed. Please try again later.",
          code: "AGGREGATION_FAILED",
        },
        { status: 500 }
      );
    }

    // From here the database call has finished. Nothing below can be reported
    // as an aggregation failure or record a failed attempt.
    if (result.applied) {
      // Counted. Summaries are best-effort and only touch ai_summary on the
      // school / teacher; generateRatingSummaries swallows its own errors.
      try {
        after(async () => {
          try {
            await generateRatingSummaries({
              schoolId: report.school_id ?? null,
              teacherId: report.teacher_id ?? null,
              schoolTotalReports: result.school_total_reports,
              teacherTotalReports: result.teacher_total_reports,
            });
          } catch (summaryError) {
            console.error(`Reaggregate: summaries for report ${id} failed:`, summaryError);
          }
        });
      } catch (scheduleError) {
        // Never let a scheduling problem make a committed count look like a failure.
        console.error(`Reaggregate: could not schedule summaries for report ${id}:`, scheduleError);
      }
      return Response.json({
        success: true,
        applied: true,
        alreadyApplied: false,
        message: "The ratings were counted.",
      });
    }

    // applied:false means a guard stopped it. Find out which: counted by
    // someone else in the meantime (success), or no longer eligible.
    const { data: current } = await supabase
      .from("reports")
      .select("status, published_at, feedback_only, rating_aggregated_at")
      .eq("id", id)
      .maybeSingle();

    if (current?.rating_aggregated_at) {
      return Response.json({
        success: true,
        applied: false,
        alreadyApplied: true,
        message: "This report's ratings were already counted.",
      });
    }
    return Response.json(
      {
        error: "The report changed and is no longer eligible to be counted. Reload the report and check its status.",
        code: "NOT_ELIGIBLE",
      },
      { status: 409 }
    );
  } catch (error: unknown) {
    console.error("Reaggregate error:", error);
    return Response.json({ error: "Failed to retry the rating update" }, { status: 500 });
  }
}
