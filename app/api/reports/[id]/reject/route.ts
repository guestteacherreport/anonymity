import { supabase } from "@/lib/supabase";
import { requireAdmin } from "@/lib/apiAuth";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireAdmin();
    if (auth.response) return auth.response;

    // Await params
    const { id } = await params;

    // A published report can never be rejected: it is public and its ratings
    // and counters are already (or about to be) counted, and a rejection would
    // hide it without undoing any of that. The condition is part of the UPDATE
    // itself (published_at IS NULL), so it is checked atomically: if a publish
    // lands first, the update matches no row and nothing is written. If the
    // reject lands first, the report is status 3 and the approve / cron
    // publish updates (which require status 1 / 2) can no longer match.
    // Update report status to Rejected (3)
    const { data: updated, error } = await supabase
      .from("reports")
      .update({
        status: 3,
        rejection_date: new Date().toISOString(),
      })
      .eq("id", id)
      .is("published_at", null)
      .select("id");

    if (error) {
      console.error(
        "Supabase Update Error:",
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

    if (!updated || updated.length === 0) {
      const { data: current } = await supabase
        .from("reports")
        .select("published_at")
        .eq("id", id)
        .maybeSingle();

      if (current?.published_at) {
        return Response.json(
          {
            error: "REPORT_ALREADY_PUBLISHED",
            message: "An already-published report cannot be rejected.",
          },
          { status: 409 }
        );
      }
      // No such report: unchanged from before (nothing to update, no error).
    }

    return Response.json({
      success: true,
      message: "Report rejected",
    });
  } catch (error) {
    console.error(
      "Reject report error:",
      error
    );

    return Response.json(
      {
        error: "Failed to reject report",
      },
      {
        status: 500,
      }
    );
  }
}