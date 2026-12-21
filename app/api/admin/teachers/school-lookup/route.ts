import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { requireAdmin } from "@/lib/apiAuth";
import { SCHOOL_LOOKUP_LIMIT, SCHOOL_LOOKUP_MIN_CHARS, likeContains, normalizeSearchTerm, searchTermProblem } from "@/lib/adminTeachers";

// GET /api/admin/teachers/school-lookup?q=lincoln
// Type-ahead for the teacher form's school picker: at most
// SCHOOL_LOOKUP_LIMIT schools, never the whole table.
export async function GET(req: NextRequest) {
  try {
    const auth = await requireAdmin();
    if (auth.response) return auth.response;

    const term = normalizeSearchTerm(req.nextUrl.searchParams.get("q") || "");
    if (term.length < SCHOOL_LOOKUP_MIN_CHARS) {
      return NextResponse.json({ success: true, schools: [] });
    }

    const problem = searchTermProblem(term);
    if (problem) return NextResponse.json({ success: false, message: problem }, { status: 400 });

    const { data, error } = await supabase
      .from("schools")
      .select("id, school_name, city, state, zipcode")
      .ilike("school_name", likeContains(term))
      .order("school_name", { ascending: true })
      .order("id", { ascending: true })
      .limit(SCHOOL_LOOKUP_LIMIT);

    if (error) {
      console.error("Admin school lookup error:", error);
      return NextResponse.json({ success: false, message: "Failed to search schools" }, { status: 500 });
    }

    return NextResponse.json({ success: true, schools: data || [] });
  } catch (error) {
    console.error("Admin school lookup failure:", error);
    return NextResponse.json({ success: false, message: "Failed to search schools" }, { status: 500 });
  }
}
