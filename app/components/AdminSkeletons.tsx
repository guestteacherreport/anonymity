// Loading placeholders for the admin pages. They hold the page's place (title,
// column headings, filter bar, rows) while data loads, so the page doesn't jump
// when it arrives. They never show data or numbers: only grey bars, and a
// screen-reader "loading" message, so loading can't be mistaken for an empty
// result, an error or real values.
//
// No hooks or browser APIs here, so they also work as <Suspense> fallbacks in
// the pre-rendered HTML.

export function SkeletonBar({ className = "" }: { className?: string }) {
  return <div aria-hidden className={`motion-safe:animate-pulse rounded bg-[#E5E7EB] ${className}`} />;
}

// Varied widths so a column of bars doesn't look like a solid block.
const BAR_WIDTHS = ["w-3/4", "w-1/2", "w-2/3", "w-5/6", "w-1/3"];

// Table body rows for `columns` columns. Use inside <tbody>.
export function SkeletonTableRows({ columns, rows = 8 }: { columns: number; rows?: number }) {
  return (
    <>
      {Array.from({ length: rows }, (_, r) => (
        <tr key={r} aria-hidden className="border-b border-[#F2F4F7]">
          {Array.from({ length: columns }, (_, c) => (
            <td key={c} className="px-2 sm:px-4 lg:px-5 py-2.5 sm:py-[17.5px]">
              <SkeletonBar className={`h-4 ${BAR_WIDTHS[(r + c) % BAR_WIDTHS.length]} min-w-[48px]`} />
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}

type AdminListSkeletonProps = {
  title: string;
  // Announced to screen readers, e.g. "Loading reports...".
  label: string;
  columns: string[];
  // Number of filter-dropdown placeholders beside the search box.
  filters?: number;
  // A header action button (e.g. "Add New").
  action?: boolean;
  // Three statistic tiles above the list (Teachers).
  stats?: boolean;
  rows?: number;
};

export function AdminListSkeleton({
  title,
  label,
  columns,
  filters = 2,
  action = false,
  stats = false,
  rows = 10,
}: AdminListSkeletonProps) {
  return (
    <main className="flex-1 overflow-y-auto p-6 lg:p-8" aria-busy="true">
      <p role="status" className="sr-only">
        {label}
      </p>

      <div className="flex flex-row items-center justify-between gap-4 mb-4 sm:mb-6 lg:mb-8">
        <h1 className="font-outfit font-semibold text-2xl sm:text-3xl text-[#121212] leading-5">{title}</h1>
        {action && <SkeletonBar className="h-10 sm:h-12 w-24 sm:w-32 rounded-lg" />}
      </div>

      {stats && (
        <div aria-hidden className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4 mb-4 sm:mb-6">
          {[0, 1, 2].map((i) => (
            <div key={i} className="bg-white rounded-lg px-4 py-3 sm:px-5 sm:py-4">
              <SkeletonBar className="h-3 w-24" />
              <SkeletonBar className="h-7 w-16 mt-2" />
            </div>
          ))}
        </div>
      )}

      <div className="bg-white rounded-lg overflow-hidden">
        <div aria-hidden className="px-4 pt-4 pb-4 flex flex-col sm:flex-row sm:items-center gap-3">
          <SkeletonBar className="h-10 sm:h-11 w-full max-w-[540px] rounded-[14px]" />
          {Array.from({ length: filters }, (_, i) => (
            <SkeletonBar key={i} className="h-10 sm:h-11 w-full sm:w-40 rounded-[10px]" />
          ))}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-max">
            <thead>
              <tr className="border-y border-[#E5E7EB] bg-white">
                {columns.map((name) => (
                  <th
                    key={name}
                    className="text-left px-2 sm:px-4 lg:px-5 py-2.5 sm:py-3.5 font-inter font-medium text-[12px] sm:text-xs text-[#6F6C70] uppercase whitespace-nowrap"
                  >
                    {name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <SkeletonTableRows columns={columns.length} rows={rows} />
            </tbody>
          </table>
        </div>
      </div>
    </main>
  );
}

// Same column headings as the real tables on each page.
export const ReportsListSkeleton = () => (
  <AdminListSkeleton
    title="Reports"
    label="Loading reports..."
    columns={["ID", "Job ID", "School", "Teacher", "Sentiment Analysis", "Submitted By", "Submission Date", "Status", "Actions"]}
    filters={3}
  />
);

export const SchoolsListSkeleton = () => (
  <AdminListSkeleton
    title="Schools"
    label="Loading schools..."
    columns={["School Name", "Association", "School Year", "Location", "Teachers", "Risk", "Rating Reviews", "Actions"]}
    action
  />
);

export const TeachersListSkeleton = () => (
  <AdminListSkeleton
    title="Teachers"
    label="Loading teachers..."
    columns={["Teacher", "School", "State", "Avg Rating", "Risk", "Status", "Actions"]}
    filters={3}
    action
    stats
  />
);

// The Teachers tab of School Details while its list (or its code) loads.
export function TeacherTableSkeleton() {
  return (
    <div aria-busy="true">
      <p role="status" className="sr-only">
        Loading teachers...
      </p>
      <table className="w-full">
        <tbody>
          <SkeletonTableRows columns={6} rows={6} />
        </tbody>
      </table>
    </div>
  );
}

// School Details: back bar, the school card, then the tab content.
export function SchoolDetailSkeleton() {
  return (
    <main className="flex-1 overflow-y-auto p-6 lg:p-8 bg-[#F3F4F7]" aria-busy="true">
      <p role="status" className="sr-only">
        Loading School...
      </p>
      <div className="flex flex-row items-center justify-between gap-4 mb-4 sm:mb-6">
        <h1 className="font-outfit font-semibold text-xl sm:text-2xl lg:text-[28px] text-[#121212] leading-5">School</h1>
        <SkeletonBar className="h-10 sm:h-12 w-20 rounded-lg" />
      </div>
      <div aria-hidden className="bg-white rounded-lg p-4 sm:p-6 mb-4 sm:mb-6 flex flex-col gap-4">
        <SkeletonBar className="h-7 w-2/3 max-w-[420px]" />
        <div className="flex gap-2">
          <SkeletonBar className="h-7 w-28 rounded-full" />
          <SkeletonBar className="h-7 w-24 rounded-full" />
        </div>
        <SkeletonBar className="h-4 w-48" />
      </div>
      <div aria-hidden className="bg-white rounded-lg overflow-hidden">
        <div className="px-4 sm:px-6 py-3 flex gap-4 border-b border-[#E5E7EB]">
          <SkeletonBar className="h-5 w-20" />
          <SkeletonBar className="h-5 w-20" />
        </div>
        <table className="w-full">
          <tbody>
            <SkeletonTableRows columns={4} rows={6} />
          </tbody>
        </table>
      </div>
    </main>
  );
}
