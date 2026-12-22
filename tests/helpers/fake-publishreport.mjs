// Route-level fake of lib/publishReport.ts. Records the call; when the caller
// passes onApplied (the cron), a test may supply globalThis.__t.publishResultFor
// (report) -> AggregateResult | undefined | throws, which is handed to the
// callback exactly as the real function does after counting the report.
export async function publishReport(report, month, opts) {
  globalThis.__t.publishCalls.push({ report, month, opts });
  const result = globalThis.__t.publishResultFor?.(report);
  if (result && opts?.onApplied && result.applied) opts.onApplied(report, result);
}
