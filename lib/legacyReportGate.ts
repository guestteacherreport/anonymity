// Feature 2.3 - temporary pause of version-1 (pre-new-ratings) reports.
//
// While true, a report submitted with the old five-question form can't be
// approved, published or aggregated. Nothing is deleted or modified - those
// reports stay pending (or approved but unpublished) with all their original
// data, and Reject keeps working. The pause exists because the historical
// rating snapshot assumes the set of published version-1 reports no longer
// changes. Lifting it is a separate, reviewed change (see the Feature 2.3
// plan): flipping this constant alone is NOT enough.
//
// No imports, so it can be unit tested directly.

export const LEGACY_REPORT_PUBLISHING_PAUSED = true;

export const LEGACY_APPROVAL_PAUSED_CODE = "LEGACY_APPROVAL_PAUSED";

export const LEGACY_APPROVAL_PAUSED_MESSAGE =
  "Reports submitted before the new rating system can't be approved right now. " +
  "They remain pending and will be released later.";

export const LEGACY_PUBLISHING_PAUSED_LABEL = "Approved, publishing paused";

export const LEGACY_APPROVAL_PAUSED_TOOLTIP = "Older-format report. Approval is temporarily paused.";

// Fails closed: anything that is not explicitly a version-2 report (including a
// missing rating_version) counts as a version-1 report while the pause is on.
export function isLegacyReportBlocked(report: { rating_version?: unknown } | null | undefined): boolean {
  if (!LEGACY_REPORT_PUBLISHING_PAUSED) return false;
  return Number(report?.rating_version) !== 2;
}

// Approved but not yet published, and held by the pause.
export function isLegacyPublishingPaused(
  report: { rating_version?: unknown; status?: unknown; published_at?: unknown; feedback_only?: unknown } | null | undefined
): boolean {
  return (
    isLegacyReportBlocked(report) &&
    report?.feedback_only !== true &&
    Number(report?.status) === 2 &&
    !report?.published_at
  );
}
