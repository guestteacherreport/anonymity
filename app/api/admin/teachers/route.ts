import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { requireAdmin } from "@/lib/apiAuth";
import { parseTeacherStatus } from "@/lib/function";
import { parseTeacherListState } from "@/lib/pagination";
import { createTeacher, listTeachers } from "@/lib/adminTeachers";
import { getCurrentSchoolYearRecord } from "@/lib/schoolYearRecords";

// Query building, validation and the request pattern live in
// lib/adminTeachers.ts (unit-tested with a fake client). These handlers only
// authorize and translate the result.

// GET /api/admin/teachers?q=&state=&status=&risk=&page=&size=
export async function GET(req: NextRequest) {
  try {
    const auth = await requireAdmin();
    if (auth.response) return auth.response;

    const current = await getCurrentSchoolYearRecord(supabase);
    if (!current.ok) return NextResponse.json({ success: false, message: "Failed to fetch teachers" }, { status: 500 });
    const year = current.value?.id ? current.value : null;

    const result = await listTeachers(supabase, parseTeacherListState(req.nextUrl.searchParams), year !== null);
    return NextResponse.json({ ...result.body, school_year: year?.label ?? null }, { status: result.status });
  } catch (error) {
    console.error("Admin teachers list failure:", error);
    return NextResponse.json({ success: false, message: "Failed to fetch teachers" }, { status: 500 });
  }
}

// POST /api/admin/teachers  { name, status, school_id, city?, state?, zipcode? }
export async function POST(req: NextRequest) {
  try {
    const auth = await requireAdmin();
    if (auth.response) return auth.response;

    const body = await req.json().catch(() => null);
    const result = await createTeacher(supabase, body, parseTeacherStatus);
    return NextResponse.json(result.body, { status: result.status });
  } catch (error) {
    console.error("Admin teacher create failure:", error);
    return NextResponse.json({ success: false, message: "Failed to add teacher" }, { status: 500 });
  }
}
