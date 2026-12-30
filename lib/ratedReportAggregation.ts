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

import { runAfterResponse } from "@/lib/backgroundTask";
import { supabase } from "@/lib/supabase";
import { dueForSummary, generateRatingSummaries, generateYearSummaries, summariesFailed } from "@/lib/ratingSummaries";
import { NOT_SCHEDULED_REASON, recordSummaryOutcomes } from "@/lib/summaryFailures";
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

export type ReportRef = { id: number; school_id?: number | null; teacher_id?: number | null };

function summaryInputFor(report: ReportRef, result: AggregateResult) {
  return {
    schoolId: report.school_id ?? null,
    teacherId: report.teacher_id ?? null,
    schoolTotalReports: result.school_total_reports,
    teacherTotalReports: result.teacher_total_reports,
  };
}

// Run the summaries and make the outcome visible. generateRatingSummaries never
// throws and logs each failure itself ([AI_SUMMARY_FAILED] ... part=... reason=...);
// this adds one line with the duration and the outcome of both parts. Nothing
// here can reach aggregation: it runs only after the counting has committed.
export async function runSummariesLogged(report: ReportRef, result: AggregateResult): Promise<void> {
  const started = Date.now();
  const ids = `report=${report.id} school=${report.school_id ?? "-"} teacher=${report.teacher_id ?? "-"}`;
  try {
    const outcome = await generateRatingSummaries({ ...summaryInputFor(report, result), reportId: report.id });
    // Persist any failure so the admin can see it (and retry) after a refresh.
    // Never throws and writes only the three ai_summary_* columns.
    await recordSummaryOutcomes(report.id, outcome);
    const line = `[AI_SUMMARY_DONE] ${ids} durationMs=${Date.now() - started} school=${outcome.school.status} teacher=${outcome.teacher.status}`;
    if (summariesFailed(outcome)) console.error(line);
    else console.info(line);
  } catch (error) {
    console.error(`[AI_SUMMARY_FAILED] ${ids} durationMs=${Date.now() - started} reason=${error instanceof Error ? error.message : String(error)}`);
  }
  // Never throws.
  await generateYearSummaries(report.id, { school: report.school_id != null, teacher: report.teacher_id != null });
}

// The summaries could not even be started: record a failure for each part that
// was due, so the admin sees the button (parts not due this time are not
// failures). Awaited so the write finishes before the response; never throws.
async function recordNotScheduled(report: ReportRef, result: AggregateResult): Promise<void> {
  console.error(
    `[AI_SUMMARY_FAILED] report=${report.id} school=${report.school_id ?? "-"} teacher=${report.teacher_id ?? "-"}: could not be scheduled`
  );
  const failed = { status: "failed", reason: NOT_SCHEDULED_REASON } as const;
  await recordSummaryOutcomes(report.id, {
    ...(report.school_id && dueForSummary(result.school_total_reports) ? { school: failed } : {}),
    ...(report.teacher_id && dueForSummary(result.teacher_total_reports) ? { teacher: failed } : {}),
  });
}

// Schedule the summaries to run after the response. Returns false (and logs)
// when scheduling is impossible (and records the failure). Never throws.
export async function scheduleSummaries(report: ReportRef, result: AggregateResult): Promise<boolean> {
  if (!result.applied) return true;
  const ok = runAfterResponse(`summaries report=${report.id}`, () => runSummariesLogged(report, result));
  if (!ok) await recordNotScheduled(report, result);
  return ok;
}

// Cron variant: ONE after-response task runs the summaries of every report the
// run just counted, one report at a time (same order they were counted), so a
// big batch can't fan out into unbounded parallel OpenAI calls. Each report goes
// through the same runSummariesLogged as everywhere else (outcomes, logging and
// failure recording). If the task can't be scheduled, every report that had a
// due summary gets the same "could not be started" failure. Never throws.
export async function scheduleSummariesBatch(
  items: { report: ReportRef; result: AggregateResult }[]
): Promise<boolean> {
  const applied = items.filter((i) => i.result.applied);
  if (applied.length === 0) return true;
  const ok = runAfterResponse(`summaries batch reports=${applied.length}`, async () => {
    for (const { report, result } of applied) await runSummariesLogged(report, result);
  });
  if (!ok) for (const { report, result } of applied) await recordNotScheduled(report, result);
  return ok;
}

// Aggregate, then (best-effort) refresh the AI summaries. Throws only when the
// aggregation itself fails.
// deferSummaries (request handlers): return as soon as the ratings are counted
// and DO NOT touch summaries here; the caller schedules them with
// scheduleSummaries() once aggregation is known to have succeeded, so a
// scheduling problem can never look like an aggregation failure. Cron/repair
// keep the default (wait).
export async function runAggregation(
  report: ReportRef,
  month: string,
  opts: { deferSummaries?: boolean } = {}
): Promise<AggregateResult> {
  const result = await applyAggregates(report.id, month);
  if (result.applied && !opts.deferSummaries) {
    await runSummariesLogged(report, result);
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
  report: ReportRef,
  month: string,
  opts: { deferSummaries?: boolean } = {}
): Promise<{ ok: true; result: AggregateResult } | { ok: false; error: unknown }> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= 2; attempt++) {
    let result: AggregateResult;
    try {
      result = await runAggregation(report, month, opts);
    } catch (error) {
      lastError = error;
      console.error(`Aggregation attempt ${attempt} failed for report ${report.id}:`, error);
      continue;
    }
    // Aggregation is committed. Anything below is outside the retry loop.
    if (opts.deferSummaries) await scheduleSummaries(report, result);
    return { ok: true, result };
  }
  await recordAggregationFailure(report.id);
  return { ok: false, error: lastError };
}

// Cron repair step: published, unaggregated version-2 reports. Oldest attempt
// first with NEVER-ATTEMPTED reports before any retried one (NULLS FIRST), so a
// report that keeps failing can't starve newer ones, and reports at the cap are
// skipped (and counted so they are not forgotten).
// onApplied (cron): when given, summaries are NOT run inline; each newly counted
// report is handed to the callback so the caller can schedule them together.
export async function repairUnaggregatedReports(
  opts: { onApplied?: (report: ReportRef, result: AggregateResult) => void } = {}
): Promise<{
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
        const result = await runAggregation(report, monthOf(report.published_at), {
          deferSummaries: !!opts.onApplied,
        });
        if (result.applied) {
          summary.repaired++;
          opts.onApplied?.(report, result);
        }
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
