// School deletion is refused by foreign keys (Postgres 23503) when anything
// still points at a school. A batch is one statement, so nothing is deleted;
// this names the schools responsible instead of a bare "failed".
//
// Self-contained: the client is a parameter.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = { rpc: (fn: string, args?: Record<string, unknown>) => any };

export interface BlockedSchool {
  school_id: number;
  school_name: string | null;
  teachers: number;
  reports: number;
  history: number;
  total_blocked: number;
}

const part = (n: number, word: string) => (n > 0 ? `${n} ${word}${n === 1 ? "" : "s"}` : "");

export async function describeBlockedDelete(
  db: Db,
  schoolIds: (number | string)[]
): Promise<{ error: string; blocked: BlockedSchool[] }> {
  // Unavailable before the school-year migration: then the general message.
  const { data, error } = await db.rpc("schools_blocking_delete", { p_ids: schoolIds });
  const blocked = error ? [] : ((data ?? []) as BlockedSchool[]);
  if (blocked.length === 0) {
    return { error: "Nothing was deleted: at least one of these schools has linked records.", blocked };
  }
  const names = blocked.map((s) => {
    const why = [part(s.teachers, "teacher"), part(s.reports, "report"), part(s.history, "history record")].filter(Boolean);
    return `${s.school_name ?? "Unnamed school"} (ID ${s.school_id}): ${why.join(", ")}`;
  });
  const total = blocked[0].total_blocked;
  const more = total > blocked.length ? ` and ${total - blocked.length} more` : "";
  return {
    error: `Nothing was deleted. ${total} school${total === 1 ? " has" : "s have"} linked records: ${names.join("; ")}${more}. Remove ${total === 1 ? "it" : "them"} from the selection and try again.`,
    blocked,
  };
}
