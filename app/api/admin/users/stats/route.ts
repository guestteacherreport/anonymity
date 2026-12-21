import { supabase } from "@/lib/supabase";
import { requireAdmin } from "@/lib/apiAuth";
import { getUserStats } from "@/lib/adminUserStats";

// GET /api/admin/users/stats -> { success, stats: { total, admins, guestTeachers, other } }
// Admin only (401 signed out, 403 for other roles). The counts are global:
// they ignore the Users list's search, role filter and page.
export async function GET() {
  try {
    const auth = await requireAdmin();
    if (auth.response) return auth.response;

    const stats = await getUserStats(supabase);
    return Response.json({ success: true, stats }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Admin user stats failure:", error);
    return Response.json({ success: false, message: "Failed to load user statistics" }, { status: 500 });
  }
}
