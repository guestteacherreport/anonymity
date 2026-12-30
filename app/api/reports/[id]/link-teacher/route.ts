// Admin: link a review that has no teacher record to a teacher (Milestone 2).
// Everything that must be atomic - the checks, the link, the teacher's counters
// and the record of who did it and why - happens in link_report_teacher()
// (supabase/migrations/20261229000000_school_year_foundation.sql).

import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { requireAdmin } from "@/lib/apiAuth";
import { scheduleSummaries } from "@/lib/ratedReportAggregation";
import { parsePositiveId } from "@/lib/reviewQuestions";

const ERRORS: Record<string, [number, string]> = {
  GTL00: [404, "Report not found"],
  GTL01: [409, "This review is already linked to a teacher"],
  GTL02: [409, "Feedback-only submissions are not linked to teachers"],
  GTL03: [404, "Teacher not found"],
  GTL04: [400, "There is no record of this teacher at that school in that year. Describe your evidence to link them."],
  // Function not there: the migration has not been applied.
  PGRST202: [503, "Linking teachers is not available until the school-year update is installed"],
};

const fail = (status: number, message: string) => NextResponse.json({ success: false, message }, { status });

// POST /api/reports/[id]/link-teacher  { teacherId, note? }
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireAdmin();
    if (auth.response) return auth.response;

    const id = parsePositiveId((await params).id);
    const body = await req.json().catch(() => null);
    const teacherId = parsePositiveId(body?.teacherId);
    if (id === null) return fail(400, "Invalid report id");
    if (teacherId === null) return fail(400, "Please select a teacher");
    const note = typeof body?.note === "string" ? body.note.trim().slice(0, 1000) : "";

    const { data, error } = await supabase.rpc("link_report_teacher", {
      p_report_id: id,
      p_teacher_id: teacherId,
      p_user_id: parsePositiveId(auth.session.user.id),
      p_note: note || null,
    });
    if (error) {
      const known = ERRORS[error.code ?? ""];
      if (known) return fail(...known);
      console.error(`Link teacher: report=${id} teacher=${teacherId}:`, error);
      return fail(500, "Could not link the teacher");
    }

    // The link is committed. A counted review changes the teacher's totals, so
    // their summary follows the usual schedule (the school's is unchanged).
    if (data?.counted) {
      await scheduleSummaries(
        { id, school_id: null, teacher_id: teacherId },
        { applied: true, teacher_total_reports: data.teacher_total_reports, school_total_reports: null }
      );
    }

    return NextResponse.json({
      success: true,
      counted: Boolean(data?.counted),
      message: "Teacher linked to this review",
    });
  } catch (error) {
    console.error("Link teacher failure:", error);
    return fail(500, "Could not link the teacher");
  }
}
