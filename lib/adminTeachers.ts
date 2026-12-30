// Admin > Teachers (global teacher list): validation, search escaping and the
// list / create / update logic behind /api/admin/teachers.
//
// Self-contained (no imports) on purpose: node's test runner can load it
// directly, and the service functions take the Supabase client as a parameter
// so tests can pass a recording fake (no network, no database). List/URL
// state lives in lib/pagination.ts next to the roster state.
//
// Authorization is NOT done here: every route handler calls requireAdmin()
// before it calls anything in this file.

// Mirrors TEACHER_NAME_MAX_LENGTH in lib/teacherBulk.ts.
const TEACHER_NAME_MAX_LENGTH = 255;
const MAX_SEARCH_LENGTH = 100;

// Teacher list search length (characters, after normalisation). One-character
// searches match almost everything and cannot use the trigram index, so they
// are refused with a message rather than quietly showing an unfiltered list.
// The upper bound is MAX_SEARCH_LENGTH (the input is cut there).
export const MIN_SEARCH_CHARS = 2;
export const SEARCH_TOO_SHORT_MESSAGE = `Type at least ${MIN_SEARCH_CHARS} characters to search.`;

export const SCHOOL_LOOKUP_LIMIT = 20;
export const SCHOOL_LOOKUP_MIN_CHARS = 2;

// The list is served by the admin_search_teachers database function
// (supabase/manual-sql/20261211000000_admin_search_teachers_rpc.sql).
export const TEACHER_SEARCH_RPC = "admin_search_teachers";
// The same list with risk, rating and report count of the current school year
// (school-year migration).
export const TEACHER_YEAR_SEARCH_RPC = "admin_search_teachers_current_year";

// ── Search text ─────────────────────────────────────────────────────────────

// Cuts at $max characters (code points), never inside a surrogate pair, so an
// emoji at the boundary is kept whole or dropped whole (a split pair is not valid
// text and would be rejected by the database). The database counts characters
// the same way.
function truncateChars(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length <= max ? text : chars.slice(0, max).join("");
}

// Control characters become spaces, whitespace is collapsed and trimmed.
// Punctuation is kept: "Smith, John", O"Neil and Lee (Jr.) stay searchable.
export function normalizeSearchTerm(raw: string): string {
  return truncateChars(
    raw
      .replace(/[\u0000-\u001F\u007F]/g, " ")
      .replace(/\s+/g, " ")
      .trim(),
    MAX_SEARCH_LENGTH
  ).trim();
}

// LIMITATION (school lookup and duplicate check only): a literal asterisk cannot
// be searched through the PostgREST query builder. PostgREST rewrites every "*"
// in a like/ilike value to "%" (a documented alias) and has no way to escape
// it, so a "*" would silently become "match anything". Those searches reject
// "*" with a message (see searchTermProblem). The teacher LIST search does not
// have this limit: it runs in the admin_search_teachers function, where "*" is
// an ordinary character.
export const ASTERISK_SEARCH_MESSAGE = "The * character can't be searched. Remove it and try again.";

// Why a normalised search term can't be run by the school lookup, or null.
export function searchTermProblem(term: string): string | null {
  return term.includes("*") ? ASTERISK_SEARCH_MESSAGE : null;
}

// Why a normalised teacher-list search term can't be run, or null when it can
// (empty means "no search"). Length is counted in characters, not UTF-16 units.
export function listSearchProblem(term: string): string | null {
  if (!term) return null;
  return Array.from(term).length < MIN_SEARCH_CHARS ? SEARCH_TOO_SHORT_MESSAGE : null;
}

// Escapes text for a LIKE/ILIKE pattern so it is matched literally: backslash,
// % and _ get a backslash. It does NOT make "*" literal (see above): never pass
// a term containing "*" for a contains search; likeContains refuses to.
export function escapeLike(raw: string): string {
  return raw.replace(/[\\%_]/g, (c) => `\\${c}`);
}

// "%term%" for a contains search, or "" when there is nothing to search for.
// Throws for a term containing "*" instead of returning a pattern that would
// match more than the user typed; callers check searchTermProblem first.
export function likeContains(raw: string): string {
  const term = normalizeSearchTerm(raw);
  if (searchTermProblem(term)) throw new Error("likeContains: search term contains an unsupported '*'");
  return term ? `%${escapeLike(term)}%` : "";
}

// Case- and spacing-insensitive duplicate key (same rule as teacherNameKey in
// lib/teacherBulk.ts).
export function teacherNameKeyForQuery(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

// ── Payload validation (create / update) ────────────────────────────────────

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; message: string };

export const LOCATION_KEYS = ["city", "state", "zipcode"] as const;
export type LocationKey = (typeof LOCATION_KEYS)[number];

export interface TeacherInput {
  name: string;
  status: 0 | 1;
  schoolId: number;
  // undefined = "not sent". Content is validated separately (and for updates
  // only when the value actually changed), see validateLocationValue.
  city?: string;
  state?: string;
  zipcode?: string;
}

const CONTROL_CHARS = /[\u0000-\u001F\u007F]/;

export function normalizeTeacherName(raw: unknown): ValidationResult<string> {
  if (typeof raw !== "string") return { ok: false, message: "Teacher name is required" };
  const name = raw.trim().replace(/\s+/g, " ");
  if (!name) return { ok: false, message: "Teacher name is required" };
  if (CONTROL_CHARS.test(name)) return { ok: false, message: "Teacher name contains invalid characters" };
  if (name.length > TEACHER_NAME_MAX_LENGTH) {
    return { ok: false, message: `Teacher name must be ${TEACHER_NAME_MAX_LENGTH} characters or fewer` };
  }
  return { ok: true, value: name };
}

export function parseSchoolId(raw: unknown): number | null {
  const n = typeof raw === "number" ? raw : typeof raw === "string" && /^\d+$/.test(raw.trim()) ? Number(raw.trim()) : NaN;
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

export function parseTeacherIdParam(raw: unknown): number | null {
  return parseSchoolId(raw);
}

const LOCATION_RULES: Record<LocationKey, { label: string; max: number; pattern?: RegExp }> = {
  city: { label: "City", max: 100 },
  state: { label: "State", max: 50 },
  zipcode: { label: "Zipcode", max: 10, pattern: /^[0-9A-Za-z -]{3,10}$/ },
};

// Content rules for a location value (blank is always allowed: it falls back
// to the school's value).
export function validateLocationValue(key: LocationKey, value: string): ValidationResult<string> {
  const rule = LOCATION_RULES[key];
  if (CONTROL_CHARS.test(value) || value.length > rule.max) return { ok: false, message: `${rule.label} is invalid` };
  if (value && rule.pattern && !rule.pattern.test(value)) return { ok: false, message: `${rule.label} is invalid` };
  return { ok: true, value };
}

// Type check only: undefined stays undefined, null means blank.
function locationText(raw: unknown, key: LocationKey): ValidationResult<string | undefined> {
  if (raw === undefined) return { ok: true, value: undefined };
  if (raw === null) return { ok: true, value: "" };
  if (typeof raw !== "string") return { ok: false, message: `${LOCATION_RULES[key].label} is invalid` };
  return { ok: true, value: raw.trim() };
}

// Validates and normalises a create/update body. `parseStatus` is injected
// (lib/function's parseTeacherStatus) so this file stays dependency-free.
export function validateTeacherInput(
  body: unknown,
  parseStatus: (v: unknown) => 0 | 1 | null
): ValidationResult<TeacherInput> {
  if (!body || typeof body !== "object") return { ok: false, message: "Invalid request body" };
  const b = body as Record<string, unknown>;

  const name = normalizeTeacherName(b.name);
  if (!name.ok) return name;

  if (b.status === undefined || b.status === null || b.status === "") {
    return { ok: false, message: "Status is required" };
  }
  const status = parseStatus(b.status);
  if (status === null) return { ok: false, message: "Invalid status: expected Active or Inactive" };

  const schoolId = parseSchoolId(b.school_id);
  if (schoolId === null) return { ok: false, message: "Please select a school" };

  const value: TeacherInput = { name: name.value, status, schoolId };
  for (const key of LOCATION_KEYS) {
    const text = locationText(b[key], key);
    if (!text.ok) return text;
    value[key] = text.value;
  }
  return { ok: true, value };
}

// ── Service layer (Supabase client injected) ────────────────────────────────

// The query builder's generic types are too deep to model here.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Db = { from: (table: string) => any; rpc?: (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> };

export interface ServiceResult {
  status: number;
  body: Record<string, unknown>;
}

const fail = (status: number, message: string): ServiceResult => ({ status, body: { success: false, message } });
const serverError = (what: string): ServiceResult => fail(500, `Failed to ${what}`);

export const REASSIGN_BLOCKED_MESSAGE =
  "This teacher has reports or calendar events, so they can't be moved to another school. Create the teacher at the new school and set this teacher to Inactive instead.";
export const DUPLICATE_MESSAGE = "A teacher with this name already exists at the selected school";

export interface TeacherListQuery {
  page: number;
  pageSize: number;
  q: string;
  state: string;
  status: string;
  risk: string;
}

export interface TeacherRow {
  id: number;
  name: string | null;
  status: number | null;
  risk: string | null;
  total_reports: number | null;
  school_id: number | null;
  schools: { id: number; school_name: string | null; city: string | null; state: string | null } | null;
}

export interface TeacherListPagination {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  requestedPage: number | null;
}

const isCount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;

// Checks the shape of what admin_search_teachers returned before it is passed
// on, so a wrong or partial payload becomes a 500 instead of a broken page.
export function parseTeacherListPayload(
  data: unknown
): { teachers: TeacherRow[]; pagination: TeacherListPagination } | null {
  if (!data || typeof data !== "object") return null;
  const d = data as Record<string, unknown>;
  const p = d.pagination as Record<string, unknown> | null | undefined;
  if (!Array.isArray(d.teachers) || !p || typeof p !== "object") return null;
  if (!isCount(p.total) || !isCount(p.totalPages) || !isCount(p.pageSize) || !isCount(p.page) || p.page < 1) return null;
  const requested = typeof p.requestedPage === "number" && Number.isFinite(p.requestedPage) ? p.requestedPage : null;
  return {
    teachers: d.teachers as TeacherRow[],
    pagination: { page: p.page, pageSize: p.pageSize, total: p.total, totalPages: p.totalPages, requestedPage: requested },
  };
}

// admin_search_teachers returns teachers.risk exactly as stored, and that column
// is also written by the legacy (version 1, "Would you return?") formula. Only a
// teacher with at least one counted version-2 rating review (rating_review_count
// > 0) has a risk that belongs to the new Teacher Rating, so for every other row
// the risk is blanked (the page then shows N/A). The function is not changed: one
// extra read of rating_review_count and rating_avg (the Avg Rating column) for
// the page's ids. If that read fails, risk and rating are hidden for the whole
// page (fail closed) rather than shown unverified.
// Note: the risk FILTER still runs inside the function on the stored value.
async function keepOnlyV2Risk(db: Db, teachers: TeacherRow[]): Promise<TeacherRow[]> {
  if (teachers.length === 0) return teachers;
  const rated = new Map<number, { rating_avg: number | string | null; rating_review_count: number }>();
  try {
    const { data, error } = await db
      .from("teachers")
      .select("id, rating_review_count, rating_avg")
      .in("id", teachers.map((t) => t.id));
    if (error) throw error;
    for (const row of (data ?? []) as { id: number; rating_review_count: number | null; rating_avg: number | string | null }[]) {
      const count = Number(row.rating_review_count);
      if (count > 0) rated.set(Number(row.id), { rating_avg: row.rating_avg, rating_review_count: count });
    }
  } catch (error) {
    console.error("Admin teachers list: could not read rating_review_count; hiding risk on this page:", error);
  }
  return teachers.map((t) => {
    const rating = rated.get(Number(t.id));
    return rating ? { ...t, ...rating } : { ...t, risk: null, rating_avg: null, rating_review_count: 0 };
  });
}

// List: one database call (admin_search_teachers) returns the page and the
// exact total. Searching teacher name OR school name, filtering, ordering
// (name, id), pagination and page clamping all happen there, so the result is
// complete (no cap on matching schools) and consistent (one snapshot).
// pagination.page is the page actually returned: it differs from the requested
// page when that page no longer exists, and the client moves its URL to it
// (lib/pagination.ts pageSyncTarget).
export async function listTeachers(db: Db, s: TeacherListQuery, currentYear = false): Promise<ServiceResult> {
  const term = normalizeSearchTerm(s.q);
  // Never fall through to an unfiltered list for a term we can't search for.
  const problem = listSearchProblem(term);
  if (problem) return fail(400, problem);
  if (!db.rpc) return serverError("fetch teachers");

  const { data, error } = await db.rpc(currentYear ? TEACHER_YEAR_SEARCH_RPC : TEACHER_SEARCH_RPC, {
    p_q: term || null,
    p_state: s.state === "All" ? null : s.state,
    p_status: s.status === "All" ? null : s.status === "Active" ? 1 : 0,
    p_risk: s.risk === "All" ? null : s.risk,
    p_page: s.page,
    p_page_size: s.pageSize,
  });
  if (error) {
    console.error("Admin teachers list error:", error);
    return serverError("fetch teachers");
  }

  const parsed = parseTeacherListPayload(data);
  if (!parsed) {
    console.error("Admin teachers list: unexpected admin_search_teachers payload");
    return serverError("fetch teachers");
  }
  // The current-year function already returns that year's rating and risk, and
  // filters on them.
  const teachers = currentYear ? parsed.teachers : await keepOnlyV2Risk(db, parsed.teachers);
  return { status: 200, body: { success: true, teachers, pagination: parsed.pagination } };
}
type SchoolRow = { id: number; city: string | null; state: string | null; zipcode: string | null };

async function fetchSchool(db: Db, schoolId: number) {
  const { data, error } = await db
    .from("schools")
    .select("id, city, state, zipcode")
    .eq("id", schoolId)
    .maybeSingle();
  return { school: (data as SchoolRow | null) ?? null, failed: Boolean(error), error };
}

// Same-name teacher at the school (case/spacing-insensitive, like bulk add).
// There is no database uniqueness constraint, so this check can race with a
// concurrent write: duplicate protection is best-effort until a constraint or
// locking RPC is approved.
async function findDuplicate(db: Db, schoolId: number, name: string, excludeTeacherId?: number) {
  // A "*" in the name is read by PostgREST as "%", so the query returns a
  // superset of the true matches; the exact key comparison below discards the
  // extras, so nothing unrelated is ever reported as a duplicate. The wider
  // limit for such names keeps extras from crowding out a real match (best
  // effort: this check is not race-proof either way).
  let query = db
    .from("teachers")
    .select("id, name")
    .eq("school_id", schoolId)
    .ilike("name", escapeLike(name))
    .limit(name.includes("*") ? 200 : 5);
  if (excludeTeacherId !== undefined) query = query.neq("id", excludeTeacherId);
  const { data, error } = await query;
  if (error) return { failed: true, duplicate: false, error };
  const key = teacherNameKeyForQuery(name);
  const duplicate = ((data || []) as { name: string | null }[]).some((t) => teacherNameKeyForQuery(t.name || "") === key);
  return { failed: false, duplicate, error: null };
}

// Existence checks (limit 1), not counts. Fails closed: an error is reported
// as `failed`, never as "no history".
async function teacherHasHistory(db: Db, teacherId: number) {
  const [reports, events] = await Promise.all([
    db.from("reports").select("id").eq("teacher_id", teacherId).limit(1),
    db.from("calendar_event").select("id").eq("teacher_id", teacherId).limit(1),
  ]);
  if (reports.error || events.error) return { failed: true, has: false, error: reports.error || events.error };
  return { failed: false, has: (reports.data?.length || 0) > 0 || (events.data?.length || 0) > 0, error: null };
}

// Create: school lookup and duplicate check run in parallel (one round), then
// the insert. 3 requests in 2 rounds (was 3 sequential).
export async function createTeacher(
  db: Db,
  body: unknown,
  parseStatus: (v: unknown) => 0 | 1 | null
): Promise<ServiceResult> {
  const parsed = validateTeacherInput(body, parseStatus);
  if (!parsed.ok) return fail(400, parsed.message);
  const input = parsed.value;

  for (const key of LOCATION_KEYS) {
    const value = input[key];
    if (value !== undefined) {
      const check = validateLocationValue(key, value);
      if (!check.ok) return fail(400, check.message);
    }
  }

  const [lookup, dup] = await Promise.all([
    fetchSchool(db, input.schoolId),
    findDuplicate(db, input.schoolId, input.name),
  ]);

  if (lookup.failed) {
    console.error("Admin teacher create school lookup error:", lookup.error);
    return serverError("add teacher");
  }
  if (!lookup.school) return fail(404, "Selected school was not found");
  if (dup.failed) {
    console.error("Admin teacher create duplicate check error:", dup.error);
    return serverError("add teacher");
  }
  if (dup.duplicate) return fail(409, DUPLICATE_MESSAGE);
  const school = lookup.school;

  const { data, error } = await db
    .from("teachers")
    .insert([
      {
        name: input.name,
        school_id: input.schoolId,
        status: input.status,
        city: input.city || school.city || null,
        state: input.state || school.state || null,
        zipcode: input.zipcode || school.zipcode || null,
      },
    ])
    .select("id, name")
    .single();

  if (error) {
    console.error("Admin teacher create error:", error);
    return serverError("add teacher");
  }
  return { status: 201, body: { success: true, message: "Teacher added successfully", teacher: data } };
}

// Update. Requests:
//   nothing changed ......... 1 (read current row)
//   status-only edit ........ 2 (read current row, update)
//   name change ............. 3 (read, duplicate check, update)
//   school change ........... 3 rounds: read, then history x2 + school + duplicate in parallel, update
// (was always 4 sequential). Location is only touched when explicitly changed
// or when the school changes; unchanged location values are neither re-sent
// nor re-validated, so legacy values that fail today's rules never block an edit.
export async function updateTeacher(
  db: Db,
  teacherId: number,
  body: unknown,
  parseStatus: (v: unknown) => 0 | 1 | null
): Promise<ServiceResult> {
  const parsed = validateTeacherInput(body, parseStatus);
  if (!parsed.ok) return fail(400, parsed.message);
  const input = parsed.value;

  const sentKeys = LOCATION_KEYS.filter((k) => input[k] !== undefined);
  const { data: current, error: currentError } = await db
    .from("teachers")
    .select(["id", "name", "status", "school_id", ...sentKeys].join(", "))
    .eq("id", teacherId)
    .maybeSingle();

  if (currentError) {
    console.error("Admin teacher update lookup error:", currentError);
    return serverError("update teacher");
  }
  if (!current) return fail(404, "Teacher not found");

  const schoolChanged = current.school_id !== input.schoolId;
  const nameChanged = current.name !== input.name;
  const statusChanged = parseStatus(current.status) !== input.status;

  // Only values that differ from what is stored count as an edit.
  const changedLocation = sentKeys.filter((k) => (input[k] ?? "") !== String(current[k] ?? "").trim());
  for (const key of changedLocation) {
    const check = validateLocationValue(key, input[key] ?? "");
    if (!check.ok) return fail(400, check.message);
  }

  if (!schoolChanged && !nameChanged && !statusChanged && changedLocation.length === 0) {
    return { status: 200, body: { success: true, message: "Teacher updated successfully" } };
  }

  // A blank explicit location falls back to the school, as on create.
  const needSchool = schoolChanged || changedLocation.some((k) => !input[k]);

  const [history, lookup, dup] = await Promise.all([
    schoolChanged ? teacherHasHistory(db, teacherId) : null,
    needSchool ? fetchSchool(db, input.schoolId) : null,
    schoolChanged || nameChanged ? findDuplicate(db, input.schoolId, input.name, teacherId) : null,
  ]);

  if (history) {
    if (history.failed) {
      console.error("Admin teacher reassignment history check error:", history.error);
      return serverError("update teacher");
    }
    // Once school years are set up a transfer is allowed: the database records
    // both schools for the year, earlier years are not touched, and reports keep
    // their own school_id (access is checked per report). Before that there is
    // nowhere to record the old school, so a teacher with history stays.
    if (history.has) {
      const { data: currentYear, error: yearError } = await db
        .from("school_years")
        .select("id")
        .eq("is_current", true)
        .maybeSingle();
      // 42P01 / PGRST205: the school-year tables are not installed.
      if (yearError && yearError.code !== "42P01" && yearError.code !== "PGRST205") {
        console.error("Admin teacher reassignment year check error:", yearError);
        return serverError("update teacher");
      }
      if (!currentYear?.id) return fail(409, REASSIGN_BLOCKED_MESSAGE);
    }
  }
  if (lookup) {
    if (lookup.failed) {
      console.error("Admin teacher update school lookup error:", lookup.error);
      return serverError("update teacher");
    }
    if (!lookup.school) return fail(404, "Selected school was not found");
  }
  if (dup) {
    if (dup.failed) {
      console.error("Admin teacher update duplicate check error:", dup.error);
      return serverError("update teacher");
    }
    if (dup.duplicate) return fail(409, DUPLICATE_MESSAGE);
  }
  const school = lookup?.school ?? null;

  const update: Record<string, unknown> = {
    name: input.name,
    status: input.status,
    updated_at: new Date().toISOString(),
  };
  if (schoolChanged) update.school_id = input.schoolId;
  for (const key of LOCATION_KEYS) {
    if (changedLocation.includes(key)) update[key] = input[key] || school?.[key] || null;
    // Moving schools re-bases location on the new school unless it was edited.
    else if (schoolChanged) update[key] = school?.[key] || null;
  }

  const { error } = await db.from("teachers").update(update).eq("id", teacherId);
  if (error) {
    console.error("Admin teacher update error:", error);
    return serverError("update teacher");
  }
  return { status: 200, body: { success: true, message: "Teacher updated successfully" } };
}

// ── UI helper ───────────────────────────────────────────────────────────────

// After an edit, says why the teacher may no longer be in the current list
// (status/state filter or search), or null when nothing explains it.
export function describeFilterHiding(
  list: { q: string; state: string; status: string },
  saved: { name: string; status: 0 | 1; schoolName: string; schoolState: string | null }
): string | null {
  const reasons: string[] = [];
  const statusLabel = saved.status === 1 ? "Active" : "Inactive";
  if (list.status !== "All" && list.status !== statusLabel) {
    reasons.push(`the Status: ${list.status} filter (this teacher is now ${statusLabel})`);
  }
  if (list.state !== "All" && (saved.schoolState || "").toUpperCase() !== list.state) {
    reasons.push(`the State: ${list.state} filter`);
  }
  const term = normalizeSearchTerm(list.q).toLowerCase();
  if (term && !saved.name.toLowerCase().includes(term) && !saved.schoolName.toLowerCase().includes(term)) {
    reasons.push(`the current search "${normalizeSearchTerm(list.q)}"`);
  }
  if (reasons.length === 0) return null;
  return `It may no longer appear in this list because of ${reasons.join(" and ")}.`;
}
