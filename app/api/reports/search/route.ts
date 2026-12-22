
import { NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { parseLimitParam, parsePageParam, totalPastLastPage } from "@/lib/pagination";

export async function GET(req: Request) {
  try {
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      return NextResponse.json(
        {
          error: "Login is required",
        },
        {
          status: 401,
        }
      );
    }

    const { searchParams } = new URL(req.url);

    // This is "my submitted reports" - always the caller's own id from the
    // session, never the client-supplied query param, so one user can't
    // page through another user's report history (including their real
    // your_name) by passing a different userid.
    const userid = session.user.id;
    const searchQuery = searchParams.get("search") || "";

    const page = parsePageParam(searchParams.get("page"));

    const limit = parseLimitParam(searchParams.get("limit"));

    const offset = (page - 1) * limit;

    // =========================
    // FETCH REPORTS
    // =========================

    let query = supabase
      .from("reports")
      .select(
        `
        *,
        schools (
          id,
          school_name,
          city,
          state
        )
      `,
        {
          count: "exact",
        }
      )
      .eq("user_id", userid);

    // Add search filters if search query provided
    if (searchQuery.trim()) {
      query = query.or(
        `school_name.ilike.%${searchQuery}%,feedback.ilike.%${searchQuery}%`
      );
    }

    const {
      data,
      error,
      count,
    } = await query
      .order("created_at", {
        ascending: false,
      })
      // id breaks ties between reports created at the same instant.
      .order("id", {
        ascending: false,
      })
      .range(offset, offset + limit - 1);

    // A page past the last row is not a failure: no rows, the real total.
    const pastEnd = await totalPastLastPage(error, query);
    if (pastEnd !== null) {
      return NextResponse.json({
        success: true,
        data: [],
        total: pastEnd,
        page,
        limit,
        totalPages: Math.ceil(pastEnd / limit),
      });
    }

    if (error) {
      return NextResponse.json(
        {
          error: error.message,
        },
        {
          status: 500,
        }
      );
    }

    return NextResponse.json({
      success: true,

      // The ai_summary_* failure columns are admin-only; the submitter must
      // never receive them. Every other field is returned exactly as before.
      data: (data || []).map(
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        ({ ai_summary_school_error, ai_summary_teacher_error, ai_summary_failed_at, ...row }: Record<string, unknown>) => row
      ),

      total: count || 0,

      page,

      limit,

      totalPages: Math.ceil(
        (count || 0) / limit
      ),
    });
  } catch (error) {
    console.error("Server Error:", error);

    return NextResponse.json(
      {
        error: "Failed to fetch reports",
      },
      {
        status: 500,
      }
    );
  }
}
