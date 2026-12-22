import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { parseLimitParam, parsePageParam, totalPastLastPage } from "@/lib/pagination";

export async function GET(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);

    if (session?.user?.role !== "admin") {
      return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
    }

    const page = parsePageParam(req.nextUrl.searchParams.get("page"));
    const city = req.nextUrl.searchParams.get("city");
    const limit = parseLimitParam(req.nextUrl.searchParams.get("limit"));
    const offset = (page - 1) * limit;
    let query;

    if(city){
      query = supabase
      .from("exported_reports")
      .select("*", { count: "exact" })
      .eq("city", city)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(offset, offset + limit - 1);
    }else{
      query = supabase
      .from("exported_reports")
      .select("*", { count: "exact" })
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(offset, offset + limit - 1);
    }
    

    const { data: reports, error, count } = await query;

    const pastEnd = await totalPastLastPage(error, query);
    if (pastEnd !== null) {
      return NextResponse.json({
        success: true,
        reports: [],
        pagination: { page, limit, total: pastEnd, totalPages: Math.ceil(pastEnd / limit) },
      });
    }

    if (error) {
      console.error("Supabase Error:", error);
      return NextResponse.json(
        {
          success: false,
          message: error.message,
        },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      reports: reports || [],
      pagination: {
        page,
        limit,
        total: count || 0,
        totalPages: Math.ceil((count || 0) / limit),
      },
    });
  } catch (error) {
    console.error("Error fetching exported reports:", error);
    return NextResponse.json(
      {
        success: false,
        message: "Failed to fetch exported reports",
      },
      { status: 500 }
    );
  }
}
