// Feature 2.3 - AI text summaries (schools.ai_summary / teachers.ai_summary) for
// new-format reports. Best-effort and independent of aggregation: it runs only
// after apply_report_aggregates() has committed, can never undo or skip the
// counters, and swallows its own errors.
//
// The
// refresh schedule is new-format only (see dueForSummary) and is driven by the
// post-update totals the SQL function returns - the school and the teacher each
// follow their own total.
//
// Source data is strictly separated: the school summary reads only the five
// school answers + the report's feedback + school_comment; the teacher summary
// reads only the five teacher answers + the report's feedback + teacher_comment.
// (reports.feedback is the single "Write Feedback" field of the form; there is
// no separate school / teacher feedback column.)

import { supabase } from "@/lib/supabase";
import { openai } from "@/lib/openai";
import { getOpenAIModel } from "@/lib/openaiModel";
import { parseJsonOutput } from "@/lib/openaiJson";
import { formatAggregateRatingForPrompt, summaryRatingsText } from "@/lib/reviewQuestions";

// How many of the newest eligible reports feed one AI summary (teacher and
// school, legacy and new-format paths). Was 5; the refresh cadence below is
// unchanged.
export const SUMMARY_REPORT_LIMIT = 10;

// The teacher's stored, already-calculated aggregate (teachers.rating_avg /
// risk / rating_review_count, written by apply_report_aggregates before this
// runs). It is passed to the prompt as read-only context: nothing is
// recalculated here and no extra reports are scanned. Returns null (the prompt
// then omits the block) unless the row has new-format ratings and a valid risk.
const RISK_LABELS = ["Low", "Medium", "High"];
export function teacherAggregateContext(
  teacher: { rating_avg?: unknown; risk?: unknown; rating_review_count?: unknown } | null | undefined
): { average: string; risk: string; count: number } | null {
  const count = Number(teacher?.rating_review_count);
  const average = formatAggregateRatingForPrompt(teacher?.rating_avg as number | string | null | undefined);
  const risk = typeof teacher?.risk === "string" ? teacher.risk : "";
  if (!Number.isInteger(count) || count <= 0 || !average || !RISK_LABELS.includes(risk)) return null;
  return { average, risk, count };
}

// Refresh schedule, per school and per teacher (each uses its own total):
// the FIRST summary when the total reaches 2, then one refresh for every 3
// further reports - totals 2, 5, 8, 11, 14, ... Total 1 never generates one.
export const SUMMARY_FIRST_AT = 2;
export const SUMMARY_EVERY = 3;

export function dueForSummary(total: number | null | undefined): boolean {
  return (
    typeof total === "number" &&
    Number.isInteger(total) &&
    total >= SUMMARY_FIRST_AT &&
    (total - SUMMARY_FIRST_AT) % SUMMARY_EVERY === 0
  );
}

// What happened to one summary. "failed" is a real problem (database error,
// AI error, invalid / empty AI output); "skipped" is a legitimate reason not to
// write one (nothing to summarise, not due this time). Neither ever changes an
// existing summary.
export type SummaryOutcome =
  | { status: "written" }
  | { status: "skipped"; reason: string }
  | { status: "failed"; reason: string };

const failed = (reason: string): SummaryOutcome => ({ status: "failed", reason });
const dbReason = (what: string, error: { message?: string }) => `${what}: ${error.message ?? "database error"}`;

// Without yearId: the lifetime summary on the school / teacher row. With it: the
// summary of that one school year, built only from that year's reports and kept
// on the year's statistics row. Both use the same eligibility as the public
// counts and ratings: published, approved, new-format, not feedback-only.
async function summariseSchool(schoolId: number, yearId?: number): Promise<SummaryOutcome> {
  let reportsQuery = supabase
    .from("reports")
    .select(
      "feedback, school_comment, rating_version, rating_staff_friendliness, rating_school_cleanliness, rating_support_level, rating_school_leadership, rating_welcoming_school_environment"
    )
    .eq("school_id", schoolId)
    .eq("status", 2)
    .not("published_at", "is", null)
    .eq("feedback_only", false)
    .eq("rating_version", 2);
  if (yearId) reportsQuery = reportsQuery.eq("school_year_id", yearId);
  const { data: recentReports, error: reportsError } = await reportsQuery
    .order("created_at", { ascending: false })
    .limit(SUMMARY_REPORT_LIMIT);
  if (reportsError) return failed(dbReason("could not read the school's reports", reportsError));

  const feedbackText =
    recentReports
      ?.map((r) =>
        [r.feedback, r.school_comment, summaryRatingsText(r, "school")]
          .filter(Boolean)
          .join("\n")
      )
      .filter(Boolean)
      .join("\n\n") || "";
  if (!feedbackText) return { status: "skipped", reason: "no published feedback to summarise" };

  const { data: school, error: schoolError } = yearId
    ? await supabase.from("school_year_stats").select("ai_summary").eq("school_id", schoolId).eq("school_year_id", yearId).maybeSingle()
    : await supabase.from("schools").select("ai_summary").eq("id", schoolId).maybeSingle();
  if (schoolError) return failed(dbReason("could not read the school", schoolError));

  const response = await openai.responses.create({
    model: getOpenAIModel(),
    input: `Generate an updated school feedback using the existing feedback and the latest guest teacher feedback.

                        Existing Feedback:
${school?.ai_summary || "No existing feedback"}

        Latest Feedback:
        ${feedbackText}

        Rules:
        - Write exactly 1 sentence.
        - If Existing Feedback is "No existing feedback", generate the feedback using only the latest feedback.
        - Do not mention the existence or absence of a previous feedback.
        - Do not reference "existing feedback", "previous feedback", or "latest feedback" in the output.
        - Maximum 20 words.
        - Highlight strengths first.
        - Do not mention individual incidents unless they appear repeatedly.
        - Each report may include its star answers. Use them only to judge tone and what stood out; never state star values.
        - Do not mention report guest teacher, counts, ratings, percentages, risk levels, or statistics.
        - Avoid robotic wording
        - No bullet points, no semicolon
        - No quotes

        Return JSON only:

        {
          "summary": ""
        }
        `,
  });

  // Same strict reading as the teacher summary: only a non-empty string
  // "summary" inside valid JSON is saved. Anything else (invalid JSON, a
  // refusal, a missing / empty / non-string summary) throws or is skipped, so
  // raw model output is never saved and the existing summary is kept.
  const parsed = parseJsonOutput(response.output_text).summary;
  const summary = typeof parsed === "string" && parsed.trim() ? parsed : null;
  if (!summary) return failed("the AI returned no usable summary (missing, empty or not text)");

  const { data: updated, error: writeError } = yearId
    ? await supabase.from("school_year_stats").update({ ai_summary: summary }).eq("school_id", schoolId).eq("school_year_id", yearId).select("school_id")
    : await supabase.from("schools").update({ ai_summary: summary }).eq("id", schoolId).select("id");
  if (writeError) return failed(dbReason("could not save the school summary", writeError));
  // Written only if exactly the intended row was updated.
  if (!Array.isArray(updated) || updated.length !== 1) {
    return failed(`the school summary was not saved: ${Array.isArray(updated) ? updated.length : 0} rows updated, expected 1`);
  }
  return { status: "written" };
}

// The newest admin correction that took a review away from this teacher (0 =
// none; null = corrections are not installed). Read before the reviews, so a
// summary written from reviews that have since been removed is never saved.
async function correctionMark(teacherId: number): Promise<{ mark: number | null } | { error: string }> {
  const { data, error } = await supabase
    .from("report_teacher_link_events")
    .select("id")
    .eq("previous_teacher_id", teacherId)
    .order("id", { ascending: false })
    .limit(1);
  if (error) {
    if (error.code === "42P01" || error.code === "PGRST205") return { mark: null };
    return { error: dbReason("could not check the teacher's link corrections", error) };
  }
  return { mark: Number(data?.[0]?.id ?? 0) };
}

// Across every school the teacher has linked reviews at.
async function summariseTeacher(teacherId: number, totalReports: number, yearId?: number): Promise<SummaryOutcome> {
  const correction = await correctionMark(teacherId);
  if ("error" in correction) return failed(correction.error);

  let reportsQuery = supabase
    .from("reports")
    .select(
      "feedback, teacher_comment, rating_version, rating_classroom_behavior, rating_lesson_preparedness, rating_classroom_management, rating_classroom_tidiness, rating_student_engagement"
    )
    .eq("teacher_id", teacherId)
    .eq("status", 2)
    .not("published_at", "is", null)
    .eq("feedback_only", false)
    .eq("rating_version", 2);
  if (yearId) reportsQuery = reportsQuery.eq("school_year_id", yearId);
  const { data: recentReports, error: reportsError } = await reportsQuery
    .order("created_at", { ascending: false })
    .limit(SUMMARY_REPORT_LIMIT);
  if (reportsError) return failed(dbReason("could not read the teacher's reports", reportsError));

  const feedbackText =
    recentReports
      ?.map((r) =>
        [r.feedback, r.teacher_comment, summaryRatingsText(r, "teacher")]
          .filter(Boolean)
          .join("\n")
      )
      .filter(Boolean)
      .join("\n\n") || "";
  if (!feedbackText.trim()) return { status: "skipped", reason: "no published feedback to summarise" };

  const teacherColumns = "ai_summary, high_risk_reports, rating_avg, risk, rating_review_count";
  const { data: teacher, error: teacherError } = yearId
    ? await supabase.from("teacher_year_stats").select(teacherColumns).eq("teacher_id", teacherId).eq("school_year_id", yearId).maybeSingle()
    : await supabase.from("teachers").select(teacherColumns).eq("id", teacherId).maybeSingle();
  if (teacherError) return failed(dbReason("could not read the teacher", teacherError));

  const aggregate = teacherAggregateContext(teacher);
  const aggregateStats = aggregate
    ? `Overall Teacher Rating (all ${aggregate.count} eligible published ratings to date): ${aggregate.average} out of 5
Overall Risk Level: ${aggregate.risk}
`
    : "";
  const aggregateRules = aggregate
    ? `
Overall rating context:
- The overall rating and risk level above cover every eligible published rating to date, not only the reports in Feedback. Use them as historical context, never as a replacement for the recent feedback.
- Keep the summary broadly consistent with that overall picture.
- Report the recurring positive and negative themes that actually appear in the Feedback, honestly and in proportion.
- Do not hide genuine concerns to make a strongly rated teacher sound perfect.
- Do not invent concerns the Feedback does not support just because the overall rating is lower.
- If the recent Feedback clearly differs from the overall rating, say so plainly, for example that recent feedback has been more positive or more critical than the longer-term picture.
- Never say the rating or risk is based on only the latest reports.
- Do not mention the risk level, rating calculations, thresholds or rating scores.
`
    : "";

  const response = await openai.responses.create({
    model: getOpenAIModel(),
    input: `
Generate a concise administrator-facing teacher risk summary.

Statistics:
Total Reports: ${totalReports}
High Risk Reports: ${teacher?.high_risk_reports ?? 0}
${aggregateStats}Existing Feedback: ${teacher?.ai_summary || "No existing summary"}

Feedback:
${feedbackText}

Instructions:
- Write 1-2 sentences.
- Each report may include its star answers. Use them only to judge tone and what stood out; never state star values.
- If Existing Summary is "No existing summary", generate the summary using only the latest feedback.
- Focus on recurring concerns and patterns.
- Mention classroom management, student behavior, professionalism, preparation, or safety concerns when applicable.
- Include overall trend information using the report statistics.
- Use simple and professional language.
- Do not mention individual incidents.
- If concerns appear across multiple reports, describe them as recurring or repeated.
- Maximum 40 words.
${aggregateRules}
Return JSON only:

{
  "summary": ""
}
`,
  });

  const parsed = parseJsonOutput(response.output_text).summary;
  const summary = typeof parsed === "string" && parsed.trim() ? parsed : null;
  if (!summary) return failed("the AI returned no usable summary (missing, empty or not text)");

  if (correction.mark !== null) {
    // Checked and saved in one transaction by the database.
    const { data: rows, error: saveError } = await supabase.rpc("save_teacher_summary", {
      p_teacher_id: teacherId,
      p_year_id: yearId ?? null,
      p_summary: summary,
      p_seen_correction: correction.mark,
    });
    if (saveError) return failed(dbReason("could not save the teacher summary", saveError));
    if (rows === -1) return { status: "skipped", reason: "a review was removed from this teacher while the summary was being written" };
    if (rows !== 1) return failed(`the teacher summary was not saved: ${rows} rows updated, expected 1`);
    return { status: "written" };
  }

  const { data: updated, error: writeError } = yearId
    ? await supabase.from("teacher_year_stats").update({ ai_summary: summary }).eq("teacher_id", teacherId).eq("school_year_id", yearId).select("teacher_id")
    : await supabase.from("teachers").update({ ai_summary: summary }).eq("id", teacherId).select("id");
  if (writeError) return failed(dbReason("could not save the teacher summary", writeError));
  // Written only if exactly the intended row was updated.
  if (!Array.isArray(updated) || updated.length !== 1) {
    return failed(`the teacher summary was not saved: ${Array.isArray(updated) ? updated.length : 0} rows updated, expected 1`);
  }
  return { status: "written" };
}

export type SummaryOutcomes = { school: SummaryOutcome; teacher: SummaryOutcome };

export const summariesFailed = (o: SummaryOutcomes) => o.school.status === "failed" || o.teacher.status === "failed";

// Runs the school and teacher summaries independently and returns what happened
// to each. It never throws (so aggregation can never be affected) and never
// hides a failure: every failure is logged here with the ids and the reason, and
// returned. `force` skips the refresh schedule (dueForSummary); it is used
// only by the manual regenerate route. `reportId` is for log lines only.
export async function generateRatingSummaries(input: {
  schoolId: number | null;
  teacherId: number | null;
  schoolTotalReports: number | null | undefined;
  teacherTotalReports: number | null | undefined;
  force?: boolean;
  reportId?: number | null;
}): Promise<SummaryOutcomes> {
  const ids = `report=${input.reportId ?? "-"} school=${input.schoolId ?? "-"} teacher=${input.teacherId ?? "-"}`;

  const run = async (
    part: "school" | "teacher",
    id: number | null,
    total: number | null | undefined,
    work: () => Promise<SummaryOutcome>
  ): Promise<SummaryOutcome> => {
    let outcome: SummaryOutcome;
    if (!id) outcome = { status: "skipped", reason: `no ${part}` };
    else if (!input.force && !dueForSummary(total)) outcome = { status: "skipped", reason: "not due yet" };
    else {
      try {
        outcome = await work();
      } catch (error) {
        outcome = failed(error instanceof Error ? error.message : String(error));
      }
    }
    if (outcome.status === "failed") {
      console.error(`[AI_SUMMARY_FAILED] ${ids} part=${part} reason=${outcome.reason}`);
    } else if (outcome.status === "skipped" && outcome.reason !== "not due yet" && outcome.reason !== `no ${part}`) {
      console.info(`[AI_SUMMARY_SKIPPED] ${ids} part=${part} reason=${outcome.reason}`);
    }
    return outcome;
  };

  const school = await run("school", input.schoolId, input.schoolTotalReports, () => summariseSchool(input.schoolId as number));
  const teacher = await run("teacher", input.teacherId, input.teacherTotalReports, () =>
    summariseTeacher(input.teacherId as number, input.teacherTotalReports as number)
  );
  return { school, teacher };
}

// The per-year summaries for one counted report, on the same refresh schedule
// but against that year's total. Does nothing until school years are set up
// (the report has no year, or the column does not exist yet). Best-effort and
// log-only: the retry button covers the lifetime summaries, not these.
export async function generateYearSummaries(
  reportId: number,
  parts: { school: boolean; teacher: boolean } = { school: true, teacher: true }
): Promise<void> {
  try {
    const { data: report } = await supabase
      .from("reports")
      .select("school_id, teacher_id, school_year_id")
      .eq("id", reportId)
      .maybeSingle();
    const yearId = report?.school_year_id;
    if (!yearId) return;

    const targets = [
      { part: "school", id: parts.school ? report.school_id : null, table: "school_year_stats", column: "school_id" },
      { part: "teacher", id: parts.teacher ? report.teacher_id : null, table: "teacher_year_stats", column: "teacher_id" },
    ] as const;
    for (const target of targets) {
      if (!target.id) continue;
      try {
        const { data: stats } = await supabase
          .from(target.table)
          .select("total_reports")
          .eq(target.column, target.id)
          .eq("school_year_id", yearId)
          .maybeSingle();
        if (!dueForSummary(stats?.total_reports)) continue;
        const outcome =
          target.part === "school"
            ? await summariseSchool(target.id, yearId)
            : await summariseTeacher(target.id, Number(stats?.total_reports), yearId);
        if (outcome.status === "failed") {
          console.error(`[AI_SUMMARY_FAILED] report=${reportId} year=${yearId} part=${target.part} reason=${outcome.reason}`);
        }
      } catch (error) {
        console.error(`[AI_SUMMARY_FAILED] report=${reportId} year=${yearId} part=${target.part} reason=${error instanceof Error ? error.message : String(error)}`);
      }
    }
  } catch (error) {
    console.error(`[AI_SUMMARY_FAILED] report=${reportId} year summaries: ${error instanceof Error ? error.message : String(error)}`);
  }
}
