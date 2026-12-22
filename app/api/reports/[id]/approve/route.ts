import { publishReport } from "@/lib/publishReport";
import { supabase } from "@/lib/supabase";
import { requireAdmin } from "@/lib/apiAuth";
import { isFeedbackOnly } from "@/lib/feedbackOnly";
import {
  isLegacyReportBlocked,
  LEGACY_APPROVAL_PAUSED_CODE,
  LEGACY_APPROVAL_PAUSED_MESSAGE,
} from "@/lib/legacyReportGate";
import { aggregateWithOneRetry } from "@/lib/ratedReportAggregation";

// Vercel function limit. The approval itself needs seconds, but after() work
// (AI summaries, two sequential OpenAI calls) shares this budget, and requests
// for one teacher/school queue on row locks. 300s is the project's existing
// ceiling (admin import routes) and is allowed on every plan with Fluid Compute
// (the default for new projects); an explicit value avoids the 10-15s legacy
// default cutting off summaries.
export const maxDuration = 300;

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  // Per-step timings, logged once as "[APPROVE_TIMING]" so the real bottleneck
  // can be read from production logs instead of guessed.
  const t0 = Date.now();
  const timings: Record<string, number> = {};
  let mark = t0;
  const lap = (step: string) => {
    const now = Date.now();
    timings[step] = now - mark;
    mark = now;
  };
  let reportIdForLog = "?";

  try {
    const auth = await requireAdmin();
    lap("auth");
    if (auth.response) return auth.response;

    const { id } = await params;
    reportIdForLog = id;

    // Get report details first
    const { data: report, error: reportError } =
      await supabase
        .from("reports")
        .select("*")
        .eq("id", id)
        .single();
    lap("fetchReport");

    if (reportError || !report) {
      return Response.json(
        {
          error: "Report not found",
        },
        { status: 404 }
      );
    }

    // Feedback-only submissions are private and can never be approved or
    // published (the database rejects it too).
    if (isFeedbackOnly(report)) {
      return Response.json(
        {
          error: "Feedback-only submissions cannot be approved or published",
        },
        { status: 409 }
      );
    }

    // Prevent double approval
    if (report.status === 2) {
      return Response.json({
        success: true,
        message: "Report already approved",
      });
    }

    // Only a pending report (status 1) can be approved; a rejected report (3)
    // or any other status is refused before anything is written.
    if (report.status !== 1) {
      return Response.json(
        {
          error: "REPORT_NOT_PENDING",
          message: "Only a pending report can be approved",
        },
        { status: 409 }
      );
    }

    // Feature 2.3: reports submitted with the old five-question form can't be
    // approved while the pause is on. This runs BEFORE any write, so the report
    // is left exactly as it was (still pending). Reject is not affected.
    if (isLegacyReportBlocked(report)) {
      return Response.json(
        {
          error: LEGACY_APPROVAL_PAUSED_CODE,
          message: LEGACY_APPROVAL_PAUSED_MESSAGE,
        },
        { status: 409 }
      );
    }

    const publishDelayDays = report.publish_delay_days ?? 0;

    const approvalDate = new Date();
    const createdDate = new Date(report.created_at);

    const scheduledPublishAt = new Date(createdDate);
    scheduledPublishAt.setUTCDate(
      scheduledPublishAt.getUTCDate() + publishDelayDays
    );

    const shouldPublishImmediately =
      scheduledPublishAt <= approvalDate;

    // Approve report 
    // Conditional on the report still being pending, and asking for the
    // updated rows back so a lost race (0 rows) is detected, not assumed.
    const { data: updatedRows, error: updateError } =
      await supabase
        .from("reports")
        .update({
          status: 2,
          approval_date: approvalDate.toISOString(),
          ...(shouldPublishImmediately
            ? {
              published_at: approvalDate.toISOString(),
            }
            : {}),
        })
        .eq("id", id)
        .eq("feedback_only", false)
        .eq("status", 1)
        .select("id");
    lap("statusUpdate");

    if (updateError) {
      return Response.json(
        {
          error: updateError.message,
        },
        { status: 500 }
      );
    }

    // Nothing was updated: the status changed after we read it. Never publish
    // or aggregate on that path; the request that actually approved it does.
    if (!updatedRows || updatedRows.length === 0) {
      const { data: current } = await supabase
        .from("reports")
        .select("status")
        .eq("id", id)
        .maybeSingle();

      if (current?.status === 2) {
        return Response.json({
          success: true,
          message: "Report already approved",
        });
      }

      return Response.json(
        {
          error: "REPORT_NOT_PENDING",
          message: "The report is no longer pending",
        },
        { status: 409 }
      );
    }

    // --------------------------------------------------
    // ONLY RUN PUBLISH ACTIONS FOR INSTANT PUBLISH
    // --------------------------------------------------
    if (shouldPublishImmediately) {
      
      const month = approvalDate.toISOString().slice(0, 7) + "-01";

      if (Number(report.rating_version) === 2) {
        // published_at was set by the update above (publish first); now
        // aggregate. Two attempts; if both fail the report stays published and
        // the cron repair step finishes the job, and one failed event is
        // recorded against it.
        // Summaries are scheduled inside aggregateWithOneRetry only AFTER
        // aggregation succeeded and outside its retry loop, so a scheduling
        // failure can't cause a second aggregation attempt.
        const aggregation = await aggregateWithOneRetry(report, month, { deferSummaries: true });
        lap("aggregationAndScheduling");
        console.info(`[APPROVE_TIMING] report=${id} ok=${aggregation.ok} total=${Date.now() - t0}ms ${JSON.stringify(timings)}`);
        if (!aggregation.ok) {
          return Response.json(
            {
              error: "AGGREGATION_PENDING",
              message:
                "The report was approved and published, but its ratings could not be counted yet. This will be retried automatically.",
            },
            { status: 500 }
          );
        }
      } else {
        await publishReport(report, month);
      }

    }

    console.info(`[APPROVE_TIMING] report=${id} total=${Date.now() - t0}ms ${JSON.stringify(timings)}`);
    return Response.json({
      success: true,
      message: "Report approved",
    });
  } catch (error: any) {
    console.error(
      `Approve report error (report ${reportIdForLog}, ${Date.now() - t0}ms ${JSON.stringify(timings)}):`,
      error
    );

    return Response.json(
      {
        error:
          error.message ||
          "Failed to approve report",
      },
      {
        status: 500,
      }
    );
  }
}
