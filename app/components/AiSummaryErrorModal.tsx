"use client";

import { Report } from "@/lib/types";
import { failedSummaries } from "@/lib/reportActions";

// Small popup for the "AI Summary Error" button of one report row: which
// summary failed and why, plus Retry (only the failed summaries are retried).
// The reasons come from the report row itself, so they are always the latest
// ones the page knows about (including after a failed retry).

type Props = {
  report: Report;
  retrying: boolean;
  // Message from the last retry attempt (shown when it failed again).
  lastError: string | null;
  onRetry: () => void;
  onClose: () => void;
};

export default function AiSummaryErrorModal({ report, retrying, lastError, onRetry, onClose }: Props) {
  const failed = failedSummaries(report);
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4" onClick={retrying ? undefined : onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="AI Summary Error"
        className="w-full max-w-[420px] rounded-xl bg-white p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <h2 className="font-outfit text-lg font-semibold text-[#030711]">AI Summary Error</h2>
          <button onClick={onClose} disabled={retrying} aria-label="Close" className="cursor-pointer text-[#6B7280] disabled:opacity-40">✕</button>
        </div>

        <p className="mt-2 font-inter text-sm text-[#030711]">
          Report ID: <span className="font-semibold">{String(report.id)}</span>
        </p>

        <ul className="mt-3 flex flex-col gap-2">
          {failed.map((f) => (
            <li key={f.part} className="rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 font-inter text-sm text-[#991B1B]">
              <span className="font-semibold">{f.part} summary failed.</span> {f.reason}
            </li>
          ))}
        </ul>

        {lastError && (
          <p className="mt-3 font-inter text-sm text-[#991B1B]" role="alert">{lastError}</p>
        )}

        <p className="mt-3 font-inter text-xs text-[#6B7280]">
          Retry only regenerates the failed {failed.length > 1 ? "summaries" : "summary"}. The report, its ratings and its
          publication are not changed.
        </p>

        <div className="mt-4 flex justify-end gap-2">
          <button
            onClick={onClose}
            disabled={retrying}
            className="cursor-pointer h-9 rounded-md border border-[#EFF0F2] px-3 font-inter text-sm disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            onClick={onRetry}
            disabled={retrying}
            className="cursor-pointer flex h-9 items-center gap-2 rounded-md bg-[#030711] px-4 font-inter text-sm text-white disabled:opacity-60"
          >
            {retrying && <span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />}
            {retrying ? "Retrying…" : "Retry"}
          </button>
        </div>
      </div>
    </div>
  );
}
