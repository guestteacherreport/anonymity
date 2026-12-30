import { RANGE_NOT_SATISFIABLE, parsePageParam } from "@/lib/pagination";

// Shared by GET /api/teachers (public picker columns) and
// GET /api/admin/schools/[id]/teachers (admin columns incl. risk / rating).
// Filters, ordering and pagination are identical for both; only the selected
// columns and whether the `risk` filter is honoured differ.

export type SchoolTeachersQuery = {
  schoolId: string | null;
  search: string;
  page: string | null;
  limit: string | null;
  risk: string;
  status: string;
  columns: string;
  // "teachers_current_year" once school years are set up (admin list).
  table?: string;
};

type Result = { status: number; body: Record<string, unknown> };

// The query builder's generic types are too deep to infer through a helper.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function listSchoolTeachers(supabase: any, input: SchoolTeachersQuery): Promise<Result> {
  const { schoolId, search, risk, status, columns, table = "teachers" } = input;
  const page = parsePageParam(input.page);

  // A search within one school can still match many teachers, so give an
  // active search a larger page than a plain (unsearched) browse - the
  // caller pages further with `page` instead of the whole roster ever
  // being fetched at once.
  const requestedLimit = parseInt(input.limit || "");
  const limit = Math.min(100, requestedLimit > 0 ? requestedLimit : search.trim() ? 50 : 10);
  const offset = (page - 1) * limit;

  if (!schoolId) {
    return { status: 400, body: { success: false, message: "school_id is required" } };
  }

  // The page query and the out-of-range count query share these filters, so
  // the total always reflects the active school, search and filters.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const applyFilters = (q: any) => {
    q = q.eq("school_id", schoolId);

    if (search.trim()) {
      q = q.ilike("name", `%${search.trim()}%`);
    }

    if (status && status !== "All") {
      q = q.eq("status", status === "Active" ? 1 : 0);
    }

    if (risk && risk !== "All") {
      // teachers.risk is also written by the legacy publishers; only a teacher
      // with a version-2 rating review has a risk that counts.
      q = q.gt("rating_review_count", 0).eq("risk", risk);
    }

    return q;
  };

  // id breaks ties between teachers with the same name so rows can't shift
  // between pages.
  const { data: teachersData, error: teachersError, count } = await applyFilters(
    supabase.from(table).select(columns, { count: "exact" })
  )
    .order("name", { ascending: true })
    .order("id", { ascending: true })
    .range(offset, offset + limit - 1);

  if (teachersError) {
    // A page requested past the last available record isn't a real failure -
    // just no rows, with the real total so the client can move to the last
    // valid page.
    if (teachersError.code === RANGE_NOT_SATISFIABLE) {
      const { count: total, error: countError } = await applyFilters(
        supabase.from(table).select("id", { count: "exact" })
      ).limit(0);

      if (!countError) {
        return {
          status: 200,
          body: {
            success: true,
            teachers: [],
            hasMore: false,
            pagination: { page, limit, total: total || 0, totalPages: Math.ceil((total || 0) / limit) },
          },
        };
      }
    }

    console.error(teachersError);
    return { status: 500, body: { success: false, message: teachersError.message } };
  }

  const total = count || 0;

  return {
    status: 200,
    body: {
      success: true,
      teachers: teachersData,
      hasMore: total > (page - 1) * limit + (teachersData?.length || 0),
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    },
  };
}
