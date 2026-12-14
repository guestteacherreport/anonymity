import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { parseTeacherStatus } from "@/lib/function";
import { requireRole } from "@/lib/apiAuth";
import { RANGE_NOT_SATISFIABLE, parsePageParam } from "@/lib/pagination";

export async function POST(req: NextRequest) {
  try {
    // Admins add teachers from the school page; guest teachers add one from
    // the Calendar when they type a teacher name that doesn't exist yet.
    const auth = await requireRole(["admin", "guest_teacher"]);
    if (auth.response) return auth.response;

    const { name, status, school_id, city, state, zipcode } = await req.json();

    if (!name || status === undefined || !school_id) {
      return NextResponse.json(
        {
          success: false,
          message:
            "Missing required fields: name, status, school_id",
        },
        {
          status: 400,
        }
      );
    }

    const statusValue = parseTeacherStatus(status);

    if (statusValue === null) {
      return NextResponse.json(
        {
          success: false,
          message: "Invalid status: expected Active or Inactive",
        },
        {
          status: 400,
        }
      );
    }

    const location = {
      city: typeof city === "string" ? city.trim() : "",
      state: typeof state === "string" ? state.trim() : "",
      zipcode: typeof zipcode === "string" ? zipcode.trim() : "",
    };

    // Any location field left blank falls back to the teacher's school, the
    // same way existing teachers were backfilled, so /api/browse-teachers
    // location filtering still finds teachers created without one.
    if (!location.city || !location.state || !location.zipcode) {
      const { data: school } = await supabase
        .from("schools")
        .select("city, state, zipcode")
        .eq("id", school_id)
        .maybeSingle();

      if (school) {
        location.city ||= school.city || "";
        location.state ||= school.state || "";
        location.zipcode ||= school.zipcode || "";
      }
    }

    const { data, error } = await supabase
      .from("teachers")
      .insert([
        {
          name,
          school_id,
          status: statusValue,
          city: location.city || null,
          state: location.state || null,
          zipcode: location.zipcode || null,
        },
      ])
      .select()
      .single();

    if (error) {
      console.error("Supabase Insert Error:", error);

      return NextResponse.json(
        {
          success: false,
          message: error.message,
        },
        {
          status: 500,
        }
      );
    }

    return NextResponse.json(
      {
        success: true,
        message: "Teacher added successfully",
        teacher: data,
      },
      {
        status: 201,
      }
    );
  } catch (error) {
    console.error("Error adding teacher:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Failed to add teacher",
      },
      {
        status: 500,
      }
    );
  }
}

export async function GET(req: NextRequest) {
  try {
    const search =
      req.nextUrl.searchParams.get("search") || "";

    const school_id =
      req.nextUrl.searchParams.get("school_id");

    const page = parsePageParam(req.nextUrl.searchParams.get("page"));

    // A search within one school can still match many teachers, so give an
    // active search a larger page than a plain (unsearched) browse - the
    // caller pages further with `page` instead of the whole roster ever
    // being fetched at once.
    const requestedLimit = parseInt(
      req.nextUrl.searchParams.get("limit") || ""
    );
    const limit = Math.min(
      100,
      requestedLimit > 0 ? requestedLimit : search.trim() ? 50 : 10
    );

    const riskFilter =
      req.nextUrl.searchParams.get("risk") || "";

    const statusFilter =
      req.nextUrl.searchParams.get("status") || "";

    const offset = (page - 1) * limit;

    if (!school_id) {
      return NextResponse.json(
        {
          success: false,
          message: "school_id is required",
        },
        {
          status: 400,
        }
      );
    }

    // The page query and the out-of-range count query share these filters, so
    // the total always reflects the active school, search and filters.
    // The query builder's generic types are too deep to infer through a helper.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const applyFilters = (q: any) => {
      q = q.eq("school_id", school_id);

      // Search is always scoped by the school_id filter above.
      if (search.trim()) {
        q = q.ilike("name", `%${search.trim()}%`);
      }

      // Status filter
      if (statusFilter && statusFilter !== "All") {
        q = q.eq("status", statusFilter === "Active" ? 1 : 0);
      }

      // Risk filter
      if (riskFilter && riskFilter !== "All") {
        q = q.eq("risk", riskFilter);
      }

      return q;
    };

    // Fetch teachers. id breaks ties between teachers with the same name so
    // rows can't shift between pages.
    const {
      data: teachersData,
      error: teachersError,
      count,
    } = await applyFilters(
      supabase
        .from("teachers")
        .select("*", { count: "exact" })
    )
      .order("name", { ascending: true })
      .order("id", { ascending: true })
      .range(offset, offset + limit - 1);

    if (teachersError) {
      // A page requested past the last available record (e.g. a stray
      // double "Load more" click, or the last teacher of a page deleted) isn't
      // a real failure - just no rows, with the real total so the client can
      // move to the last valid page.
      if (teachersError.code === RANGE_NOT_SATISFIABLE) {
        const { count: total, error: countError } = await applyFilters(
          supabase.from("teachers").select("id", { count: "exact", head: true })
        );

        if (!countError) {
          return NextResponse.json({
            success: true,
            teachers: [],
            hasMore: false,
            pagination: { page, limit, total: total || 0, totalPages: Math.ceil((total || 0) / limit) },
          });
        }
      }

      console.error(teachersError);

      return NextResponse.json(
        {
          success: false,
          message: teachersError.message,
        },
        {
          status: 500,
        }
      );
    }

    // Fetch reports
    // const { data: reportsData } = await supabase
    //   .from("reports")
    //   .select("*")
    //   .eq("status",2)
    //   .eq("school_id", school_id);

    // Merge teachers with reports analytics
    // const teachers = (teachersData || [])
    //   .map((teacher: any) => {
    //     const teacherReports =
    //       (reportsData || []).filter(
    //         (r: any) =>
    //           r.teacher_id === teacher.id
    //       );

    //     const reportsCount =
    //       teacherReports.length;

    //     let avgRating = 0;

    //     if (reportsCount > 0) {
    //       const total = teacherReports.reduce(
    //         (sum: number, r: any) => {
    //           if (r.return_to_teacher === 1)
    //             return sum + 5;

    //           if (r.return_to_teacher === 3)
    //             return sum + 3;

    //           if (r.return_to_teacher === 2)
    //             return sum + 0;

    //           return sum;
    //         },
    //         0
    //       );

    //       avgRating = Number(
    //         (total / reportsCount).toFixed(1)
    //       );
    //     }

    //     // Risk calculation
    //     let risk = "Medium";

    //     const negativeCount =
    //       teacherReports.filter(
    //         (r: any) =>
    //           r.return_to_teacher === 2
    //       ).length;

    //     const positiveCount =
    //       teacherReports.filter(
    //         (r: any) =>
    //           r.return_to_teacher === 1
    //       ).length;

    //     if (reportsCount === 0) {
    //       risk = "N/A";
    //     } else if (
    //       negativeCount >
    //       reportsCount * 0.5
    //     ) {
    //       risk = "High";
    //     } else if (
    //       positiveCount >
    //       reportsCount * 0.6
    //     ) {
    //       risk = "Low";
    //     }

    //     return {
    //       id: teacher.id,

    //       name: teacher.name,

    //       reports: reportsCount,

    //       avgRating,

    //       risk,

    //       status:
    //         teacher.status === 1
    //           ? "Active"
    //           : "Inactive",
    //     };
    //   })
    //   .filter((teacher: any) => {
    //     if (
    //       riskFilter &&
    //       riskFilter !== "All"
    //     ) {
    //       return teacher.risk === riskFilter;
    //     }

    //     return true;
    //   });

    const total = count || 0;

    return NextResponse.json({
      success: true,

      teachers: teachersData,
      hasMore: total > (page - 1) * limit + (teachersData?.length || 0),

      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    console.error(
      "Error fetching teachers:",
      error
    );

    return NextResponse.json(
      {
        success: false,
        message: "Failed to fetch teachers",
      },
      {
        status: 500,
      }
    );
  }
}