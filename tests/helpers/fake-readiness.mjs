// The REAL readiness rule, except when a test opens the gate with
// globalThis.__t.setupOpen = true (to exercise the set-up request itself).
export async function setupReadiness() {
  if (globalThis.__t?.setupOpen) return { ready: true, missing: [] };
  return (await import("../../lib/schoolYearReadiness.ts")).setupReadiness();
}
