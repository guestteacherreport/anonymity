// Which admin sidebar item is highlighted for a path. Matches on a path
// boundary (so "/admin/teachers" never lights up for "/admin/teachers-x") and
// sends /admin/teachers/import to Schools: that page is opened from a school's
// Teachers tab, not from the Teachers list.
const TEACHER_IMPORT_PATH = "/admin/teachers/import";

function onPath(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function isAdminNavActive(pathname: string, href: string): boolean {
  const isImport = onPath(pathname, TEACHER_IMPORT_PATH);
  if (href === "/admin/teachers") return onPath(pathname, href) && !isImport;
  if (href === "/admin/schools") return onPath(pathname, href) || isImport;
  return onPath(pathname, href);
}
