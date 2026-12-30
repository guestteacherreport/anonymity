// Admin: the history of a review's teacher link, and correcting it (Milestone 2).
// Only links made by an administrator can be corrected. The checks, the move of
// the teacher's counters and the audit row happen in one transaction in
// correct_report_teacher_link()
// (supabase/migrations/20261229000000_school_year_foundation.sql).

import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { requireAdmin } from "@/lib/apiAuth";
import { runAfterResponse } from "@/lib/backgroundTask";
import { scheduleSummaries } from "@/lib/ratedReportAggregation";
import { generateRatingSummaries } from "@/lib/ratingSummaries";
import { parsePositiveId } from "@/lib/reviewQuestions";

const UNAVAILABLE = "Teacher link history is not available until the school-year update is installed";

const ERRORS: Record<string, [number, string]> = {
  GTL00: [404, "Report not found"],
  GTL03: [404, "Teacher not found"],
  GTL05: [409, "There is no administrator link on this review to correct"],
  GTL06: [400, "Please give a reason for the correction"],
  GTL07: [409, "The review is already linked to that teacher"],
  GTL08: [409, "This link was changed by someone else. Close this and check the history again."],
  PGRST202: [503, UNAVAILABLE],
};

const fail = (status: number, message: string) => NextResponse.json({ success: false, message }, { status });
type Params = { params: Promise<{ id: string }> };

// GET /api/reports/[id]/teacher-link  -> { history: [...] } oldest first
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const auth = await requireAdmin();
    if (auth.response) return auth.response;

    const id = parsePositiveId((await params).id);
    if (id === null) return fail(400, "Invalid report id");

    const { data, error } = await supabase
      .from("report_teacher_link_events")
      .select(
        "id, action, previous_teacher_id, previous_teacher_name, new_teacher_id, new_teacher_name, performed_by, performed_at, had_employment_record, note"
      )
      .eq("report_id", id)
      .order("id", { ascending: true });
    if (error) {
      if (error.code === "42P01" || error.code === "PGRST205") return fail(503, UNAVAILABLE);
      console.error(`Teacher link history: report=${id}:`, error);
      return fail(500, "Could not load the history");
    }

    const userIds = [...new Set((data ?? []).map((e) => e.performed_by).filter((u) => u !== null))];
    const names = new Map<number, string>();
    if (userIds.length > 0) {
      const { data: users } = await supabase.from("users").select("id, full_name, email").in("id", userIds);
      for (const u of users ?? []) names.set(Number(u.id), u.full_name || u.email);
    }

    return NextResponse.json({
      success: true,
      history: (data ?? []).map((e) => ({
        ...e,
        performed_by_name:
          names.get(Number(e.performed_by)) ?? (e.performed_by === null ? "Unknown" : `User ${e.performed_by}`),
      })),
    });
  } catch (error) {
    console.error("Teacher link history failure:", error);
    return fail(500, "Could not load the history");
  }
}

// PATCH /api/reports/[id]/teacher-link
//   { expectedTeacherId, teacherId: number | null, note }  (null = remove the link)
export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const auth = await requireAdmin();
    if (auth.response) return auth.response;

    const id = parsePositiveId((await params).id);
    const body = await req.json().catch(() => null);
    const expected = parsePositiveId(body?.expectedTeacherId);
    // Removing must be asked for explicitly: a missing teacherId is an error.
    const remove = body?.teacherId === null;
    const teacherId = remove ? null : parsePositiveId(body?.teacherId);
    const note = typeof body?.note === "string" ? body.note.trim().slice(0, 1000) : "";
    if (id === null) return fail(400, "Invalid report id");
    if (expected === null) return fail(400, "The current teacher link is missing");
    if (!remove && teacherId === null) return fail(400, "Please select a teacher");
    if (!note) return fail(400, "Please give a reason for the correction");

    const { data, error } = await supabase.rpc("correct_report_teacher_link", {
      p_report_id: id,
      p_expected_teacher_id: expected,
      p_new_teacher_id: teacherId,
      p_user_id: parsePositiveId(auth.session.user.id),
      p_note: note,
    });
    if (error) {
      const known = ERRORS[error.code ?? ""];
      if (known) return fail(...known);
      console.error(`Correct teacher link: report=${id}:`, error);
      return fail(500, "Could not correct the link");
    }

    // The correction is committed. The previous teacher's summary was removed
    // because it may have included this review: write it again now, whatever
    // the usual schedule says. If that fails it stays empty.
    if (data?.summaries_removed) {
      runAfterResponse(`summary after correction report=${id}`, async () => {
        let total = data.previous_teacher_total_reports;
        if (total === null || total === undefined) {
          const { data: teacher } = await supabase.from("teachers").select("total_reports").eq("id", expected).maybeSingle();
          total = teacher?.total_reports ?? 0;
        }
        await generateRatingSummaries({
          schoolId: null,
          teacherId: expected,
          schoolTotalReports: null,
          teacherTotalReports: total,
          force: true,
          reportId: id,
        });
      });
    }
    if (teacherId !== null && data?.counted) {
      await scheduleSummaries(
        { id, school_id: null, teacher_id: teacherId },
        { applied: true, teacher_total_reports: data.new_teacher_total_reports, school_total_reports: null }
      );
    }

    return NextResponse.json({
      success: true,
      teacher_id: teacherId,
      message: remove ? "Teacher link removed" : "Review moved to the selected teacher",
    });
  } catch (error) {
    console.error("Correct teacher link failure:", error);
    return fail(500, "Could not correct the link");
  }
}
