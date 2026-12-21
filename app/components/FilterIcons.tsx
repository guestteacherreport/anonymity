// Icons for the admin list filter dropdowns (Reports, Schools, Teachers, Users).
// One style everywhere: 16px, 1.4 stroke, same colour as the dropdown text, and
// the name of the icon says what the filter does (not a generic funnel).
const base = {
  width: 16,
  height: 16,
  viewBox: "0 0 16 16",
  fill: "none",
  stroke: "#121212",
  strokeWidth: 1.4,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
};

// State / location
export const LocationFilterIcon = () => (
  <svg {...base}>
    <path d="M8 14.5s4.5-3.6 4.5-7.5a4.5 4.5 0 10-9 0c0 3.9 4.5 7.5 4.5 7.5z" />
    <circle cx="8" cy="7" r="1.6" />
  </svg>
);

// Status (active / pending / approved ...)
export const StatusFilterIcon = () => (
  <svg {...base}>
    <circle cx="8" cy="8" r="6.2" />
    <path d="M5.3 8.2l1.9 1.9 3.5-3.8" />
  </svg>
);

// Risk level
export const RiskFilterIcon = () => (
  <svg {...base}>
    <path d="M8 2.2l6.1 10.6H1.9L8 2.2z" />
    <path d="M8 6.6v3" />
    <path d="M8 11.4h.01" />
  </svg>
);

// Report type
export const TypeFilterIcon = () => (
  <svg {...base}>
    <path d="M9.5 1.8H4.6a1.3 1.3 0 00-1.3 1.3v9.8a1.3 1.3 0 001.3 1.3h6.8a1.3 1.3 0 001.3-1.3V5L9.5 1.8z" />
    <path d="M9.5 1.8V5h3.2" />
    <path d="M5.8 8.2h4.4M5.8 10.6h4.4" />
  </svg>
);

// User role
export const RoleFilterIcon = () => (
  <svg {...base}>
    <circle cx="8" cy="5.2" r="2.6" />
    <path d="M2.8 14c.4-2.5 2.6-4 5.2-4s4.8 1.5 5.2 4" />
  </svg>
);

// Shows "Name: value" (for example "Risk: High") over a native <select> whose
// own text is transparent, so the closed dropdown names its filter while the
// opened list shows only the plain options. Render it inside the select's
// `relative` wrapper. `labels` are all the values the dropdown can show: the
// widest one reserves the width so the text is never cut when the value changes.
export function FilterValueLabel({ name, label, labels }: { name: string; label: string; labels: string[] }) {
  const widest = [label, ...labels].reduce((a, b) => (b.length > a.length ? b : a), "");
  return (
    <>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute left-9 sm:left-10 right-7 sm:right-8 top-1/2 -translate-y-1/2 truncate font-inter text-xs sm:text-sm text-[#121212] opacity-80"
      >
        {name}: {label}
      </span>
      <span
        aria-hidden="true"
        className="invisible block h-0 overflow-hidden whitespace-nowrap pl-9 sm:pl-10 pr-7 sm:pr-8 font-inter text-xs sm:text-sm"
      >
        {name}: {widest}
      </span>
    </>
  );
}
