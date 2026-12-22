import { NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { requireAdmin } from "@/lib/apiAuth";
import { escapeLike, isDuplicateEmailError } from "@/lib/account";
import { parseLimitParam, parsePageParam, totalPastLastPage } from "@/lib/pagination";

const DUPLICATE_EMAIL_ERROR = "This email address is already registered. Please use a different email address.";

const VALID_ROLES = ["admin", "guest_teacher"] as const;

function validateRole(role: unknown): string | null {
  if (role === null || role === undefined || role === "") {
    return null;
  }
  if (typeof role !== "string" || !VALID_ROLES.includes(role as (typeof VALID_ROLES)[number])) {
    return "Invalid role. Must be admin or guest_teacher.";
  }
  return null;
}

export async function GET(req: Request) {
  try {
    const auth = await requireAdmin();
    if (auth.response) return auth.response;

    const { searchParams } = new URL(req.url);
    const page = parsePageParam(searchParams.get("page"));
    const limit = parseLimitParam(searchParams.get("limit"));
    const search = searchParams.get("search") || "";
    // Role filter: admin | guest_teacher. Anything else = all.
    const roleFilter = searchParams.get("role") || "";

    const offset = (page - 1) * limit;

    let query = supabase.from("users").select("id, full_name, email, role", { count: "exact" });

    if (search.trim()) {
      query = query.or(`full_name.ilike.%${search}%,email.ilike.%${search}%`);
    }

    if (roleFilter === "admin" || roleFilter === "guest_teacher") {
      query = query.eq("role", roleFilter);
    }

    const { data, error, count } = await query
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(offset, offset + limit - 1);

    const pastEnd = await totalPastLastPage(error, query);
    if (pastEnd !== null) {
      return NextResponse.json({
        users: [],
        pagination: { total: pastEnd, page, limit, totalPages: Math.ceil(pastEnd / limit) },
      });
    }

    if (error) {
      console.log(error);
      return NextResponse.json(
        { error: error.message },
        { status: 500 }
      );
    }

    const totalPages = count ? Math.ceil(count / limit) : 0;

    return NextResponse.json({
      users: data,
      pagination: {
        total: count,
        page,
        limit,
        totalPages,
      },
    });
  } catch (error) {
    console.log(error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  try {
    const auth = await requireAdmin();
    if (auth.response) return auth.response;

    const body = await req.json();
    const { full_name, email, role } = body;

    // Validation
    if (!full_name || !full_name.trim()) {
      return NextResponse.json(
        { error: "User name is required" },
        { status: 400 }
      );
    }

    if (!email || !email.trim()) {
      return NextResponse.json(
        { error: "Email address is required" },
        { status: 400 }
      );
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      return NextResponse.json(
        { error: "Please enter a valid email address" },
        { status: 400 }
      );
    }

    const roleError = validateRole(role);
    if (roleError) {
      return NextResponse.json({ error: roleError }, { status: 400 });
    }

    if (!role) {
      return NextResponse.json(
        { error: "Role is required" },
        { status: 400 }
      );
    }

    // Check existing user (case-insensitive, on the value that is stored).
    // Concurrent creates can both pass this; the lower(email) unique index
    // rejects the second insert and is mapped to the same message below.
    const { data: existingUsers } = await supabase
      .from("users")
      .select("id")
      .ilike("email", escapeLike(email.trim()))
      .limit(1);

    if (existingUsers && existingUsers.length > 0) {
      return NextResponse.json(
        { error: DUPLICATE_EMAIL_ERROR },
        { status: 400 }
      );
    }

    // Insert user
    const { data, error } = await supabase
      .from("users")
      .insert([{ full_name: full_name.trim(), email: email.trim(), role }])
      .select("id, full_name, email, role");

    if (error) {
      if (isDuplicateEmailError(error)) {
        return NextResponse.json({ error: DUPLICATE_EMAIL_ERROR }, { status: 400 });
      }
      console.log(error);
      return NextResponse.json(
        { error: "Unable to create the user. Please try again." },
        { status: 500 }
      );
    }

    return NextResponse.json({ success: true, user: data[0] });
  } catch (error) {
    console.log(error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}

export async function PUT(req: Request) {
  try {
    const auth = await requireAdmin();
    if (auth.response) return auth.response;

    const body = await req.json();
    const { id, full_name, email, role } = body;

    // Validation
    if (!id) {
      return NextResponse.json(
        { error: "User ID is required" },
        { status: 400 }
      );
    }

    if (!full_name || !full_name.trim()) {
      return NextResponse.json(
        { error: "User name is required" },
        { status: 400 }
      );
    }

    if (!email || !email.trim()) {
      return NextResponse.json(
        { error: "Email address is required" },
        { status: 400 }
      );
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      return NextResponse.json(
        { error: "Please enter a valid email address" },
        { status: 400 }
      );
    }

    const roleError = validateRole(role);
    if (roleError) {
      return NextResponse.json({ error: roleError }, { status: 400 });
    }

    // Check if email already exists for a different user (case-insensitive)
    const { data: existingUsers } = await supabase
      .from("users")
      .select("id")
      .ilike("email", escapeLike(email.trim()))
      .neq("id", id)
      .limit(1);

    if (existingUsers && existingUsers.length > 0) {
      return NextResponse.json(
        { error: DUPLICATE_EMAIL_ERROR },
        { status: 400 }
      );
    }

    const updatePayload: { full_name: string; email: string; role?: string | null } = {
      full_name: full_name.trim(),
      email: email.trim(),
    };

    if (role !== undefined) {
      updatePayload.role = role || null;
    }

    // Update user
    const { data, error } = await supabase
      .from("users")
      .update(updatePayload)
      .eq("id", id)
      .select("id, full_name, email, role");

    if (error) {
      if (isDuplicateEmailError(error)) {
        return NextResponse.json({ error: DUPLICATE_EMAIL_ERROR }, { status: 400 });
      }
      console.log(error);
      return NextResponse.json(
        { error: "Unable to update the user. Please try again." },
        { status: 500 }
      );
    }

    return NextResponse.json({ success: true, user: data[0] });
  } catch (error) {
    console.log(error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}

export async function DELETE(req: Request) {
  try {
    const auth = await requireAdmin();
    if (auth.response) return auth.response;

    const body = await req.json();
    const { id } = body;

    if (!id) {
      return NextResponse.json(
        { error: "User ID is required" },
        { status: 400 }
      );
    }

    const { error } = await supabase
      .from("users")
      .delete()
      .eq("id", id);

    if (error) {
      console.log(error);
      return NextResponse.json(
        { error: error.message },
        { status: 500 }
      );
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.log(error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
