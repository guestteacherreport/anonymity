// High Risk Teachers once school years are set up: the same list as before, from
// the current year's statistics (teacher_year_stats), so a new year starts with
// no alerts. A row exists only when a teacher has counted reviews in that year.
//
// Self-contained (no imports), the client is a parameter.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = { from: (table: string) => any };

const HIGH_RISK = "High";
const PAST_LAST_PAGE = "PGRST103";

type Row = {
  teacher_id: number;
  risk: string | null;
  rating_avg: number | string | null;
  rating_review_count: number;
  high_risk_reports: number;
  high_risk_percentage: number;
  teachers: {
    name: string;
    school_id: number | null;
    ai_summary: string | null;
    schools: { school_name: string | null } | null;
  };
};

export async function listCurrentYearHighRisk(
  db: Db,
  year: { id: number; label: string },
  input: { page: number; limit: number; search: string }
): Promise<{ status: number; body: Record<string, unknown> }> {
  const { page, limit } = input;
  const search = input.search.trim();
  const filtered = (columns: string) => {
    let query = db
      .from("teacher_year_stats")
      .select(columns, { count: "exact" })
      .eq("school_year_id", year.id)
      .eq("risk", HIGH_RISK)
      .gt("rating_review_count", 0);
    if (search) query = query.ilike("teachers.name", `%${search}%`);
    return query;
  };
  const answer = (rows: Row[], total: number) => ({
    status: 200,
    body: {
      data: rows.map((r) => ({
        id: r.teacher_id,
        name: r.teachers.name,
        school_id: r.teachers.school_id,
        school_name: r.teachers.schools?.school_name || "Unknown School",
        total_reports: r.rating_review_count,
        high_risk_reports: r.high_risk_reports || 0,
        highRiskPercentage: Number(r.high_risk_percentage) || 0,
        risk: r.risk,
        rating_avg: r.rating_avg,
        rating_review_count: r.rating_review_count,
        // The stored teacher summary, as before.
        ai_summary: r.teachers.ai_summary || "",
      })),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
      school_year: year.label,
    },
  });

  const offset = (page - 1) * limit;
  const { data, error, count } = await filtered(
    "teacher_id, risk, rating_avg, rating_review_count, high_risk_reports, high_risk_percentage, teachers!inner(name, school_id, ai_summary, schools(school_name))"
  )
    .order("rating_avg", { ascending: true })
    .order("teacher_id", { ascending: true })
    .range(offset, offset + limit - 1);

  if (error?.code === PAST_LAST_PAGE) {
    const again = await filtered("teacher_id, teachers!inner(name)").limit(0);
    if (!again.error) return answer([], again.count || 0);
  }
  if (error) {
    console.error("Error fetching high-risk teachers:", error);
    return { status: 500, body: { error: "Failed to fetch high-risk teachers" } };
  }
  return answer((data ?? []) as unknown as Row[], count || 0);
}
