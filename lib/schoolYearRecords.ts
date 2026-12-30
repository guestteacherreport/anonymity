// Stored school years (table school_years, Milestone 2): validation, the data
// access behind the School Years feature and the rules that depend on a year.
//
// lib/schoolYear.ts is the older clock-based label helper used by the
// per-school School Year field; it goes away when that field does.
//
// Self-contained (no imports) on purpose, like lib/adminTeachers.ts: node's test
// runner loads it directly and the functions take the Supabase client as a
// parameter. Authorization is NOT done here: route handlers check it first.

export const SCHOOL_YEAR_MIN_START = 2000;
export const SCHOOL_YEAR_MAX_START = 2100;
export const SCHOOL_YEAR_COLUMNS = "id, start_year, label, start_date, end_date, is_current, created_at";

export interface SchoolYearRecord {
  id: number;
  start_year: number;
  label: string;
  start_date: string;
  end_date: string;
  is_current: boolean;
  created_at?: string;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Db = { from: (table: string) => any; rpc: (fn: string, args?: Record<string, unknown>) => any };

export type Result<T> = { ok: true; value: T } | { ok: false; status: number; message: string };

const fail = (status: number, message: string) => ({ ok: false as const, status, message });
const done = <T>(value: T) => ({ ok: true as const, value });

type DbError = { code?: string; message?: string };

// The migration has not been applied to this database yet (Postgres and
// PostgREST codes for "no such table").
export function isSchoolYearsMissing(error: DbError | null | undefined): boolean {
  return error?.code === "42P01" || error?.code === "PGRST205";
}

// 2026, "2026" or "2026-2027" -> 2026. Anything else -> null.
export function parseSchoolYearStart(raw: unknown): number | null {
  let start = NaN;
  if (typeof raw === "number") start = raw;
  else if (typeof raw === "string") {
    const m = /^(\d{4})(?:-(\d{4}))?$/.exec(raw.trim());
    if (m && (m[2] === undefined || Number(m[2]) === Number(m[1]) + 1)) start = Number(m[1]);
  }
  return Number.isInteger(start) && start >= SCHOOL_YEAR_MIN_START && start <= SCHOOL_YEAR_MAX_START ? start : null;
}

// Start year of the school year (1 Aug - 31 Jul) holding a "YYYY-MM-DD" date,
// or null when it is not a real date. Same rule as the database trigger.
export function assignmentStartYear(value: unknown): number | null {
  const m = typeof value === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null;
  if (!m) return null;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return month >= 8 ? year : year - 1;
}

export type AssignmentCheck =
  | { ok: true; initialized: false }
  | { ok: true; initialized: true; yearId: number; isCurrentYear: boolean }
  | { ok: false; message: string };

// The furthest-ahead time zone is UTC+14, so no user's "today" is later.
const latestLocalDate = (now: Date) => new Date(now.getTime() + 14 * 60 * 60 * 1000).toISOString().slice(0, 10);

// Rule for a new report once school years are set up: the Date of Assignment
// must be a real date, not in the future, inside a year that has been added.
// Before set-up everything passes, as before.
export function checkAssignmentDate(
  date: unknown,
  years: { id: number; start_year: number; is_current: boolean }[],
  now: Date = new Date()
): AssignmentCheck {
  if (!years.some((y) => y.is_current)) return { ok: true, initialized: false };
  const start = assignmentStartYear(date);
  if (start === null) return { ok: false, message: "Enter a valid Date of Assignment." };
  if ((date as string) > latestLocalDate(now)) {
    return { ok: false, message: "The Date of Assignment can't be in the future." };
  }
  const year = years.find((y) => y.start_year === start);
  if (!year) {
    return {
      ok: false,
      message: `Reports for the ${start}-${start + 1} school year aren't being accepted. Check the Date of Assignment.`,
    };
  }
  return { ok: true, initialized: true, yearId: year.id, isCurrentYear: year.is_current };
}

// True when the assignment happened before the current school year. Such a
// report must not add anyone to the current roster. Unknown date or no current
// year: false, which is how the app behaved before school years.
export function isPastYearAssignment(date: unknown, current: { start_year: number } | null): boolean {
  const start = assignmentStartYear(date);
  return current !== null && start !== null && start < current.start_year;
}

// Which year a visitor gets. Only admins and guest teachers may see anything
// but the current year; everyone else gets the current year whatever they ask.
export function resolveViewYear(
  role: string | null | undefined,
  requestedId: unknown,
  years: SchoolYearRecord[]
): SchoolYearRecord | null {
  const current = years.find((y) => y.is_current) ?? null;
  if (role !== "admin" && role !== "guest_teacher") return current;
  return years.find((y) => String(y.id) === String(requestedId)) ?? current;
}

export async function listSchoolYears(db: Db): Promise<Result<SchoolYearRecord[]>> {
  const { data, error } = await db
    .from("school_years")
    .select(SCHOOL_YEAR_COLUMNS)
    .order("start_year", { ascending: false });
  if (error) {
    if (isSchoolYearsMissing(error)) return done([]);
    return fail(500, "Failed to fetch school years");
  }
  return done((data ?? []) as SchoolYearRecord[]);
}

// null = not set up (no current year, or no table yet). A real database error
// is a failure, never "not set up".
export async function getCurrentSchoolYearRecord(db: Db): Promise<Result<SchoolYearRecord | null>> {
  const { data, error } = await db
    .from("school_years")
    .select(SCHOOL_YEAR_COLUMNS)
    .eq("is_current", true)
    .maybeSingle();
  if (error) {
    if (isSchoolYearsMissing(error)) return done(null);
    return fail(500, "Failed to read the current school year");
  }
  return done((data as SchoolYearRecord | null) ?? null);
}

const NOT_INSTALLED_MESSAGE = "School years aren't available yet: the database update hasn't been applied.";

// Missing table, or missing function (PostgREST / Postgres codes).
const isNotInstalled = (error: DbError) =>
  isSchoolYearsMissing(error) || error.code === "PGRST202" || error.code === "42883";

export interface AddYearPreview {
  start_year: number;
  already_added: boolean;
  set_up: boolean;
  assignable: number;
  left_unassigned: number;
  invalid_date: number;
}

// Read-only: what adding the year would do to existing reports.
export async function previewAddSchoolYear(db: Db, raw: unknown): Promise<Result<AddYearPreview>> {
  const startYear = parseSchoolYearStart(raw);
  if (startYear === null) return fail(400, "Enter a school year like 2027-2028");

  const { data, error } = await db.rpc("preview_add_school_year", { p_start_year: startYear });
  if (error) {
    if (isNotInstalled(error)) return fail(503, NOT_INSTALLED_MESSAGE);
    return fail(500, "Failed to prepare the preview");
  }
  if (!data) return fail(500, "Failed to prepare the preview");
  return done(data as AddYearPreview);
}

// Adds a year. It is never made current here: that happens only through
// initializeSchoolYears (once) and the rollover. expectedReports is the number
// the admin confirmed; the database recounts and refuses if it differs.
export async function createSchoolYear(
  db: Db,
  raw: unknown,
  userId: number,
  expectedReports: unknown
): Promise<Result<{ start_year: number; reports_assigned: number }>> {
  const startYear = parseSchoolYearStart(raw);
  if (startYear === null) return fail(400, "Enter a school year like 2027-2028");
  if (typeof expectedReports !== "number" || !Number.isInteger(expectedReports) || expectedReports < 0) {
    return fail(400, "Review the affected reports before adding the year");
  }

  const { data, error } = await db.rpc("add_school_year", {
    p_start_year: startYear,
    p_user_id: userId,
    p_expected_reports: expectedReports,
  });
  if (error) {
    if (error.code === "23505") return fail(409, "That school year already exists");
    if (error.code === "GTY04") {
      return fail(409, "The number of affected reports changed. Review it again. Nothing was changed.");
    }
    if (isNotInstalled(error)) return fail(503, NOT_INSTALLED_MESSAGE);
    return fail(500, wasRolledBack(error) ? "Failed to add the school year. Nothing was changed." : UNCONFIRMED_ADD_MESSAGE);
  }
  if (!data) return fail(500, UNCONFIRMED_ADD_MESSAGE);
  return done(data as { start_year: number; reports_assigned: number });
}

// Removes a year added by mistake. The current year and any year with records
// are refused: reports, teacher records, statistics and set-up / rollover history
// all reference the year without cascading, so only an unused year can go.
export async function removeSchoolYear(db: Db, raw: unknown): Promise<Result<null>> {
  const startYear = parseSchoolYearStart(raw);
  if (startYear === null) return fail(400, "Choose the school year to remove");
  const { data, error } = await db.from("school_years").select("id").eq("start_year", startYear).maybeSingle();
  if (error) return fail(500, "Failed to delete the school year");
  if (!data) return fail(404, "That school year doesn't exist");
  return deleteSchoolYear(db, Number((data as { id: number }).id));
}

export async function deleteSchoolYear(db: Db, id: number): Promise<Result<null>> {
  const { data, error } = await db
    .from("school_years")
    .delete()
    .eq("id", id)
    .eq("is_current", false)
    .select("id");
  if (error) {
    if (error.code === "23503") return fail(409, "This school year has records and can't be deleted");
    return fail(500, "Failed to delete the school year");
  }
  if (!data || data.length === 0) return fail(409, "The current school year can't be deleted, or it no longer exists");
  return done(null);
}

// The initial set-up as recorded by the database.
export interface SetupRecord {
  to_year_id: number;
  performed_at: string;
  schools_count: number;
  teachers_count: number;
  inactive_teachers_count: number;
  reports_assigned_count: number;
  reports_unassigned_count: number;
}

export interface SchoolYearsOverview {
  migrationReady: boolean;
  // initialized: teacher records have been created for the year (by set-up, and
  // later by a rollover). A year that was only added is "configured".
  years: (SchoolYearRecord & { initialized: boolean })[];
  setup: SetupRecord | null;
  rollovers: RolloverRecord[];
}

export interface RolloverRecord {
  from_label: string;
  to_label: string;
  performed_at: string;
  schools_count: number;
  teachers_count: number;
  inactive_teachers_count: number;
}

export async function getSchoolYearsOverview(db: Db): Promise<Result<SchoolYearsOverview>> {
  const years = await db.from("school_years").select(SCHOOL_YEAR_COLUMNS).order("start_year", { ascending: false });
  if (years.error) {
    if (isSchoolYearsMissing(years.error)) return done({ migrationReady: false, years: [], setup: null, rollovers: [] });
    return fail(500, "Failed to fetch school years");
  }
  const rollovers = await db
    .from("school_year_rollovers")
    .select(
      "from_year_id, to_year_id, performed_at, schools_count, teachers_count, inactive_teachers_count, reports_assigned_count, reports_unassigned_count"
    );
  if (rollovers.error) return fail(500, "Failed to fetch the set-up status");

  const rows = (rollovers.data ?? []) as (SetupRecord & { from_year_id: number | null })[];
  const initialized = new Set(rows.map((r) => r.to_year_id));
  const first = rows.find((r) => r.from_year_id === null);
  const labelOf = (id: number | null) =>
    ((years.data ?? []) as SchoolYearRecord[]).find((y) => y.id === id)?.label ?? "";
  return done({
    migrationReady: true,
    years: ((years.data ?? []) as SchoolYearRecord[]).map((y) => ({ ...y, initialized: initialized.has(y.id) })),
    setup: first ?? null,
    rollovers: rows
      .filter((r) => r.from_year_id !== null)
      .sort((a, b) => String(b.performed_at).localeCompare(String(a.performed_at)))
      .map((r) => ({
        from_label: labelOf(r.from_year_id),
        to_label: labelOf(r.to_year_id),
        performed_at: r.performed_at,
        schools_count: r.schools_count,
        teachers_count: r.teachers_count,
        inactive_teachers_count: r.inactive_teachers_count,
      })),
  });
}

export interface SetupPreview {
  start_year: number;
  already_set_up: boolean;
  schools: number;
  teachers: { total: number; with_school: number; without_school: number; inactive: number };
  reports: {
    total: number;
    selected_year: number;
    other_years: number;
    outside_years: number;
    invalid_date: number;
    feedback_only: number;
    without_teacher: number;
  };
}

// Read-only: the database function is STABLE and cannot write.
export async function previewSchoolYearSetup(db: Db, raw: unknown): Promise<Result<SetupPreview>> {
  const startYear = parseSchoolYearStart(raw);
  if (startYear === null) return fail(400, "Enter a school year like 2026-2027");

  const { data, error } = await db.rpc("preview_school_year_setup", { p_start_year: startYear });
  if (error) {
    if (isNotInstalled(error)) return fail(503, NOT_INSTALLED_MESSAGE);
    return fail(500, "Failed to prepare the preview");
  }
  if (!data) return fail(500, "Failed to prepare the preview");
  return done(data as SetupPreview);
}

// The admin confirms by typing the year being made current.
export function isSetupConfirmed(raw: unknown, confirmation: unknown): boolean {
  const start = parseSchoolYearStart(raw);
  return start !== null && typeof confirmation === "string" && confirmation.trim() === `${start}-${start + 1}`;
}

export interface InitializeSummary {
  school_year_id: number;
  schools: number;
  teachers: number;
  inactive_teachers: number;
  reports_assigned: number;
  reports_unassigned: number;
}

// A five-character SQLSTATE means the database itself rejected the transaction,
// so it was rolled back. Anything else (network, gateway, class 08 connection
// errors) may have happened after the commit.
const wasRolledBack = (error: DbError) => /^(?!08)[0-9A-Z]{5}$/.test(error.code ?? "");

const UNCONFIRMED_ADD_MESSAGE = "The year could not be confirmed. Reload this page to see whether it was added.";
const UNCONFIRMED_MESSAGE = "The set-up could not be confirmed. Reload this page to see whether it completed.";

export async function initializeSchoolYears(db: Db, raw: unknown, userId: number): Promise<Result<InitializeSummary>> {
  const startYear = parseSchoolYearStart(raw);
  if (startYear === null) return fail(400, "Enter a school year like 2026-2027");

  const { data, error } = await db.rpc("initialize_school_years", { p_start_year: startYear, p_user_id: userId });
  if (error) {
    if (error.code === "GTY01") return fail(409, "School years are already set up");
    if (isNotInstalled(error)) return fail(503, NOT_INSTALLED_MESSAGE);
    if (wasRolledBack(error)) {
      return fail(500, "Failed to set up school years. Nothing was changed.");
    }
    return fail(500, UNCONFIRMED_MESSAGE);
  }
  if (!data) return fail(500, UNCONFIRMED_MESSAGE);
  return done(data as InitializeSummary);
}

// ---- Annual rollover -------------------------------------------------------

export interface RolloverPreview {
  from_start_year: number | null;
  to_start_year: number;
  problem: "not_set_up" | "not_added" | "not_later" | "not_next" | "already_used" | null;
  schools: number;
  teachers: number;
  inactive_teachers: number;
  teachers_without_school: number;
  reports_in_new_year: number;
  unlinked_reports_in_new_year: number;
}

export interface RolloverSummary {
  from_start_year: number;
  to_start_year: number;
  performed_at: string;
  schools: number;
  teachers: number;
  inactive_teachers: number;
}

export async function previewRollover(db: Db, raw: unknown): Promise<Result<RolloverPreview>> {
  const startYear = parseSchoolYearStart(raw);
  if (startYear === null) return fail(400, "Choose the new school year");

  const { data, error } = await db.rpc("preview_school_year_rollover", { p_to_start_year: startYear });
  if (error) {
    if (isNotInstalled(error)) return fail(503, NOT_INSTALLED_MESSAGE);
    return fail(500, "Failed to prepare the preview");
  }
  if (!data) return fail(500, "Failed to prepare the preview");
  return done(data as RolloverPreview);
}

const ROLLOVER_REFUSALS: Record<string, string> = {
  GTV01: "School years aren't set up yet.",
  GTV02: "The current school year has already changed. Reload this page.",
  GTV03: "That school year hasn't been added.",
  GTV04: "Only the school year straight after the current one can be rolled into.",
  GTV05: "The number of schools or teachers changed since the preview. Preview again.",
};
const UNCONFIRMED_ROLLOVER_MESSAGE =
  "The rollover could not be confirmed. Reload this page to see which school year is current before trying again.";

// expected: the figures the admin confirmed. The database recounts under a lock
// and refuses if anything differs, so a repeated request cannot run twice.
export async function rolloverSchoolYear(
  db: Db,
  input: { fromYear: unknown; toYear: unknown; expectedSchools: unknown; expectedTeachers: unknown },
  userId: number
): Promise<Result<RolloverSummary>> {
  const from = parseSchoolYearStart(input.fromYear);
  const to = parseSchoolYearStart(input.toYear);
  const counts = [input.expectedSchools, input.expectedTeachers];
  if (from === null || to === null || counts.some((n) => typeof n !== "number" || !Number.isInteger(n) || n < 0)) {
    return fail(400, "Preview the rollover before confirming it");
  }

  const { data, error } = await db.rpc("rollover_school_year", {
    p_from_start_year: from,
    p_to_start_year: to,
    p_user_id: userId,
    p_expected_schools: input.expectedSchools,
    p_expected_teachers: input.expectedTeachers,
  });
  if (error) {
    const refused = ROLLOVER_REFUSALS[error.code ?? ""];
    if (refused) return fail(409, `${refused} Nothing was changed.`);
    if (isNotInstalled(error)) return fail(503, NOT_INSTALLED_MESSAGE);
    return fail(500, wasRolledBack(error) ? "The rollover failed. Nothing was changed." : UNCONFIRMED_ROLLOVER_MESSAGE);
  }
  if (!data) return fail(500, UNCONFIRMED_ROLLOVER_MESSAGE);
  return done(data as RolloverSummary);
}
