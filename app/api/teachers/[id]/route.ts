import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { parseTeacherStatus } from "@/lib/function";
import { requireAdmin } from "@/lib/apiAuth";


// =========================
// DELETE TEACHER
// =========================
export async function DELETE(
  req: NextRequest,
{ params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireAdmin();
    if (auth.response) return auth.response;

    const { id } = await params;

    if (!id) {
      return NextResponse.json(
        { success: false, message: "Teacher ID is required" },
        { status: 400 }
      );
    }

    // Same rule as /api/admin/teachers/:id: a teacher with reports or calendar
    // events is never deleted (reports.teacher_id has no foreign key).
    const [reports, events] = await Promise.all([
      supabase.from("reports").select("id", { count: "exact" }).eq("teacher_id", id).limit(0),
      supabase.from("calendar_event").select("id", { count: "exact" }).eq("teacher_id", id).limit(0),
    ]);
    if (reports.error || events.error) {
      console.error("Teacher delete dependency check error:", reports.error || events.error);
      return NextResponse.json({ success: false, message: "Failed to delete teacher" }, { status: 500 });
    }
    const linked = [
      reports.count ? `${reports.count} report${reports.count === 1 ? "" : "s"}` : "",
      events.count ? `${events.count} calendar event${events.count === 1 ? "" : "s"}` : "",
    ].filter(Boolean);
    if (linked.length > 0) {
      return NextResponse.json(
        {
          success: false,
          message: `This teacher can't be deleted because it has ${linked.join(" and ")}. Set the teacher to Inactive instead.`,
        },
        { status: 409 }
      );
    }

    const { error } = await supabase
      .from("teachers")
      .delete()
      .eq("id", id);

    if (error) {
      console.error("Supabase delete error:", error);

      // 23503 = the teacher has school-year history (or other linked records).
      if (error.code === "23503") {
        return NextResponse.json(
          { success: false, message: "This teacher has history and can't be deleted. Set the teacher to Inactive instead." },
          { status: 409 }
        );
      }

      return NextResponse.json(
        { success: false, message: error.message },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      message: "Teacher deleted successfully",
    });
  } catch (error) {
    console.error("Error deleting teacher:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Failed to delete teacher",
      },
      { status: 500 }
    );
  }
}


// =========================
// UPDATE TEACHER
// =========================
export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireAdmin();
    if (auth.response) return auth.response;

    const { id } = await params;

    if (!id) {
      return NextResponse.json(
        { success: false, message: "Teacher ID is required" },
        { status: 400 }
      );
    }

    const body = await req.json();

    const { name, status } = body;

    if (!name || status === undefined || status === null || status === "") {
      return NextResponse.json(
        {
          success: false,
          message: "Name and status are required",
        },
        { status: 400 }
      );
    }

    const statusValue = parseTeacherStatus(status);

    if (statusValue === null) {
      return NextResponse.json(
        {
          success: false,
          message: "Invalid status: expected Active or Inactive",
        },
        { status: 400 }
      );
    }

    // Only location fields the caller actually sent are touched. One sent
    // blank falls back to the teacher's school (mirroring create), so the
    // teacher stays findable by /api/browse-teachers location filtering.
    const locationUpdate: Record<string, string | null> = {};
    const locationKeys = ["city", "state", "zipcode"] as const;
    const sentKeys = locationKeys.filter((key) => key in body);

    if (sentKeys.length > 0) {
      for (const key of sentKeys) {
        const value = body[key];
        locationUpdate[key] = typeof value === "string" ? value.trim() : "";
      }

      if (sentKeys.some((key) => !locationUpdate[key])) {
        const { data: teacherRow } = await supabase
          .from("teachers")
          .select("schools(city, state, zipcode)")
          .eq("id", id)
          .maybeSingle();

        const school = (teacherRow as any)?.schools;

        for (const key of sentKeys) {
          if (!locationUpdate[key]) {
            locationUpdate[key] = school?.[key] || null;
          }
        }
      }
    }

    const { error } = await supabase
      .from("teachers")
      .update({
        name,
        status: statusValue,
        ...locationUpdate,
        updated_at: new Date().toISOString(), // optional but recommended
      })
      .eq("id", id);

    if (error) {
      console.error("Supabase update error:", error);

      return NextResponse.json(
        {
          success: false,
          message: error.message,
        },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      message: "Teacher updated successfully",
    });
  } catch (error) {
    console.error("Error updating teacher:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Failed to update teacher",
      },
      { status: 500 }
    );
  }
}