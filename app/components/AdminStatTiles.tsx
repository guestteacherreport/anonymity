import { SkeletonBar } from "@/app/components/AdminSkeletons";

// The three statistic tiles at the top of Users & Roles and Teachers, so both
// pages load, fail and show numbers the same way.
//  - loading: the label is shown and the number is a grey pulsing bar (never "0"
//    or "—", so loading can't be mistaken for a real value);
//  - not loading and no value (the request failed): "—";
//  - otherwise the number.
type StatItem = { label: string; value: number | undefined; color: string };

export default function AdminStatTiles({ items, loading }: { items: StatItem[]; loading: boolean }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4" aria-busy={loading || undefined}>
      {loading && (
        <p role="status" className="sr-only">
          Loading statistics...
        </p>
      )}
      {items.map((item) => (
        <div key={item.label} className="bg-white rounded-lg px-4 py-3 sm:px-5 sm:py-4">
          <p className="font-inter text-xs sm:text-sm text-[#6F6C70]">{item.label}</p>
          {loading ? (
            <SkeletonBar className="h-7 sm:h-8 w-16 mt-2" />
          ) : (
            <p className={`font-outfit font-semibold text-2xl sm:text-3xl mt-1 ${item.color}`}>
              {item.value === undefined ? "—" : item.value.toLocaleString("en-US")}
            </p>
          )}
        </div>
      ))}
    </div>
  );
}
