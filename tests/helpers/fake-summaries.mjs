// Stands in for lib/ratingSummaries.ts when imported through the "@/" alias.
// Default: scripted by globalThis.__t.summariesImpl(input) -> outcomes | throws.
// With globalThis.__t.realSummaries = true it runs the REAL module (which talks
// to the fake supabase / openai), so routes and the aggregation module can be
// tested end to end.
import * as real from "../../lib/ratingSummaries.ts";

export async function generateRatingSummaries(input) {
  if (globalThis.__t.realSummaries) return real.generateRatingSummaries(input);
  globalThis.__t.summaryCalls.push(input);
  if (globalThis.__t.summariesImpl) return globalThis.__t.summariesImpl(input);
  return { school: { status: "written" }, teacher: { status: "written" } };
}
export const summariesFailed = (o) => o.school.status === "failed" || o.teacher.status === "failed";
export const dueForSummary = real.dueForSummary;
export async function generateYearSummaries(reportId, parts) {
  if (globalThis.__t.realSummaries) return real.generateYearSummaries(reportId, parts);
}
