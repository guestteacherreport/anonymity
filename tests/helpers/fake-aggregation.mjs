// Route-level fake. Records calls; a test may set on globalThis.__t:
//   aggregateImpl(report, month, opts) -> Promise<{ok:true}|{ok:false,error}>
//   realAggregation = true  -> every export delegates to the REAL module (which
//   still talks to the fake supabase / background / summaries).
import * as real from "../../lib/ratedReportAggregation.ts";

const live = () => globalThis.__t?.realAggregation === true;

export async function aggregateWithOneRetry(report, month, opts) {
  if (live()) return real.aggregateWithOneRetry(report, month, opts);
  globalThis.__t.aggregateCalls.push({ report, month, opts });
  if (globalThis.__t.aggregateImpl) return globalThis.__t.aggregateImpl(report, month, opts);
  return { ok: true };
}
export const applyAggregates = (...a) => (live() ? real.applyAggregates(...a) : Promise.resolve({ applied: false }));
export const recordAggregationFailure = (...a) => (live() ? real.recordAggregationFailure(...a) : Promise.resolve(null));
export const scheduleSummaries = (...a) => (live() ? real.scheduleSummaries(...a) : Promise.resolve(true));
export const monthOf = real.monthOf;
export const repairUnaggregatedReports = (...a) =>
  live() ? real.repairUnaggregatedReports(...a) : Promise.resolve({ repaired: 0, failed: 0, capped: 0 });
export const scheduleSummariesBatch = (...a) => (live() ? real.scheduleSummariesBatch(...a) : Promise.resolve(true));
