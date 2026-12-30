"use client";

export interface SchoolYearOption {
  start_year: number;
  label: string;
  is_current: boolean;
}

// School-year selector for school and teacher pages. Renders nothing until
// school years are set up. Visitors who may not see past years get the current
// year as plain text (the server decides; see lib/schoolYearView.ts).
export default function YearSelect({
  years,
  selected,
  canViewPast,
  onChange,
  loading = false,
}: {
  years: SchoolYearOption[];
  selected: string;
  canViewPast: boolean;
  onChange: (year: string) => void;
  // True while the chosen year's figures are on their way.
  loading?: boolean;
}) {
  if (years.length === 0) return null;
  if (!canViewPast) {
    const current = years.find((y) => y.is_current);
    return current ? <p className="font-inter text-sm text-[#6B7280]">School year {current.label}</p> : null;
  }
  return (
    <label className="flex items-center gap-2 font-inter text-sm text-[#6B7280]">
      {loading && (
        <span role="status" className="flex items-center gap-2 text-[#0171F9]">
          <span aria-hidden="true" className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
          Loading...
        </span>
      )}
      School year
      <select
        value={selected}
        disabled={loading}
        onChange={(e) => onChange(e.target.value)}
        className="rounded-md border border-[rgba(178,178,178,0.40)] bg-white px-3 py-2 text-[#121212] cursor-pointer disabled:cursor-wait disabled:opacity-60"
      >
        {years.map((y) => (
          <option key={y.start_year} value={String(y.start_year)}>
            {y.label}
            {y.is_current ? " (current)" : ""}
          </option>
        ))}
        <option value="all">All years</option>
      </select>
    </label>
  );
}
