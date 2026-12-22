// Minimal stand-in for "next/server" (NextResponse.json only).
export const NextResponse = { json: (body, init) => Response.json(body, init) };
export function after(task) { globalThis.__t?.bgTasks?.push({ label: "after", run: async () => { await task(); } }); }
// The route only uses NextRequest as a type; Request is enough at runtime.
export const NextRequest = Request;
