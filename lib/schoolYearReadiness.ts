// Is initial school-year set-up allowed yet? It cannot be undone, so it stays
// closed until BOTH are true:
//  1. every feature below is built (change to true in the commit that ships it);
//  2. the server has SCHOOL_YEAR_SETUP_ENABLED=true.
// Server-only: the API refuses set-up itself; the page just shows the answer.

export const SETUP_PREREQUISITES: Record<string, boolean> = {
  "Yearly statistics": true,
  "Past-year screens": true,
  "School-year rollover": true,
};

export interface SetupReadiness {
  ready: boolean;
  missing: string[];
}

export function setupReadiness(
  env: Record<string, string | undefined> = process.env,
  prerequisites: Record<string, boolean> = SETUP_PREREQUISITES
): SetupReadiness {
  const missing = Object.keys(prerequisites).filter((name) => !prerequisites[name]);
  return { ready: missing.length === 0 && env.SCHOOL_YEAR_SETUP_ENABLED === "true", missing };
}
