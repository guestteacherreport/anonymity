// Default: the caller is an admin. A test can deny access by setting
// globalThis.__t.adminDenied to the Response the route should return.
// A test can instead set globalThis.__t.useRealAuth = true: the REAL lib/apiAuth
// then decides, from globalThis.__t.session (next-auth is faked), so the 401 /
// 403 / allowed outcomes come from the production authorization code.
async function real() {
  return import("../../lib/apiAuth.ts");
}
export async function requireAdmin() {
  if (globalThis.__t?.useRealAuth) return (await real()).requireAdmin();
  const denied = globalThis.__t?.adminDenied;
  return denied ? { response: denied } : {};
}
// Same default as requireAdmin: allowed, unless a test sets globalThis.__t.adminDenied.
export async function requireRole(roles) {
  if (globalThis.__t?.useRealAuth) return (await real()).requireRole(roles);
  const denied = globalThis.__t?.adminDenied;
  return denied ? { response: denied } : {};
}

// Always the REAL check, from globalThis.__t.session (next-auth is faked).
export async function requireSession() {
  return (await real()).requireSession();
}
