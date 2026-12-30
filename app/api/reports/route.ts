import { supabase } from "@/lib/supabase";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { resolveYearView } from "@/lib/schoolYearView";
import {
  RANGE_NOT_SATISFIABLE,
  parseLimitParam,
  parsePageParam,
  sanitizeOrSearch,
} from "@/lib/pagination";

export async function GET(request: Request) {
  try {
    // This route attaches submitter_name/submitter_email below - the real
    // identity behind an Anonymous report - so it must never be reachable
    // by an unauthenticated caller or a guest_teacher, even though the
    // admin UI that calls it is already page-gated. The check has to live
    // here, not just in middleware/page routing, since this is a raw API
    // route.
    const session = await getServerSession(authOptions);

    if (session?.user?.role !== "admin") {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);

    const page = parsePageParam(searchParams.get("page"));

    const limit = parseLimitParam(searchParams.get("limit"));

    const search =
      searchParams.get("search") || "";

    const sentiment =
      searchParams.get("sentiment") || "All";

    const status =
      searchParams.get("status") || "All";

    // "feedback" = feedback-only submissions (no Job ID, never published),
    // "report" = normal reports, anything else = both.
    const type =
      searchParams.get("type") || "All";

    const offset = (page - 1) * limit;

    // The admin teacher page: one teacher's published reviews, for a school year
    // (the current one unless another is asked for; "all" for every year).
    const teacherId = Number(searchParams.get("teacherId")) || null;
    const publishedOnly = searchParams.get("published") === "1";
    let schoolYearId: number | null = null;
    if (teacherId) {
      const view = await resolveYearView(supabase, searchParams.get("year"), "admin");
      if (!view.ok) {
        return Response.json({ error: "Failed to fetch reports" }, { status: 500 });
      }
      schoolYearId = view.year?.id ?? null;
    }

    // Shared by the page query and the out-of-range count query so the total
    // always matches the active search and filters.
    // The query builder's generic types are too deep to infer through a helper.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const applyFilters = (q: any) => {
      // Search filter (comma/parentheses stripped: they delimit .or() conditions)
      const safeSearch = sanitizeOrSearch(search);
      if (safeSearch) {
        q = q.or(
          [
            `school_name.ilike.%${safeSearch}%`,
            `teacher_name.ilike.%${safeSearch}%`,
            `your_name.ilike.%${safeSearch}%`,
          ].join(",")
        );
      }

      if (teacherId) q = q.eq("teacher_id", teacherId);
      if (schoolYearId) q = q.eq("school_year_id", schoolYearId);
      if (publishedOnly) {
        // A generated teacher rating exists only on new-format reviews, the
        // ones the teacher's figures count.
        q = q.eq("status", 2).eq("feedback_only", false).not("published_at", "is", null)
          .not("rating_teacher_average", "is", null);
      }

      // Sentiment filter
      if (sentiment !== "All") {
        q = q.eq("AI_sentiment", sentiment);
      }

      // Status filter
      if (status !== "All") {
        let statusValue = 1;

        if (status === "Approved")
          statusValue = 2;

        if (status === "Rejected")
          statusValue = 3;

        // Pending/Approved/Rejected describe the approval workflow, which
        // feedback-only submissions never enter.
        q = q.eq("status", statusValue).eq("feedback_only", false);
      }

      // Type filter
      if (type === "feedback") {
        q = q.eq("feedback_only", true);
      } else if (type === "report") {
        q = q.eq("feedback_only", false);
      }

      return q;
    };

    // id breaks ties between reports created at the same instant (bulk
    // imports, cron publishing), so rows can't shift between pages.
    const {
      data,
      error,
      count,
    } = await applyFilters(
      supabase
        .from("reports")
        .select("*", { count: "exact" })
    )
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(offset, offset + limit - 1);

    if (error) {
      // A page past the last row isn't a failure: return no rows plus the
      // real total so the client can move to the last valid page.
      if (error.code === RANGE_NOT_SATISFIABLE) {
        const { count: total, error: countError } = await applyFilters(
          supabase.from("reports").select("id", { count: "exact" })
        ).limit(0);

        if (!countError) {
          return Response.json({
            data: [],
            total: total || 0,
            page,
            limit,
            totalPages: Math.ceil((total || 0) / limit),
          });
        }
      }

      console.error(
        "Supabase Fetch Error:",
        error
      );

      return Response.json(
        {
          error: error.message,
        },
        {
          status: 500,
        }
      );
    }

    const userIds = Array.from(
      new Set(
        (data || [])
          .map((row: any) => row.user_id)
          .filter((id: unknown) => id !== null && id !== undefined)
      )
    );

    let submittersById = new Map<number, { full_name: string | null; email: string | null }>();

    if (userIds.length > 0) {
      const { data: submitters } = await supabase
        .from("users")
        .select("id, full_name, email")
        .in("id", userIds);

      submittersById = new Map(
        (submitters || []).map((u: any) => [u.id, { full_name: u.full_name, email: u.email }])
      );
    }

    // Which rows carry an administrator teacher link (for the history button).
    // Optional: before the school-year migration the table does not exist.
    const adminLinked = new Set<number>();
    if ((data || []).length > 0) {
      try {
        const { data: events } = await supabase
          .from("report_teacher_link_events")
          .select("report_id")
          .in("report_id", (data || []).map((row: { id: unknown }) => row.id));
        (events || []).forEach((e: { report_id: unknown }) => adminLinked.add(Number(e.report_id)));
      } catch (error) {
        console.error("Fetch teacher link history failure:", error);
      }
    }

    const reports = (data || []).map(
      (row: any) => ({
        ...row,
        has_teacher_link_history: adminLinked.has(Number(row.id)),

        // JSONB already parsed by Supabase
        tags: Array.isArray(row.tags)
          ? row.tags
          : [],

        // Internal-only: resolves the submitting account even when post_as
        // is Anonymous and your_name is redacted, so admins can still trace
        // an anonymous report back to its submitter. Never expose this on
        // guest-facing endpoints/pages.
        submitter_name: submittersById.get(row.user_id)?.full_name ?? null,
        submitter_email: submittersById.get(row.user_id)?.email ?? null,
      })
    );

    return Response.json({
      data: reports,

      total: count || 0,

      page,

      limit,

      totalPages: Math.ceil(
        (count || 0) / limit
      ),
    });
  } catch (error) {
    console.error(
      "Fetch reports error:",
      error
    );

    return Response.json(
      {
        error: "Failed to fetch reports",
      },
      {
        status: 500,
      }
    );
  }
}