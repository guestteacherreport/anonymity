import { NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { requireAdmin } from "@/lib/apiAuth";
import { createSchoolYear, getSchoolYearsOverview, isSetupConfirmed, removeSchoolYear } from "@/lib/schoolYearRecords";
import { setupReadiness } from "@/lib/schoolYearReadiness";

// Admin only. The current year is deliberately not changeable here: it is set
// by the one-time set-up (./setup) and afterwards only by a rollover.

export async function GET() {
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  const overview = await getSchoolYearsOverview(supabase);
  if (!overview.ok) {
    return NextResponse.json({ success: false, message: overview.message }, { status: overview.status });
  }
  return NextResponse.json({ success: true, ...overview.value, readiness: await setupReadiness() });
}

// Removes an unused year added by mistake. Body: { startYear, confirmation }.
export async function DELETE(request: Request) {
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  const body = await request.json().catch(() => null);
  if (!isSetupConfirmed(body?.startYear, body?.confirmation)) {
    return NextResponse.json(
      { success: false, message: "Type the school year exactly (for example 2027-2028) to confirm." },
      { status: 400 }
    );
  }
  const removed = await removeSchoolYear(supabase, body.startYear);
  if (!removed.ok) {
    return NextResponse.json({ success: false, message: removed.message }, { status: removed.status });
  }
  return NextResponse.json({ success: true });
}

// Body: { startYear: 2027 | "2027-2028", confirmation: "2027-2028",
// expectedReports: 0 }. Label and dates come from the start year in the
// database. expectedReports is the figure shown by ./preview.
export async function POST(request: Request) {
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  const body = await request.json().catch(() => null);
  if (!isSetupConfirmed(body?.startYear, body?.confirmation)) {
    return NextResponse.json(
      { success: false, message: "Type the school year exactly (for example 2027-2028) to confirm." },
      { status: 400 }
    );
  }
  const created = await createSchoolYear(supabase, body.startYear, Number(auth.session.user.id), body.expectedReports);
  if (!created.ok) {
    return NextResponse.json({ success: false, message: created.message }, { status: created.status });
  }
  return NextResponse.json({ success: true, year: created.value }, { status: 201 });
}
