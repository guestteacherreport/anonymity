import { supabase } from "@/lib/supabase";
import { requireAdmin } from "@/lib/apiAuth";
import { parsePositiveId } from "@/lib/reviewQuestions";
import { generateRatingSummaries, type SummaryOutcome } from "@/lib/ratingSummaries";
import { recordSummaryOutcomes, type SummaryErrors } from "@/lib/summaryFailures";

// Admin-only retry of the AI summaries that FAILED for ONE report (the failure
// is stored in reports.ai_summary_school_error / ai_summary_teacher_error and
// shown as the "AI Summary Error" button in the Admin Reports table).
//
// - Only the failed summary (school, teacher or both) is regenerated; a summary
//   that did not fail is never touched.
// - It never approves, publishes or aggregates, and never changes status,
//   published_at, rating_aggregated_at, ratings, risk or counters: its only
//   writes are schools.ai_summary / teachers.ai_summary (and only after a new
//   summary was generated successfully, so the old one is kept on failure) and
//   the three ai_summary_* failure columns of this report.
// - Eligible reports only: approved, published, counted, new-format, not
//   feedback-only.
// - Response: summaryErrors = what is STILL failing after this attempt.
//   200 success (every retried summary written, or nothing left to summarise),
//   207 one retried summary written and one failed, 502 nothing written and a
//   failure remains, 409 not eligible / nothing failed.

export const maxDuration = 120;

// Duplicate-retry protection (no database change, no queue):
//  1. inFlight - one retry per report per server instance. A second request
//     while one is running is refused before it reads or calls OpenAI.
//  2. claim - before any OpenAI call the request does an atomic compare-and-set
//     on reports.ai_summary_failed_at (the value it just read). Of several
//     requests that read the same state at the same moment - on ANY instance -
//     exactly one update matches; the rest are refused.
// Not covered without a schema change: a request on ANOTHER instance that
// starts after the claim while the first retry is still running (see the
// "Remaining risk" note in the final report for the proposed lease column).
const inFlight = new Set<number>();
const RETRY_IN_PROGRESS = {
  success: false,
  error: "A retry for this report is already running. Wait a moment, then reload the list.",
  code: "RETRY_IN_PROGRESS",
};

type Part = { status: SummaryOutcome["status"] | "not_retried"; reason?: string };
const describe = (o: SummaryOutcome | undefined): Part =>
  o ? (o.status === "written" ? { status: "written" } : { status: o.status, reason: o.reason }) : { status: "not_retried" };

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireAdmin();
    if (auth.response) return auth.response;

    const id = parsePositiveId((await params).id);
    if (id === null) {
      return Response.json({ error: "Invalid report id" }, { status: 400 });
    }

    if (inFlight.has(id)) {
      return Response.json(RETRY_IN_PROGRESS, { status: 409 });
    }
    inFlight.add(id);
    try {
      return await retryOne(id);
    } finally {
      inFlight.delete(id);
    }
  } catch (error) {
    console.error("Regenerate summaries error:", error);
    return Response.json({ error: "Failed to regenerate summaries" }, { status: 500 });
  }
}

async function retryOne(id: number): Promise<Response> {

  const { data: report, error } = await supabase
    .from("reports")
    .select(
      "id, school_id, teacher_id, status, published_at, feedback_only, rating_version, rating_aggregated_at, ai_summary_school_error, ai_summary_teacher_error, ai_summary_failed_at"
    )
    .eq("id", id)
    .maybeSingle();

  if (error) {
    return Response.json({ error: "Could not load the report" }, { status: 500 });
  }
  if (!report) {
    return Response.json({ error: "Report not found" }, { status: 404 });
  }
  if (
    report.feedback_only === true ||
    report.rating_version !== 2 ||
    report.status !== 2 ||
    !report.published_at ||
    !report.rating_aggregated_at
  ) {
    return Response.json(
      {
        error: "Summaries can only be retried for an approved, published report whose ratings are already counted",
        code: "NOT_ELIGIBLE",
      },
      { status: 409 }
    );
  }

  const current: SummaryErrors = {
    school: report.ai_summary_school_error ?? null,
    teacher: report.ai_summary_teacher_error ?? null,
  };
  const retrySchool = Boolean(current.school) && Boolean(report.school_id);
  const retryTeacher = Boolean(current.teacher) && Boolean(report.teacher_id);

  if (!retrySchool && !retryTeacher) {
    return Response.json(
      { error: "There is no failed summary to retry for this report", code: "NO_FAILED_SUMMARY", summaryErrors: current },
      { status: 409 }
    );
  }

  // Claim the retry (compare-and-set on ai_summary_failed_at, the value read
  // above). Only one of several simultaneous requests can match; it also stamps
  // the attempt time. The failure columns themselves are left untouched, so if
  // this request dies mid-way the failure stays visible.
  const seen: string | null = report.ai_summary_failed_at ?? null;
  let claimedAt = new Date().toISOString();
  if (claimedAt === seen) claimedAt = new Date(Date.now() + 1).toISOString();
  const base = supabase.from("reports").update({ ai_summary_failed_at: claimedAt }).eq("id", id);
  const { data: claimed, error: claimError } = await (
    seen === null ? base.is("ai_summary_failed_at", null) : base.eq("ai_summary_failed_at", seen)
  ).select("id");
  if (claimError) {
    console.error(`[AI_SUMMARY_RETRY_CLAIM_FAILED] report=${id}:`, claimError);
    return Response.json({ success: false, error: "Could not start the retry. Please try again." }, { status: 500 });
  }
  if (!Array.isArray(claimed) || claimed.length !== 1) {
    return Response.json(RETRY_IN_PROGRESS, { status: 409 });
  }

  // The teacher prompt quotes the current total, so read it rather than guess.
  let teacherTotal: number | null = null;
  if (retryTeacher) {
    const { data: teacher } = await supabase
      .from("teachers")
      .select("total_reports")
      .eq("id", report.teacher_id)
      .maybeSingle();
    teacherTotal = teacher?.total_reports ?? null;
  }

  const started = Date.now();
  // Passing null for a part that did not fail means it is not attempted.
  const outcome = await generateRatingSummaries({
    schoolId: retrySchool ? report.school_id : null,
    teacherId: retryTeacher ? report.teacher_id : null,
    schoolTotalReports: null,
    teacherTotalReports: teacherTotal,
    force: true,
    reportId: id,
  });
  const school = retrySchool ? outcome.school : undefined;
  const teacher = retryTeacher ? outcome.teacher : undefined;
  const attempted = [school, teacher].filter((o): o is SummaryOutcome => Boolean(o));

  console.info(
    `[AI_SUMMARY_DONE] report=${id} retry durationMs=${Date.now() - started} school=${school?.status ?? "not_retried"} teacher=${teacher?.status ?? "not_retried"}`
  );

  // Persist what happened (a retried summary that was skipped has nothing to
  // summarise, so its stale failure is cleared).
  const summaryErrors = await recordSummaryOutcomes(id, { school, teacher }, { current, clearOnSkip: true });
  const detail = { school: describe(school), teacher: describe(teacher) };

  if (summaryErrors === null) {
    return Response.json(
      {
        success: false,
        message: "The retry ran but its result could not be saved. Reload the page and try again.",
        summaryErrors: current,
        ...detail,
      },
      { status: 500 }
    );
  }

  const failedCount = attempted.filter((o) => o.status === "failed").length;
  const writtenCount = attempted.filter((o) => o.status === "written").length;

  if (failedCount === 0) {
    return Response.json({
      success: true,
      updated: writtenCount > 0,
      message: writtenCount > 0 ? "Summaries regenerated." : "There was nothing to summarise, so the error was cleared.",
      summaryErrors,
      ...detail,
    });
  }
  if (writtenCount > 0) {
    const ok = school?.status === "written" ? "school" : "teacher";
    const bad = ok === "school" ? "teacher" : "school";
    return Response.json(
      {
        success: false,
        partial: true,
        updated: true,
        message: `The ${ok} summary was updated but the ${bad} summary failed again.`,
        summaryErrors,
        ...detail,
      },
      { status: 207 }
    );
  }
  return Response.json(
    { success: false, updated: false, message: "The summary could not be regenerated.", summaryErrors, ...detail },
    { status: 502 }
  );
}
