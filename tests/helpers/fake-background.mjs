// Stands in for lib/backgroundTask.ts (which wraps Next's after()). Tasks are
// queued in globalThis.__t.bgTasks so a test can run them (or not) explicitly.
// globalThis.__t.bgScheduleFails = true makes scheduling fail like after()
// does outside a request scope.
export function runAfterResponse(label, task) {
  if (globalThis.__t.bgScheduleFails) {
    console.error(`[BACKGROUND_SCHEDULE_FAILED] ${label}: simulated`);
    return false;
  }
  globalThis.__t.bgTasks.push({ label, run: async () => { try { await task(); } catch (e) { console.error(`[BACKGROUND_TASK_FAILED] ${label}:`, e); } } });
  return true;
}
