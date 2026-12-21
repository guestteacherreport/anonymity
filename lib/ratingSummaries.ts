// Feature 2.3 - AI text summaries (schools.ai_summary / teachers.ai_summary) for
// new-format reports. Best-effort and independent of aggregation: it runs only
// after apply_report_aggregates() has committed, can never undo or skip the
// counters, and swallows its own errors.
//
// The prompts and the "first report, then every 5th" cadence are copies of the
// ones in lib/incrementSchoolAnalytics.ts and lib/updateTeacherAnalytics.ts
// (which stay unedited for legacy reports), driven by the post-update totals
// the SQL function returns.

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

function dueForSummary(total: number | null | undefined): boolean {
  return typeof total === "number" && (total === 1 || total % 5 === 0);
}

async function summariseSchool(schoolId: number) {
  const { data: recentReports } = await supabase
    .from("reports")
    .select(
      "feedback, school_comment, rating_version, rating_staff_friendliness, rating_school_cleanliness, rating_support_level, rating_school_leadership, rating_welcoming_school_environment"
    )
    .eq("school_id", schoolId)
    .eq("status", 2)
    .not("published_at", "is", null)
    .eq("feedback_only", false)
    .order("created_at", { ascending: false })
    .limit(SUMMARY_REPORT_LIMIT);

  const feedbackText =
    recentReports
      ?.map((r) =>
        [r.feedback, r.school_comment, summaryRatingsText(r, "school")]
          .filter(Boolean)
          .join("\n")
      )
      .filter(Boolean)
      .join("\n\n") || "";
  if (!feedbackText) return;

  const { data: school } = await supabase.from("schools").select("ai_summary").eq("id", schoolId).maybeSingle();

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
  if (!summary) return;

  await supabase.from("schools").update({ ai_summary: summary }).eq("id", schoolId);
}

async function summariseTeacher(teacherId: number, totalReports: number) {
  const { data: recentReports } = await supabase
    .from("reports")
    .select(
      "feedback, teacher_comment, rating_version, rating_classroom_behavior, rating_lesson_preparedness, rating_classroom_management, rating_classroom_tidiness, rating_student_engagement"
    )
    .eq("teacher_id", teacherId)
    .eq("status", 2)
    .not("published_at", "is", null)
    .eq("feedback_only", false)
    .order("created_at", { ascending: false })
    .limit(SUMMARY_REPORT_LIMIT);

  const feedbackText =
    recentReports
      ?.map((r) =>
        [r.feedback, r.teacher_comment, summaryRatingsText(r, "teacher")]
          .filter(Boolean)
          .join("\n")
      )
      .filter(Boolean)
      .join("\n\n") || "";
  if (!feedbackText.trim()) return;

  const { data: teacher } = await supabase
    .from("teachers")
    .select("ai_summary, high_risk_reports, rating_avg, risk, rating_review_count")
    .eq("id", teacherId)
    .maybeSingle();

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
  if (!summary) return;

  await supabase.from("teachers").update({ ai_summary: summary }).eq("id", teacherId);
}

export async function generateRatingSummaries(input: {
  schoolId: number | null;
  teacherId: number | null;
  schoolTotalReports: number | null | undefined;
  teacherTotalReports: number | null | undefined;
}) {
  if (input.schoolId && dueForSummary(input.schoolTotalReports)) {
    try {
      await summariseSchool(input.schoolId);
    } catch (error) {
      console.error("School summary generation failed:", error);
    }
  }

  if (input.teacherId && dueForSummary(input.teacherTotalReports)) {
    try {
      await summariseTeacher(input.teacherId, input.teacherTotalReports as number);
    } catch (error) {
      console.error("Teacher summary generation failed:", error);
    }
  }
}
