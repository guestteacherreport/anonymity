import { NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { requireAdmin } from "@/lib/apiAuth";
import { isSetupConfirmed, previewRollover, rolloverSchoolYear } from "@/lib/schoolYearRecords";
import { setupReadiness } from "@/lib/schoolYearReadiness";

const BACKUP_REQUIRED = "Confirm that a current database backup exists before rolling over.";

// One membership row per teacher in a single transaction.
export const maxDuration = 120;

// Preview: ?toYear=2027. Writes nothing.
export async function GET(request: Request) {
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  const preview = await previewRollover(supabase, new URL(request.url).searchParams.get("toYear"));
  if (!preview.ok) {
    return NextResponse.json({ success: false, message: preview.message }, { status: preview.status });
  }
  return NextResponse.json({ success: true, preview: preview.value });
}

// Body: { fromYear, toYear, confirmation: "2027-2028", expectedSchools,
// expectedTeachers, backupConfirmed: true }. The figures are the ones shown by
// the preview. backupConfirmed is the admin's statement: it is not verified.
export async function POST(request: Request) {
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  // Closed by the same switch as the initial set-up.
  if (!(await setupReadiness()).ready) {
    return NextResponse.json(
      { success: false, message: "The rollover hasn't been switched on for this site yet." },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => null);
  if (!isSetupConfirmed(body?.toYear, body?.confirmation)) {
    return NextResponse.json(
      { success: false, message: "Type the new school year exactly (for example 2027-2028) to confirm." },
      { status: 400 }
    );
  }

  if (body.backupConfirmed !== true) {
    return NextResponse.json({ success: false, message: BACKUP_REQUIRED }, { status: 400 });
  }

  const result = await rolloverSchoolYear(supabase, body, Number(auth.session.user.id));
  if (!result.ok) {
    return NextResponse.json({ success: false, message: result.message }, { status: result.status });
  }
  return NextResponse.json({ success: true, summary: result.value });
}
