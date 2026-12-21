// Feature 2.3 - aggregation of new-format (rating_version 2) reports.
//
// All counters, ratings and the aggregation marker are written by the
// apply_report_aggregates() SQL function in ONE transaction (see
// supabase/migrations/20261216000000_new_review_ratings.sql), so a retry, a
// second cron run or a partial failure can never count a report twice.
//
// Sequence everywhere: publish first (published_at is set by the approve route
// or the cron claim), aggregate second. If aggregation fails the report stays
// published and eligible for the bounded repair below.
//
// Attempt counting: one failed processing event = one increment of
// reports.rating_aggregation_attempts (via record_rating_aggregation_failure).
// A function result of applied:false is not a failure, a success never touches
// the counter, and the approve route's immediate retry counts as ONE event.

import { supabase } from "@/lib/supabase";
import { generateRatingSummaries } from "@/lib/ratingSummaries";
import { AUTO_RETRY_LIMIT } from "@/lib/reviewQuestions";

// Shared with the admin UI (lib/reviewQuestions.ts) so both agree on when a
// report needs a manual retry.
export const MAX_AGGREGATION_ATTEMPTS = AUTO_RETRY_LIMIT;
export const REPAIR_BATCH_SIZE = 50;

export type AggregateResult = {
  applied: boolean;
  reason?: string;
  school_total_reports?: number | null;
  teacher_total_reports?: number | null;
};

// "2026-12-16T00:00:00+00:00" -> "2026-12-01" (UTC month, as the existing
// publish paths use).
export function monthOf(timestamp: string | Date): string {
  return new Date(timestamp).toISOString().slice(0, 7) + "-01";
}

export async function applyAggregates(reportId: number, month: string): Promise<AggregateResult> {
  const { data, error } = await supabase.rpc("apply_report_aggregates", {
    p_report_id: reportId,
    p_month: month,
  });
  if (error) throw error;
  return (data ?? { applied: false }) as AggregateResult;
}

// Aggregate, then (best-effort) refresh the AI summaries. Throws only when the
// aggregation itself fails.
export async function runAggregation(
  report: { id: number; school_id?: number | null; teacher_id?: number | null },
  month: string
): Promise<AggregateResult> {
  const result = await applyAggregates(report.id, month);

  if (result.applied) {
    await generateRatingSummaries({
      schoolId: report.school_id ?? null,
      teacherId: report.teacher_id ?? null,
      schoolTotalReports: result.school_total_reports,
      teacherTotalReports: result.teacher_total_reports,
    });
  }

  return result;
}

// Records ONE failed processing event. Never throws; returns the new attempt
// count, or null when nothing was recorded (the report is no longer eligible,
// or the call failed).
export async function recordAggregationFailure(reportId: number): Promise<number | null> {
  try {
    const { data, error } = await supabase.rpc("record_rating_aggregation_failure", {
      p_report_id: reportId,
    });
    if (error) throw error;
    const attempts = typeof data === "number" ? data : null;
    if (attempts !== null && attempts >= MAX_AGGREGATION_ATTEMPTS) {
      console.error(
        `Report ${reportId} reached ${MAX_AGGREGATION_ATTEMPTS} failed aggregation events and needs manual attention.`
      );
    }
    return attempts;
  } catch (error) {
    console.error(`Could not record the aggregation failure for report ${reportId}:`, error);
    return null;
  }
}

// Approve route: up to two attempts. Either one succeeding records nothing; both
// failing records exactly one failed event.
export async function aggregateWithOneRetry(
  report: { id: number; school_id?: number | null; teacher_id?: number | null },
  month: string
): Promise<{ ok: true } | { ok: false; error: unknown }> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      await runAggregation(report, month);
      return { ok: true };
    } catch (error) {
      lastError = error;
      console.error(`Aggregation attempt ${attempt} failed for report ${report.id}:`, error);
    }
  }
  await recordAggregationFailure(report.id);
  return { ok: false, error: lastError };
}

// Cron repair step: published, unaggregated version-2 reports. Oldest attempt
// first with NEVER-ATTEMPTED reports before any retried one (NULLS FIRST), so a
// report that keeps failing can't starve newer ones, and reports at the cap are
// skipped (and counted so they are not forgotten).
export async function repairUnaggregatedReports(): Promise<{
  repaired: number;
  failed: number;
  capped: number;
}> {
  const summary = { repaired: 0, failed: 0, capped: 0 };

  const { data: candidates, error } = await supabase
    .from("reports")
    .select("id, school_id, teacher_id, published_at")
    .eq("rating_version", 2)
    .eq("status", 2)
    .eq("feedback_only", false)
    .not("published_at", "is", null)
    .is("rating_aggregated_at", null)
    .not("school_id", "is", null)
    .lt("rating_aggregation_attempts", MAX_AGGREGATION_ATTEMPTS)
    .order("rating_aggregation_last_attempt_at", { ascending: true, nullsFirst: true })
    .order("published_at", { ascending: true })
    .order("id", { ascending: true })
    .limit(REPAIR_BATCH_SIZE);

  if (error) {
    console.error("Rating aggregation repair query failed:", error);
  } else {
    for (const report of candidates ?? []) {
      try {
        const result = await runAggregation(report, monthOf(report.published_at));
        if (result.applied) summary.repaired++;
      } catch (repairError) {
        summary.failed++;
        console.error(`Repair of report ${report.id} failed:`, repairError);
        await recordAggregationFailure(report.id);
      }
    }
  }

  const { count: cappedCount } = await supabase
    .from("reports")
    .select("id", { count: "exact" })
    .eq("rating_version", 2)
    .eq("status", 2)
    .eq("feedback_only", false)
    .not("published_at", "is", null)
    .is("rating_aggregated_at", null)
    .not("school_id", "is", null)
    .gte("rating_aggregation_attempts", MAX_AGGREGATION_ATTEMPTS)
    .limit(0);

  summary.capped = cappedCount ?? 0;
  if (summary.capped > 0) {
    console.error(
      `${summary.capped} published report(s) have failed aggregation ${MAX_AGGREGATION_ATTEMPTS} times and need manual attention.`
    );
  }

  return summary;
}
