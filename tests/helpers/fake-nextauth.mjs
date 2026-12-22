// Stands in for "next-auth": getServerSession returns globalThis.__t.session.
export async function getServerSession() {
  return globalThis.__t?.session ?? null;
}
