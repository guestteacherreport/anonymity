import { NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { requireAdmin } from "@/lib/apiAuth";
import { initializeSchoolYears, isSetupConfirmed, previewSchoolYearSetup } from "@/lib/schoolYearRecords";
import { setupReadiness } from "@/lib/schoolYearReadiness";

// Set-up writes one record per teacher in a single transaction.
export const maxDuration = 120;

// Preview: ?startYear=2026. Writes nothing.
export async function GET(request: Request) {
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  const preview = await previewSchoolYearSetup(supabase, new URL(request.url).searchParams.get("startYear"));
  if (!preview.ok) {
    return NextResponse.json({ success: false, message: preview.message }, { status: preview.status });
  }
  return NextResponse.json({ success: true, preview: preview.value });
}

// Body: { startYear: 2026, confirmation: "2026-2027", backupConfirmed: true }.
// The database function refuses a second run. backupConfirmed is the admin's
// statement: it is not verified.
export async function POST(request: Request) {
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  const readiness = await setupReadiness();
  if (!readiness.ready) {
    return NextResponse.json(
      { success: false, message: "Initial setup isn't available yet. It opens once the remaining school-year features are released." },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => null);
  if (!isSetupConfirmed(body?.startYear, body?.confirmation)) {
    return NextResponse.json(
      { success: false, message: "Type the school year exactly (for example 2026-2027) to confirm." },
      { status: 400 }
    );
  }

  if (body.backupConfirmed !== true) {
    return NextResponse.json(
      { success: false, message: "Confirm that a current database backup exists before setting up." },
      { status: 400 }
    );
  }

  const result = await initializeSchoolYears(supabase, body.startYear, Number(auth.session.user.id));
  if (!result.ok) {
    return NextResponse.json({ success: false, message: result.message }, { status: result.status });
  }
  return NextResponse.json({ success: true, summary: result.value });
}
