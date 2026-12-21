// Default: the caller is an admin. A test can deny access by setting
// globalThis.__t.adminDenied to the Response the route should return.
export async function requireAdmin() {
  const denied = globalThis.__t?.adminDenied;
  return denied ? { response: denied } : {};
}
