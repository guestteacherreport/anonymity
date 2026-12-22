import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { parseTeacherStatus } from "@/lib/function";
import { requireRole } from "@/lib/apiAuth";
import { listSchoolTeachers } from "@/lib/schoolTeachersList";

export async function POST(req: NextRequest) {
  try {
    // Admins add teachers from the school page; guest teachers add one from
    // the Calendar when they type a teacher name that doesn't exist yet.
    const auth = await requireRole(["admin", "guest_teacher"]);
    if (auth.response) return auth.response;

    const { name, status, school_id, city, state, zipcode } = await req.json();

    if (!name || status === undefined || !school_id) {
      return NextResponse.json(
        {
          success: false,
          message:
            "Missing required fields: name, status, school_id",
        },
        {
          status: 400,
        }
      );
    }

    const statusValue = parseTeacherStatus(status);

    if (statusValue === null) {
      return NextResponse.json(
        {
          success: false,
          message: "Invalid status: expected Active or Inactive",
        },
        {
          status: 400,
        }
      );
    }

    const location = {
      city: typeof city === "string" ? city.trim() : "",
      state: typeof state === "string" ? state.trim() : "",
      zipcode: typeof zipcode === "string" ? zipcode.trim() : "",
    };

    // Any location field left blank falls back to the teacher's school, the
    // same way existing teachers were backfilled, so /api/browse-teachers
    // location filtering still finds teachers created without one.
    if (!location.city || !location.state || !location.zipcode) {
      const { data: school } = await supabase
        .from("schools")
        .select("city, state, zipcode")
        .eq("id", school_id)
        .maybeSingle();

      if (school) {
        location.city ||= school.city || "";
        location.state ||= school.state || "";
        location.zipcode ||= school.zipcode || "";
      }
    }

    const { data, error } = await supabase
      .from("teachers")
      .insert([
        {
          name,
          school_id,
          status: statusValue,
          city: location.city || null,
          state: location.state || null,
          zipcode: location.zipcode || null,
        },
      ])
      .select()
      .single();

    if (error) {
      console.error("Supabase Insert Error:", error);

      return NextResponse.json(
        {
          success: false,
          message: error.message,
        },
        {
          status: 500,
        }
      );
    }

    return NextResponse.json(
      {
        success: true,
        message: "Teacher added successfully",
        teacher: data,
      },
      {
        status: 201,
      }
    );
  } catch (error) {
    console.error("Error adding teacher:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Failed to add teacher",
      },
      {
        status: 500,
      }
    );
  }
}

// Public picker endpoint (Submit Report and Calendar teacher pickers). It
// returns only what those pickers use - id, name, school_id - and ignores the
// `risk` filter, so risk / rating data cannot be read or inferred from here.
// The admin School > Teachers tab uses GET /api/admin/schools/[id]/teachers.
export const TEACHER_LIST_COLUMNS = "id, name, school_id";

export async function GET(req: NextRequest) {
  try {
    const params = req.nextUrl.searchParams;
    const result = await listSchoolTeachers(supabase, {
      schoolId: params.get("school_id"),
      search: params.get("search") || "",
      page: params.get("page"),
      limit: params.get("limit"),
      risk: "",
      status: params.get("status") || "",
      columns: TEACHER_LIST_COLUMNS,
    });
    return NextResponse.json(result.body, { status: result.status });
  } catch (error) {
    console.error("Error fetching teachers:", error);

    return NextResponse.json(
      { success: false, message: "Failed to fetch teachers" },
      { status: 500 }
    );
  }
}
