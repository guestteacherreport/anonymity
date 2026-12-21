import { supabase } from "@/lib/supabase";
import { requireAdmin } from "@/lib/apiAuth";

// The Dashboard's "Recent Reports" card: the 3 newest reports, nothing else.
//
// /api/reports serves the Reports page (search, filters, pages) and so also
// asks the database for an exact total of every matching row. The Dashboard
// never uses that total, so this route skips it. Everything else matches the
// first page of /api/reports with no filters: the same rows (every column, since
// the report details modal reads the whole row), the same newest-first order
// with id as the tie-breaker, the same tags handling, and the same internal
// submitter_name / submitter_email, which is why it is admin-only.
export const RECENT_REPORTS_LIMIT = 3;

export async function GET() {
  try {
    const auth = await requireAdmin();
    if (auth.response) return auth.response;

    const { data, error } = await supabase
      .from("reports")
      .select("*")
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(0, RECENT_REPORTS_LIMIT - 1);

    if (error) {
      console.error("Recent reports fetch error:", error);
      return Response.json({ error: error.message }, { status: 500 });
    }

    const rows = (data || []) as Array<Record<string, unknown> & { user_id?: number | null; tags?: unknown }>;

    const userIds = Array.from(
      new Set(rows.map((row) => row.user_id).filter((id): id is number => id !== null && id !== undefined))
    );

    let submittersById = new Map<number, { full_name: string | null; email: string | null }>();

    if (userIds.length > 0) {
      const { data: submitters } = await supabase
        .from("users")
        .select("id, full_name, email")
        .in("id", userIds);

      submittersById = new Map(
        (submitters || []).map(
          (u: { id: number; full_name: string | null; email: string | null }) => [
            u.id,
            { full_name: u.full_name, email: u.email },
          ]
        )
      );
    }

    const reports = rows.map((row) => {
      const submitter = row.user_id != null ? submittersById.get(row.user_id) : undefined;
      return {
        ...row,
        tags: Array.isArray(row.tags) ? row.tags : [],
        // Internal-only: resolves the submitting account even when the report
        // is Anonymous, so admins can trace it. Never expose this on
        // guest-facing endpoints.
        submitter_name: submitter?.full_name ?? null,
        submitter_email: submitter?.email ?? null,
      };
    });

    return Response.json({ data: reports });
  } catch (error) {
    console.error("Fetch recent reports error:", error);
    return Response.json({ error: "Failed to fetch reports" }, { status: 500 });
  }
}
