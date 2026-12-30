import { NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { requireAdmin } from "@/lib/apiAuth";
import { previewAddSchoolYear } from "@/lib/schoolYearRecords";

// What adding ?startYear=2027 would do to existing reports. Writes nothing.
export async function GET(request: Request) {
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  const preview = await previewAddSchoolYear(supabase, new URL(request.url).searchParams.get("startYear"));
  if (!preview.ok) {
    return NextResponse.json({ success: false, message: preview.message }, { status: preview.status });
  }
  return NextResponse.json({ success: true, preview: preview.value });
}
