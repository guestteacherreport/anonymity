// Persisted AI-summary failure state, shown in the Admin Reports table.
//
// Three nullable columns on reports (migration 20261222000000):
// ai_summary_school_error / ai_summary_teacher_error (NULL = no failure, text =
// readable reason) and ai_summary_failed_at. This module writes ONLY those three
// columns - never status, published_at, rating_*, counters or any other field -
// and never throws: a recording problem is logged and reported, so it can't
// disturb approval or aggregation.

import { supabase } from "@/lib/supabase";
import type { SummaryOutcome } from "@/lib/ratingSummaries";

export type Part = "school" | "teacher";
export type SummaryErrors = { school: string | null; teacher: string | null };

// Turns the technical reason of a failed outcome into one plain sentence an
// admin can read. The technical text stays in the server logs.
export function friendlyReason(reason: string): string {
  if (/could not read|could not save|was not saved|rows updated/i.test(reason)) {
    return "The database could not read or save the summary.";
  }
  if (/no usable summary|not valid JSON|was empty/i.test(reason)) {
    return "The AI did not return a usable summary.";
  }
  if (/scheduled/i.test(reason)) {
    return "The summary could not be started after approval.";
  }
  return "The AI service request failed.";
}

export const NOT_SCHEDULED_REASON = "could not be scheduled";

// What to store for one part after an attempt. undefined = leave unchanged.
//   written -> clear;  failed -> friendly reason;
//   skipped -> clear only when `clearOnSkip` (a retry that finds nothing to
//   summarise); otherwise unchanged (e.g. "not due yet" says nothing).
function nextValue(outcome: SummaryOutcome | undefined, clearOnSkip: boolean): string | null | undefined {
  if (!outcome) return undefined;
  if (outcome.status === "failed") return friendlyReason(outcome.reason);
  if (outcome.status === "written") return null;
  return clearOnSkip ? null : undefined;
}

// Records the outcome of the parts that were actually attempted. `current` is
// what is stored now (null/null for a first run). Returns the errors that remain
// after the write, or null when it could not be recorded.
export async function recordSummaryOutcomes(
  reportId: number,
  attempted: { school?: SummaryOutcome; teacher?: SummaryOutcome },
  opts: { current?: SummaryErrors; clearOnSkip?: boolean } = {}
): Promise<SummaryErrors | null> {
  const current = opts.current ?? { school: null, teacher: null };
  const clearOnSkip = opts.clearOnSkip ?? false;
  const school = nextValue(attempted.school, clearOnSkip);
  const teacher = nextValue(attempted.teacher, clearOnSkip);

  const remaining: SummaryErrors = {
    school: school === undefined ? current.school : school,
    teacher: teacher === undefined ? current.teacher : teacher,
  };

  const changed =
    (school !== undefined && school !== current.school) ||
    (teacher !== undefined && teacher !== current.teacher);
  if (!changed) return remaining; // nothing to write

  const update: Record<string, string | null> = {};
  if (school !== undefined) update.ai_summary_school_error = school;
  if (teacher !== undefined) update.ai_summary_teacher_error = teacher;
  update.ai_summary_failed_at = remaining.school || remaining.teacher ? new Date().toISOString() : null;

  try {
    const { data, error } = await supabase.from("reports").update(update).eq("id", reportId).select("id");
    if (error) throw error;
    if (!Array.isArray(data) || data.length !== 1) throw new Error(`${Array.isArray(data) ? data.length : 0} rows updated, expected 1`);
    return remaining;
  } catch (error) {
    console.error(`[AI_SUMMARY_ERROR_NOT_RECORDED] report=${reportId}:`, error);
    return null;
  }
}
