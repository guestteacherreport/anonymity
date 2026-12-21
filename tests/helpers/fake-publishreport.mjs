export async function publishReport(report, month) {
  globalThis.__t.publishCalls.push({ report, month });
}
