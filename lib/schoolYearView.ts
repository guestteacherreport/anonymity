// Which school year a school or teacher page shows. Not set up yet: the lifetime
// figures, as before. Set up: the current year by default. Only admins and guest
// teachers may ask for another configured year (or "all"); everyone else gets
// the current year whatever they ask, and is not told about other years.
// Enforced here, on the server: the page's selector is only a convenience.

import { listSchoolYears, type SchoolYearRecord } from "@/lib/schoolYearRecords";

type Db = Parameters<typeof listSchoolYears>[0];

export const canViewPastYears = (role: string | null | undefined) =>
  role === "admin" || role === "guest_teacher";

export type YearView =
  | { ok: false }
  | { ok: true; years: SchoolYearRecord[]; year: SchoolYearRecord | null; canViewPast: boolean };

export async function resolveYearView(
  db: Db,
  requested: string | null,
  role: string | null | undefined
): Promise<YearView> {
  const result = await listSchoolYears(db);
  if (!result.ok) return { ok: false };
  const years = Array.isArray(result.value) ? result.value : [];
  const canViewPast = canViewPastYears(role);
  const current = years.find((y) => y.is_current);
  if (!current) return { ok: true, years: [], year: null, canViewPast };
  if (!canViewPast) return { ok: true, years: [current], year: current, canViewPast };
  if (requested === "all") return { ok: true, years, year: null, canViewPast };
  const year = years.find((y) => String(y.start_year) === requested) ?? current;
  return { ok: true, years, year, canViewPast };
}

// What the pages need to draw the selector.
export const yearFields = (view: Extract<YearView, { ok: true }>) => ({
  school_years: view.years.map((y) => ({ start_year: y.start_year, label: y.label, is_current: y.is_current })),
  selected_year: view.year ? String(view.year.start_year) : "all",
  can_view_past_years: view.canViewPast,
});
