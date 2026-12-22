import { supabase } from "@/lib/supabase";
import { incrementSchoolAnalytics } from "@/lib/incrementSchoolAnalytics";
import { readTeacherAnalytics, updateTeacherAnalytics } from "@/lib/updateTeacherAnalytics";
import { isFeedbackOnly } from "@/lib/feedbackOnly";
import { isLegacyReportBlocked } from "@/lib/legacyReportGate";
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

  // Feature 2.3: new-format (version 2) reports are aggregated atomically and
  // idempotently by the apply_report_aggregates() SQL function, never by the
  // legacy code below. The caller has already published the report
  // (published_at is set); a failure here leaves it eligible for the cron's
  // bounded repair step.
  if (Number(report.rating_version) === 2) {
    const result = await runAggregation(report, month ?? monthOf(new Date()), {
      deferSummaries: !!opts.onApplied,
    });
    if (result.applied) opts.onApplied?.(report, result);
    return;
  }

  // Version-1 reports are paused (lib/legacyReportGate.ts). Fails closed and
  // before touching any table, so no future caller can aggregate one by
  // accident.
  if (isLegacyReportBlocked(report)) {
    throw new Error(
      `Report ${report.id} was submitted before the new rating system and cannot be published while that pause is active`
    );
  }

  // Read the teacher's analytics BEFORE anything is written. If that read fails
  // it throws here, while no counter (monthly stats, school, teacher) has moved,
  // so a retry cannot count the report twice. A missing teacher row is not an
  // error: it comes back as null and is skipped later exactly as before.
  const teacherAnalytics = report.teacher_id
    ? { analytics: await readTeacherAnalytics(report.teacher_id) }
    : undefined;

  const {
    data: monthlyStats,
    error: monthlyError,
  } = await supabase
    .from("school_monthly_stats")
    .select("*")
    .eq("school_id", report.school_id)
    .eq("month", month)
    .maybeSingle();

  if (monthlyError) {
    throw monthlyError;
  }

  const payload = {
    school_id: report.school_id,
    month,

    total_reports:
      (monthlyStats?.total_reports || 0) + 1,

    school_yes:
      (monthlyStats?.school_yes || 0) +
      (report.return_to_school === 1 ? 1 : 0),

    school_no:
      (monthlyStats?.school_no || 0) +
      (report.return_to_school === 2 ? 1 : 0),

    school_maybe:
      (monthlyStats?.school_maybe || 0) +
      (report.return_to_school === 3 ? 1 : 0),

    teacher_yes:
      (monthlyStats?.teacher_yes || 0) +
      (report.return_to_teacher === 1 ? 1 : 0),

    teacher_no:
      (monthlyStats?.teacher_no || 0) +
      (report.return_to_teacher === 2 ? 1 : 0),

    teacher_maybe:
      (monthlyStats?.teacher_maybe || 0) +
      (report.return_to_teacher === 3 ? 1 : 0),
  };

  const { error: upsertError } =
    await supabase
      .from("school_monthly_stats")
      .upsert(payload, {
        onConflict: "school_id,month",
      });

  if (upsertError) {
    throw upsertError;
  }

  await incrementSchoolAnalytics(report);

  if (report.teacher_id) {
    await updateTeacherAnalytics(report, teacherAnalytics);
  }
}