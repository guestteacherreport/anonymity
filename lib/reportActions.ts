// Client-side approve / reject logic for the admin Reports page, kept free of
// React so it can be tested. Each report+action has its own key
// ("approve-<id>" / "reject-<id>"); a key is added when its request starts and
// removed ONLY when that same request settles, so concurrent requests never
// touch each other's loading state.

export type Notify = {
  success: (message: string) => void;
  error: (message: string) => void;
  info: (message: string) => void;
};

export type ActionDeps = {
  fetchFn: (url: string, init: { method: string }) => Promise<Response>;
  // Synchronous double-click guard + displayed state.
  tracker: { has(key: string): boolean; start(key: string): void; end(key: string): void };
  notify: Notify;
  onStatus: (reportId: number, status: 2 | 3) => void;
  onSettled: (reportId: number) => void;
};

export function createBusyTracker(publish: (keys: Set<string>) => void) {
  const keys = new Set<string>();
  return {
    has: (key: string) => keys.has(key),
    start(key: string) {
      keys.add(key);
      publish(new Set(keys));
    },
    end(key: string) {
      keys.delete(key);
      publish(new Set(keys));
    },
  };
}

export async function approveReport(reportId: number, d: ActionDeps): Promise<void> {
  const key = `approve-${reportId}`;
  if (d.tracker.has(key)) return;
  d.tracker.start(key);
  try {
    const response = await d.fetchFn(`/api/reports/${reportId}/approve`, { method: "POST" });
    // "AGGREGATION_PENDING" means the report WAS approved and published and only
    // its rating counts will be retried automatically.
    const data = response.ok ? null : await response.json().catch(() => null);
    if (!response.ok && data?.error !== "AGGREGATION_PENDING") {
      throw new Error(data?.message || data?.error || "Failed to approve report");
    }
    d.onStatus(reportId, 2);
    if (data?.error === "AGGREGATION_PENDING") d.notify.info(data.message);
    else d.notify.success("Report request Approved!");
  } catch (err) {
    console.error(`Error approving report ${reportId}:`, err);
    d.notify.error(err instanceof Error ? err.message : "Failed to approve report");
  } finally {
    d.tracker.end(key);
    d.onSettled(reportId);
  }
}

export async function rejectReport(reportId: number, d: ActionDeps): Promise<void> {
  const key = `reject-${reportId}`;
  if (d.tracker.has(key)) return;
  d.tracker.start(key);
  try {
    const response = await d.fetchFn(`/api/reports/${reportId}/reject`, { method: "POST" });
    if (!response.ok) {
      const data = await response.json().catch(() => null);
      throw new Error(data?.message || data?.error || "Failed to reject report");
    }
    d.onStatus(reportId, 3);
    // Only after the server confirmed the rejection.
    d.notify.success("Report request Rejected!");
  } catch (err) {
    console.error(`Error rejecting report ${reportId}:`, err);
    d.notify.error(err instanceof Error ? err.message : "Failed to reject report");
  } finally {
    d.tracker.end(key);
    d.onSettled(reportId);
  }
}

// ── AI summary failures (Admin Reports table) ───────────────────────────────

export type SummaryErrorFields = {
  ai_summary_school_error?: string | null;
  ai_summary_teacher_error?: string | null;
};

// The button is shown only for an approved, normal report with a RECORDED
// failure - never for pending / in-progress summaries or successful ones.
export function hasSummaryFailure(report: (SummaryErrorFields & { status?: unknown; feedback_only?: unknown }) | null | undefined): boolean {
  if (!report || report.feedback_only === true || Number(report.status) !== 2) return false;
  return Boolean(report.ai_summary_school_error) || Boolean(report.ai_summary_teacher_error);
}

// [{ part: "Teacher", reason }, { part: "School", reason }] for what failed.
export function failedSummaries(report: SummaryErrorFields): { part: "Teacher" | "School"; reason: string }[] {
  const out: { part: "Teacher" | "School"; reason: string }[] = [];
  if (report.ai_summary_teacher_error) out.push({ part: "Teacher", reason: report.ai_summary_teacher_error });
  if (report.ai_summary_school_error) out.push({ part: "School", reason: report.ai_summary_school_error });
  return out;
}

export type RetryResult = {
  success: boolean;
  message: string;
  // What is still failing afterwards; null when the server's answer could not
  // be read (the previous errors then stay as they were).
  summaryErrors: { school: string | null; teacher: string | null } | null;
};

// Asks the server to retry only the failed summaries of one report. Never
// throws; a network or server problem comes back as { success: false, message }.
export async function retrySummaryFailures(
  reportId: number,
  fetchFn: ActionDeps["fetchFn"]
): Promise<RetryResult> {
  try {
    const response = await fetchFn(`/api/reports/${reportId}/regenerate-summaries`, { method: "POST" });
    const data = await response.json().catch(() => null);
    const summaryErrors = data?.summaryErrors && typeof data.summaryErrors === "object" ? data.summaryErrors : null;
    if (response.ok && data?.success) {
      return { success: true, message: data.message || "Summaries regenerated.", summaryErrors };
    }
    return {
      success: false,
      message: data?.message || data?.error || "The retry failed. Please try again.",
      summaryErrors,
    };
  } catch {
    return { success: false, message: "Network error. Please try again.", summaryErrors: null };
  }
}

// What the popup should do with a retry answer: success closes it and shows a
// success message; a failure keeps it open with the latest error and Retry
// enabled again - unless nothing is failing any more, which also closes it.
export function retryView(result: RetryResult): {
  close: boolean;
  toast: "success" | "error";
  message: string;
  errorText: string | null;
  retryEnabled: boolean;
} {
  if (result.success) {
    return { close: true, toast: "success", message: result.message, errorText: null, retryEnabled: true };
  }
  const e = result.summaryErrors;
  const nothingLeft = Boolean(e) && !e!.school && !e!.teacher;
  return { close: nothingLeft, toast: "error", message: result.message, errorText: result.message, retryEnabled: true };
}
