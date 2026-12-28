import { isFeedbackOnly } from "@/lib/feedbackOnly";
import { monthOf, runAggregation, type AggregateResult, type ReportRef } from "@/lib/ratedReportAggregation";

// onApplied (cron): when given, a version-2 report's AI summaries are NOT run
// inline; once the ratings are counted the callback receives the result so the
// caller can schedule the summaries after the response. Without it behaviour is
// exactly as before.
export async function publishReport(
  report: any,
  month: any,
  opts: { onApplied?: (report: ReportRef, result: AggregateResult) => void } = {}
) {
  // Private feedback must never reach the public stats/ratings below.
  if (isFeedbackOnly(report)) {
    throw new Error(`Report ${report.id} is feedback only and cannot be published`);
  }

  // Only reports with the ten rating questions can be published. Fails closed,
  // before any table is touched.
  if (Number(report.rating_version) !== 2) {
    throw new Error(`Report ${report.id} uses the retired rating form and cannot be published`);
  }

  // Aggregated atomically and idempotently by the apply_report_aggregates() SQL
  // function. The caller has already published the report (published_at is
  // set); a failure here leaves it eligible for the cron's bounded repair step.
  const result = await runAggregation(report, month ?? monthOf(new Date()), {
    deferSummaries: !!opts.onApplied,
  });
  if (result.applied) opts.onApplied?.(report, result);
}
