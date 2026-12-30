// Which teacher record a report may be attached to, once school years are set up.
// A teacher's CURRENT school says nothing about where they were in an earlier
// year, so only recorded memberships (teacher_school_years) prove that.
//
// Self-contained like lib/schoolYearRecords.ts: the client is a parameter.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = { from: (table: string) => any };

export type TeacherMatch = { ok: true; teacherId: number | null; ambiguous: boolean } | { ok: false };

export async function hasMembership(
  db: Db,
  teacherId: number,
  schoolId: number,
  yearId: number
): Promise<{ ok: true; member: boolean } | { ok: false }> {
  const { data, error } = await db
    .from("teacher_school_years")
    .select("id")
    .eq("teacher_id", teacherId)
    .eq("school_id", schoolId)
    .eq("school_year_id", yearId)
    .maybeSingle();
  if (error) return { ok: false };
  return { ok: true, member: Boolean(data) };
}

// The one teacher recorded at this school in this year under this name, or null
// (nobody, or more than one - never a guess; `ambiguous` tells the two apart).
export async function findMemberByName(
  db: Db,
  name: string,
  schoolId: number,
  yearId: number
): Promise<TeacherMatch> {
  const pattern = name.replace(/[%_\\]/g, (match) => `\\${match}`);
  const { data, error } = await db
    .from("teacher_school_years")
    .select("teacher_id, teachers!inner(name)")
    .eq("school_id", schoolId)
    .eq("school_year_id", yearId)
    .ilike("teachers.name", pattern)
    .limit(2);
  if (error) return { ok: false };
  return { ok: true, teacherId: data?.length === 1 ? Number(data[0].teacher_id) : null, ambiguous: (data?.length ?? 0) > 1 };
}
