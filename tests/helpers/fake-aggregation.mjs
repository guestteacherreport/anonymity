export async function aggregateWithOneRetry(report, month) {
  globalThis.__t.aggregateCalls.push({ report, month });
  return { ok: true };
}
