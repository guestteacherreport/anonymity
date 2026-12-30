import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { requireAdmin } from "@/lib/apiAuth";
import { parseTeacherStatus } from "@/lib/function";
import { parseTeacherIdParam, updateTeacher } from "@/lib/adminTeachers";

type Ctx = { params: Promise<{ id: string }> };

// GET /api/admin/teachers/:id  -> the teacher's own city/state/zipcode (for the edit form)
export async function GET(_req: NextRequest, { params }: Ctx) {
  try {
    const auth = await requireAdmin();
    if (auth.response) return auth.response;

    const teacherId = parseTeacherIdParam((await params).id);
    if (teacherId === null) {
      return NextResponse.json({ success: false, message: "Invalid teacher id" }, { status: 400 });
    }

    const { data, error } = await supabase
      .from("teachers")
      .select("id, city, state, zipcode")
      .eq("id", teacherId)
      .maybeSingle();
    if (error) {
      console.error("Admin teacher fetch error:", error);
      return NextResponse.json({ success: false, message: "Failed to fetch teacher" }, { status: 500 });
    }
    if (!data) return NextResponse.json({ success: false, message: "Teacher not found" }, { status: 404 });
    return NextResponse.json({ success: true, teacher: data });
  } catch (error) {
    console.error("Admin teacher fetch failure:", error);
    return NextResponse.json({ success: false, message: "Failed to fetch teacher" }, { status: 500 });
  }
}

// PUT /api/admin/teachers/:id  { name, status, school_id, city?, state?, zipcode? }
// Logic (reassignment guard, duplicate check, location handling) is in
// lib/adminTeachers.ts updateTeacher.
export async function PUT(req: NextRequest, { params }: Ctx) {
  try {
    const auth = await requireAdmin();
    if (auth.response) return auth.response;

    const teacherId = parseTeacherIdParam((await params).id);
    if (teacherId === null) {
      return NextResponse.json({ success: false, message: "Invalid teacher id" }, { status: 400 });
    }

    const body = await req.json().catch(() => null);
    const result = await updateTeacher(supabase, teacherId, body, parseTeacherStatus);
    return NextResponse.json(result.body, { status: result.status });
  } catch (error) {
    console.error("Admin teacher update failure:", error);
    return NextResponse.json({ success: false, message: "Failed to update teacher" }, { status: 500 });
  }
}

// DELETE /api/admin/teachers/:id
// Hard delete, but only for a teacher nothing else points at. NOT atomic: the
// dependency check and the delete are separate requests, so a report or
// calendar event created in between is not protected against (it would be
// deleted or orphaned depending on the unverified foreign-key rules). Closing
// that needs the Phase 3 RPC and ON DELETE RESTRICT, which are not approved
// yet. Reports and
// calendar events reference teachers; their foreign-key behaviour is not in
// the repo's migrations, so rather than rely on (or risk) a cascade this
// refuses with 409 when any such record exists. Mark the teacher Inactive
// instead to retire one that has history.
export async function DELETE(_req: NextRequest, { params }: Ctx) {
  try {
    const auth = await requireAdmin();
    if (auth.response) return auth.response;

    const teacherId = parseTeacherIdParam((await params).id);
    if (teacherId === null) {
      return NextResponse.json({ success: false, message: "Invalid teacher id" }, { status: 400 });
    }

    const { data: teacher, error: teacherError } = await supabase
      .from("teachers")
      .select("id")
      .eq("id", teacherId)
      .maybeSingle();

    if (teacherError) {
      console.error("Admin teacher delete lookup error:", teacherError);
      return NextResponse.json({ success: false, message: "Failed to delete teacher" }, { status: 500 });
    }
    if (!teacher) {
      return NextResponse.json({ success: false, message: "Teacher not found" }, { status: 404 });
    }

    const [reports, events] = await Promise.all([
      supabase.from("reports").select("id", { count: "exact" }).eq("teacher_id", teacherId).limit(0),
      supabase.from("calendar_event").select("id", { count: "exact" }).eq("teacher_id", teacherId).limit(0),
    ]);

    if (reports.error || events.error) {
      console.error("Admin teacher delete dependency check error:", reports.error || events.error);
      return NextResponse.json({ success: false, message: "Failed to delete teacher" }, { status: 500 });
    }

    const reportCount = reports.count || 0;
    const eventCount = events.count || 0;
    if (reportCount > 0 || eventCount > 0) {
      const parts = [
        reportCount > 0 ? `${reportCount} report${reportCount === 1 ? "" : "s"}` : "",
        eventCount > 0 ? `${eventCount} calendar event${eventCount === 1 ? "" : "s"}` : "",
      ].filter(Boolean);
      return NextResponse.json(
        {
          success: false,
          message: `This teacher can't be deleted because it has ${parts.join(" and ")}. Set the teacher to Inactive instead.`,
        },
        { status: 409 }
      );
    }

    const { error } = await supabase.from("teachers").delete().eq("id", teacherId);
    if (error) {
      console.error("Admin teacher delete error:", error);
      // 23503 = the teacher has school-year history.
      if (error.code === "23503") {
        return NextResponse.json(
          { success: false, message: "This teacher has history from earlier schools or years and can't be deleted. Set the teacher to Inactive instead." },
          { status: 409 }
        );
      }
      return NextResponse.json({ success: false, message: "Failed to delete teacher" }, { status: 500 });
    }

    return NextResponse.json({ success: true, message: "Teacher deleted successfully" });
  } catch (error) {
    console.error("Admin teacher delete failure:", error);
    return NextResponse.json({ success: false, message: "Failed to delete teacher" }, { status: 500 });
  }
}
