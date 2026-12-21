import { supabase } from "@/lib/supabase";
import { openai } from "@/lib/openai";
import { getOpenAIModel } from "@/lib/openaiModel";
import { SUMMARY_REPORT_LIMIT } from "@/lib/ratingSummaries";
import { ObjectType } from "./types";

// The columns the analytics calculation needs.
export const TEACHER_ANALYTICS_COLUMNS =
  "total_reports,rating_review_count,high_risk_reports,avg_rating,ai_summary,return_to_teacher_percentage,teacher_yes,teacher_no,teacher_maybe";

export type TeacherAnalyticsRow = {
  total_reports: number | null;
  rating_review_count: number | null;
  high_risk_reports: number | null;
  avg_rating: number | null;
  ai_summary: string | null;
  return_to_teacher_percentage: number | null;
  teacher_yes: number | null;
  teacher_no: number | null;
  teacher_maybe: number | null;
} | null;

// Reads the teacher's current analytics. A failed read THROWS: it must never be
// mistaken for "no teacher row / first report", which would overwrite the
// teacher's real counters. A genuinely missing row is NOT an error
// (maybeSingle() returns data: null without one) and is returned as null, so a
// dangling teacher reference behaves exactly as before.
export async function readTeacherAnalytics(teacherId: number | string): Promise<TeacherAnalyticsRow> {
  const { data, error } = await supabase
    .from("teachers")
    .select(TEACHER_ANALYTICS_COLUMNS)
    .eq("id", teacherId)
    .maybeSingle();

  if (error) {
    throw new Error(`Could not read teacher analytics for teacher ${teacherId}: ${error.message}`);
  }
  return data as TeacherAnalyticsRow;
}

// `preloaded` lets the caller read the teacher BEFORE it changes anything else
// (publishReport does this so a failed teacher read is found before the school
// counters move). It is wrapped so "not supplied" can be told apart from
// "supplied, and the row does not exist" (analytics: null).
export async function updateTeacherAnalytics(
  report: ObjectType,
  preloaded?: { analytics: TeacherAnalyticsRow }
) {
  if (!report.teacher_id) return;

  const teacherId = report.teacher_id;
  let risk = "N/A";

  const analytics = preloaded ? preloaded.analytics : await readTeacherAnalytics(teacherId);

  const currentReports = analytics?.total_reports || 0;
  const currentAvg = analytics?.avg_rating || 0;

  const totalReports = currentReports + 1;

  // Feature 2.3: total_reports also counts new-format (version 2) reports,
  // which never touch avg_rating. avg_rating is weighted only by the number of
  // legacy reports behind it. Until the first new-format report exists
  // rating_review_count is 0 and this is exactly the original calculation.
  const newFormatCount = Number(analytics?.rating_review_count || 0);
  const legacyReports = Math.max(0, currentReports - newFormatCount);


  const highRiskReports =
    (analytics?.high_risk_reports || 0) +
    (report.return_to_teacher === 2 ? 1 : 0);


  // Convert return_to_teacher to rating
  const newRating =
    report.return_to_teacher === 1
      ? 5 // Yes
      : report.return_to_teacher === 3
        ? 3 // Maybe
        : 0; // No

  const avgRating = Number(
    (
      (currentAvg * legacyReports + newRating) /
      (legacyReports + 1)
    ).toFixed(2)
  );


  if (avgRating >= 4) {
    risk = "Low";
  } else if (avgRating >= 3) {
    risk = "Medium";
  } else {
    risk = "High";
  }

  // Once new-format ratings exist, risk belongs to the new two-decimal Teacher
  // Rating (apply_report_aggregates) and is left alone here.
  const riskUpdate = newFormatCount === 0 ? { risk } : {};

  // =========================
  // RETURN TO TEACHER %
  // =========================

  const currentReturnScore =
    (analytics?.return_to_teacher_percentage || 0) *
    currentReports;

  const newReturnScore =
    report.return_to_teacher === 1
      ? 100
      : report.return_to_teacher === 3
        ? 50
        : 0;


  const returnToTeacherPercentage =
    (currentReturnScore +
      newReturnScore) /
    totalReports;

  // Generate summary on first report and every 5 reports thereafter. The
  // summary is optional: no feedback text, or a failure while generating it,
  // only means ai_summary is left as it was. The required analytics below are
  // always written.
  let summaryUpdate: { ai_summary: string | null } | null = null;

  if (
    totalReports === 1 ||
    totalReports % 5 === 0
  ) {
    try {

      const { data: recentReports } =
        await supabase
          .from("reports")
          .select(
            "feedback, teacher_comment, AI_teacherIssues, AI_teacherStrength"
          )
          .eq("teacher_id", teacherId)
          .eq("status", 2)
          .eq("feedback_only", false)
          .order("created_at", {
            ascending: false,
          })
          .limit(SUMMARY_REPORT_LIMIT);



      const feedbackText =
        recentReports
          ?.map((r) =>
            [
              r.feedback,
              r.teacher_comment,
              ...(r.AI_teacherIssues || []),
              ...(r.AI_teacherStrength || []),
            ]
              .filter(Boolean)
              .join("\n")
          )
          .filter(Boolean)
          .join("\n\n") || "";

      if (feedbackText.trim()) {
        const response =
          await openai.responses.create({
            model: getOpenAIModel(),

            input: `
Generate a concise administrator-facing teacher risk summary.

Statistics:
Total Reports: ${totalReports}
High Risk Reports: ${highRiskReports}
Existing Feedback: ${analytics?.ai_summary || "No existing summary"}

Feedback:
${feedbackText}

Instructions:
- Write 1-2 sentences.
- If Existing Summary is "No existing summary", generate the summary using only the latest feedback.
- Focus on recurring concerns and patterns.
- Mention classroom management, student behavior, professionalism, preparation, or safety concerns when applicable.
- Include overall trend information using the report statistics.
- Use simple and professional language.
- Do not mention individual incidents.
- If concerns appear across multiple reports, describe them as recurring or repeated.
- Maximum 40 words.

Return JSON only:

{
  "summary": ""
}
`
          });

        const result = JSON.parse(
          response.output_text
        );

        summaryUpdate = { ai_summary: result.summary || null };
      }
    } catch (error) {
      console.error(
        "Teacher summary generation failed:",
        error
      );
    }
  }

  await supabase
    .from("teachers")
    .update({
      ...(summaryUpdate ?? {}),
      total_reports: totalReports,
      high_risk_reports: highRiskReports,
      high_risk_percentage:
        (highRiskReports / totalReports) * 100,
      avg_rating: avgRating,
      ...riskUpdate,
      return_to_teacher_percentage: returnToTeacherPercentage,
      teacher_yes:
        (analytics?.teacher_yes || 0) +
        (report.return_to_teacher === 1 ? 1 : 0),

      teacher_no:
        (analytics?.teacher_no || 0) +
        (report.return_to_teacher === 2 ? 1 : 0),

      teacher_maybe:
        (analytics?.teacher_maybe || 0) +
        (report.return_to_teacher === 3 ? 1 : 0),
    })
    .eq("id", teacherId);

  if (summaryUpdate) {
    console.log(
      `Teacher summary updated for ${teacherId}`
    );
  }
}
