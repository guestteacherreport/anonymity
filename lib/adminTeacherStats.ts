// Admin > Teachers summary: total / active / inactive teacher counts.
//
// Global by design: the counts never take the list's search, filters or page
// into account. Three exact head-only counts (no rows are transferred) run in
// parallel; status 1 is Active and 0 is Inactive (lib/function parseTeacherStatus).
// Self-contained (no imports), the Supabase client is injected, so tests can
// pass a recording fake. Authorization is NOT done here: the route handler
// calls requireAdmin() first.

export interface TeacherStats {
  total: number;
  active: number;
  inactive: number;
  // Teachers whose status is neither 1 nor 0 (NULL, or a legacy value that was
  // not normalised). Normally 0; surfaced so total = active + inactive + other
  // always holds and nothing is silently dropped.
  other: number;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type CountDb = { from: (table: string) => any };

async function countTeachers(db: CountDb, status?: 0 | 1): Promise<number> {
  let query = db.from("teachers").select("id", { count: "exact" });
  if (status !== undefined) query = query.eq("status", status);
  // GET with zero rows, not HEAD: some networks block or stall HEAD requests; the count still
  // comes back in the Content-Range header.
  query = query.limit(0);
  const { count, error } = await query;
  if (error) throw error;
  if (typeof count !== "number" || !Number.isInteger(count) || count < 0) {
    throw new Error("teacher count unavailable");
  }
  return count;
}

export async function getTeacherStats(db: CountDb): Promise<TeacherStats> {
  const [total, active, inactive] = await Promise.all([
    countTeachers(db),
    countTeachers(db, 1),
    countTeachers(db, 0),
  ]);
  return { total, active, inactive, other: Math.max(0, total - active - inactive) };
}
