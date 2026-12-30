// Admin: corrects a school entered by mistake (not a transfer). The checks, the
// move and the audit copy happen in one transaction in correct_teacher_school()
// (supabase/migrations/20261229000000_school_year_foundation.sql).

import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { requireAdmin } from "@/lib/apiAuth";
import { parsePositiveId } from "@/lib/reviewQuestions";

const UNAVAILABLE = "School corrections are not available until the school-year update is installed";
const TRANSFER_INSTEAD = "If the teacher really moved, edit the teacher and change the school: that keeps the history.";

const ERRORS: Record<string, [number, string]> = {
  GTC00: [404, "Teacher not found"],
  GTC01: [409, "School years are not set up, so there is no history to correct. Edit the teacher instead."],
  GTC02: [400, "Please give a reason for the correction"],
  GTC03: [409, "This teacher's school has changed. Reload the page and check again."],
  GTC04: [409, `Reviews link this teacher to the current school, so it can't be removed. ${TRANSFER_INSTEAD}`],
  GTC05: [409, `Calendar events link this teacher to the current school. Remove or move them first. ${TRANSFER_INSTEAD}`],
  GTC06: [409, `The current school is also in this teacher's history for another year. ${TRANSFER_INSTEAD}`],
  GTC07: [409, "A teacher with this name is already at that school. Check it isn't the same person."],
  GTC08: [400, "Choose a different, existing school"],
  "55P03": [503, "The system is busy. Nothing was changed; try again."],
  PGRST202: [503, UNAVAILABLE],
};

const fail = (status: number, message: string) => NextResponse.json({ success: false, message }, { status });

// POST /api/admin/teachers/[id]/correct-school  { expectedSchoolId, schoolId, reason }
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireAdmin();
    if (auth.response) return auth.response;

    const id = parsePositiveId((await params).id);
    const body = await req.json().catch(() => null);
    const expected = parsePositiveId(body?.expectedSchoolId);
    const schoolId = parsePositiveId(body?.schoolId);
    const reason = typeof body?.reason === "string" ? body.reason.trim().slice(0, 1000) : "";
    if (id === null) return fail(400, "Invalid teacher id");
    if (expected === null) return fail(400, "The current school is missing");
    if (schoolId === null) return fail(400, "Please select the correct school");
    if (!reason) return fail(400, "Please give a reason for the correction");

    const { error } = await supabase.rpc("correct_teacher_school", {
      p_teacher_id: id,
      p_expected_school_id: expected,
      p_new_school_id: schoolId,
      p_user_id: parsePositiveId(auth.session.user.id),
      p_reason: reason,
    });
    if (error) {
      const known = ERRORS[error.code ?? ""];
      if (known) return fail(...known);
      console.error(`Correct teacher school: teacher=${id}:`, error);
      return fail(500, "Could not confirm the correction. Reload the page before trying again.");
    }
    return NextResponse.json({ success: true, message: "School corrected" });
  } catch (error) {
    console.error("Correct teacher school failure:", error);
    return fail(500, "Could not confirm the correction. Reload the page before trying again.");
  }
}
