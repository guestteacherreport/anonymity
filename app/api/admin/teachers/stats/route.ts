import { supabase } from "@/lib/supabase";
import { requireAdmin } from "@/lib/apiAuth";
import { getTeacherStats } from "@/lib/adminTeacherStats";

// GET /api/admin/teachers/stats -> { success, stats: { total, active, inactive, other } }
// Admin only (401 signed out, 403 for other roles). The counts are global:
// they ignore the Teachers list's search, filters and page.
export async function GET() {
  try {
    const auth = await requireAdmin();
    if (auth.response) return auth.response;

    const stats = await getTeacherStats(supabase);
    return Response.json({ success: true, stats }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Admin teacher stats failure:", error);
    return Response.json({ success: false, message: "Failed to load teacher statistics" }, { status: 500 });
  }
}
