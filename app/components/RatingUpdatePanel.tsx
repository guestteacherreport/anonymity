"use client";

import { useState } from "react";
import toast from "react-hot-toast";
import { Report } from "@/lib/types";
import { AUTO_RETRY_LIMIT, ratingUpdateState } from "@/lib/reviewQuestions";

// Feature 2.3 - shown to admins for a published new-format report whose
// ratings have not been counted into the teacher / school totals yet. The
// report itself is published and visible; only the rating totals are waiting.
// "Retry" calls the admin-only /api/reports/[id]/reaggregate route, which is
// safe to repeat (the database counts a report exactly once).

type Props = {
  report: Report;
  setSelectedReport: React.Dispatch<React.SetStateAction<Report | null>>;
  // Called with the report id once its ratings are counted, so the page can
  // update its own list rows (the "Rating update needed" label) without a reload.
  onRatingsCounted?: (reportId: number, countedAt: string) => void;
};

export default function RatingUpdatePanel({ report, setSelectedReport, onRatingsCounted }: Props) {
  const [busy, setBusy] = useState(false);
  const state = ratingUpdateState(report as unknown as Record<string, unknown>);
  if (state === "none") return null;

  const attempts = Number(report.rating_aggregation_attempts || 0);
  const needsManual = state === "needs_manual";

  const retry = async () => {
    setBusy(true);
    try {
      const response = await fetch(`/api/reports/${report.id}/reaggregate`, { method: "POST" });
      const data = await response.json().catch(() => ({}));
      if (response.ok && data.success) {
        toast.success(data.message || "The ratings were counted.");
        const countedAt = new Date().toISOString();
        setSelectedReport((current) =>
          current && current.id === report.id
            ? { ...current, rating_aggregated_at: countedAt }
            : current
        );
        onRatingsCounted?.(Number(report.id), countedAt);
      } else {
        toast.error(data.error || "The rating update failed. Please try again.", { duration: 7000 });
        // Only a transient failure is recorded by the server as a failed
        // attempt. A 422 data defect or a 409 "no longer eligible" records
        // nothing, so the local count must not change for those.
        if (data.code === "AGGREGATION_FAILED") {
          setSelectedReport((current) =>
            current && current.id === report.id
              ? { ...current, rating_aggregation_attempts: Math.min(32767, attempts + 1) }
              : current
          );
        }
      }
    } catch {
      toast.error("Network error. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className={`mx-5 mb-4 p-4 rounded-lg border ${needsManual ? "border-[#FDCACA] bg-[#FDE2E2]" : "border-[#FFE2A8] bg-[#FFF7E6]"} flex flex-col sm:flex-row sm:items-center gap-3`}
      role="status"
    >
      <div className="flex-1">
        <p className="font-inter font-semibold text-sm text-[#121212]">
          {needsManual ? "Rating update needed" : "Rating update pending"}
        </p>
        <p className="font-inter text-xs text-[#434654] mt-1">
          This report is published, but its ratings have not been added to the teacher and school
          totals yet.{" "}
          {needsManual
            ? `Automatic retries stopped after ${AUTO_RETRY_LIMIT} failed attempts. Use Retry to try again.`
            : "It is retried automatically every day; you can also retry now."}
          {attempts > 0 ? ` Failed attempts so far: ${attempts}.` : ""}
        </p>
      </div>
      <button
        type="button"
        onClick={retry}
        disabled={busy}
        className="cursor-pointer px-4 py-2 rounded-md bg-[#0171F9] text-white font-inter font-medium text-sm hover:bg-blue-700 disabled:opacity-60 transition-colors"
      >
        {busy ? "Retrying..." : "Retry rating update"}
      </button>
    </div>
  );
}
