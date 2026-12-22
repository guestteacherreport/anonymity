import { after } from "next/server";

// Run `task` after the HTTP response has been sent (Next's after(), which
// Vercel keeps alive until maxDuration). Scheduling itself can throw (for
// example outside a request scope); that is logged and returned as false and
// NEVER propagated, so a scheduling problem can't be mistaken for a failure of
// the work that was already committed.
export function runAfterResponse(label: string, task: () => Promise<void>): boolean {
  try {
    after(async () => {
      try {
        await task();
      } catch (error) {
        console.error(`[BACKGROUND_TASK_FAILED] ${label}:`, error);
      }
    });
    return true;
  } catch (error) {
    console.error(`[BACKGROUND_SCHEDULE_FAILED] ${label}:`, error);
    return false;
  }
}
