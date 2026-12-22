import { NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { publishReport } from "@/lib/publishReport";
import {
    recordAggregationFailure,
    repairUnaggregatedReports,
    scheduleSummariesBatch,
    type AggregateResult,
    type ReportRef,
} from "@/lib/ratedReportAggregation";

export const dynamic = "force-dynamic";

// Vercel function limit (300s matches the project's other long routes and is
// within the Pro plan limit). Publishing and counting finish first; the AI
// summaries of everything counted in this run then run after the response (see
// scheduleSummariesBatch) inside the same limit.
export const maxDuration = 300;

export async function GET(request: Request) {
    // Reports counted during this run (published here or repaired). Their AI
    // summaries are NOT run inline: they are scheduled once, in the finally
    // below, after every publish / aggregation / repair step is finished, so
    // OpenAI latency can never delay or interrupt publishing and counting.
    const countedThisRun: { report: ReportRef; result: AggregateResult }[] = [];
    const onApplied = (report: ReportRef, result: AggregateResult) => {
        countedThisRun.push({ report, result });
    };

    try {
        // --------------------------------------------------
        // Protect cron endpoint
        // --------------------------------------------------

        const cronSecret = process.env.CRON_SECRET;

        if (!cronSecret) {
        console.error("CRON_SECRET is not configured");

        return NextResponse.json(
            { error: "Cron secret not configured" },
            { status: 500 }
        );
        }

        const authHeader = request.headers.get("authorization");

        if (authHeader !== `Bearer ${cronSecret}`) {
            return NextResponse.json(
                { error: "Unauthorized" },
                { status: 401 }
            );
            }

        const now = new Date();

        // --------------------------------------------------
        // Find approved reports that are ready to publish
        // --------------------------------------------------
        const {
            data: reports,
            error: reportsError,
        } = await supabase
            .from("reports")
            .select("*")
            .eq("status", 2)
            .eq("feedback_only", false)
            // Feature 2.3: only new-format (version 2) reports are published
            // automatically. Version-1 reports are paused (lib/legacyReportGate.ts)
            // and stay approved but unpublished, untouched.
            .eq("rating_version", 2)
            .is("published_at", null)
            .not("scheduled_publish_at", "is", null)
            .lte("scheduled_publish_at", now.toISOString());

        if (reportsError) {
            console.error(
                "Failed to fetch scheduled reports:",
                reportsError
            );

            return NextResponse.json(
                {
                    error: reportsError.message,
                },
                { status: 500 }
            );
        }

        if (!reports || reports.length === 0) {
            // Nothing new to publish, but published reports whose aggregation
            // failed earlier are still retried.
            const repair = await repairUnaggregatedReports({ onApplied });

            return NextResponse.json({
                success: true,
                message: "No reports are ready to publish",
                published: 0,
                repair,
            });
        }

        let publishedCount = 0;
        let failedCount = 0;

        // --------------------------------------------------
        // Publish each report
        // --------------------------------------------------
        for (const report of reports) {
            try {
                const publishedAt = now.toISOString();

                // ----------------------------------------------
                // Month from report published date
                // ----------------------------------------------

                const month =
                    publishedAt.slice(0, 7) + "-01";

                // ----------------------------------------------
                // 1. Publish first: claim the report. The update only
                //    matches while it is still unpublished, so of two
                //    overlapping runs exactly one gets it.
                // ----------------------------------------------

                const { data: claimed, error: updateError } = await supabase
                    .from("reports")
                    .update({
                        published_at: publishedAt,
                        publish:1
                    })
                    .eq("id", report.id)
                    .eq("status", 2)
                    .eq("feedback_only", false)
                    .eq("rating_version", 2)
                    .is("published_at", null)
                    .select("id");

                if (updateError) {
                    throw updateError;
                }

                if (!claimed || claimed.length === 0) {
                    // Another run (or an admin) already published it.
                    continue;
                }

                publishedCount++;

                // ----------------------------------------------
                // 2. Aggregate second. If this fails the report stays
                //    published and the repair step below retries it;
                //    one failed event is recorded against it.
                // ----------------------------------------------

                try {
                    await publishReport({ ...report, published_at: publishedAt }, month, { onApplied });
                } catch (aggregationError) {
                    failedCount++;
                    console.error(
                        `Published report ${report.id} but aggregation failed:`,
                        aggregationError
                    );
                    await recordAggregationFailure(report.id);
                }

            } catch (error) {
                failedCount++;

                console.error(
                    `Failed to publish report ${report.id}:`,
                    error
                );
            }
        }

        // --------------------------------------------------
        // Repair published reports whose aggregation failed earlier
        // (bounded, fair, capped - see lib/ratedReportAggregation.ts)
        // --------------------------------------------------
        const repair = await repairUnaggregatedReports({ onApplied });

        // --------------------------------------------------
        // Response
        // --------------------------------------------------
        return NextResponse.json({
            success: true,
            message: "Scheduled report publishing completed",
            published: publishedCount,
            failed: failedCount,
            total: reports.length,
            repair,
        });
    } catch (error: any) {
        console.error(
            "Publish reports cron error:",
            error
        );

        return NextResponse.json(
            {
                error:
                    error?.message ||
                    "Failed to publish scheduled reports",
            },
            { status: 500 }
        );
    } finally {
        // Runs on every exit (including an unexpected error after some reports
        // were already counted). Never throws; if the after-response task can't
        // be scheduled, the due summaries are recorded as failures so the admin
        // sees the AI Summary Error button.
        await scheduleSummariesBatch(countedThisRun);
    }
}