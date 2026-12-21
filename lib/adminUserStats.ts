// Admin > Users summary: total / admin / guest teacher counts.
//
// Global by design: the counts ignore the list's search, role filter and page.
// Exact head-only counts (no rows are transferred) run in parallel. Self-
// contained (no imports) with the Supabase client injected, so tests can pass a
// recording fake. Authorization is NOT done here: the route calls requireAdmin().

export interface UserStats {
  total: number;
  admins: number;
  guestTeachers: number;
  // Users with no role, or a role that is neither admin nor guest_teacher.
  // Normally 0; surfaced so total = admins + guestTeachers + other.
  other: number;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type CountDb = { from: (table: string) => any };

async function countUsers(db: CountDb, role?: "admin" | "guest_teacher"): Promise<number> {
  let query = db.from("users").select("id", { count: "exact" });
  if (role !== undefined) query = query.eq("role", role);
  // GET with zero rows, not HEAD: some networks block or stall HEAD requests; the count still
  // comes back in the Content-Range header.
  query = query.limit(0);
  const { count, error } = await query;
  if (error) throw error;
  if (typeof count !== "number" || !Number.isInteger(count) || count < 0) {
    throw new Error("user count unavailable");
  }
  return count;
}

export async function getUserStats(db: CountDb): Promise<UserStats> {
  const [total, admins, guestTeachers] = await Promise.all([
    countUsers(db),
    countUsers(db, "admin"),
    countUsers(db, "guest_teacher"),
  ]);
  return { total, admins, guestTeachers, other: Math.max(0, total - admins - guestTeachers) };
}
