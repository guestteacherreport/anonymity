// Test-only module loader: resolves the "@/..." alias used by the app and swaps
// the modules that would touch a database, the network or a session for fakes
// (tests/helpers/fakes.mjs). Nothing here reads env vars or opens a connection.
import { existsSync } from "node:fs";
import { pathToFileURL, fileURLToPath } from "node:url";

const root = new URL("../../", import.meta.url);
const fake = (name) => new URL(`./fake-${name}.mjs`, import.meta.url).href;
const FAKES = {
  "@/lib/supabase": fake("supabase"),
  "@/lib/openai": fake("openai"),
  "@/lib/apiAuth": fake("apiauth"),
  "@/lib/publishReport": fake("publishreport"),
  "@/lib/ratedReportAggregation": fake("aggregation"),
  "@/lib/backgroundTask": fake("background"),
  "next-auth": fake("nextauth"),
  "next/server": fake("nextserver"),
  "@/lib/auth": fake("authoptions"),
  "@/lib/ratingSummaries": fake("summaries"),
  "@/lib/schoolYearReadiness": fake("readiness"),
};

export async function resolve(specifier, context, nextResolve) {
  if (FAKES[specifier]) return { url: FAKES[specifier], shortCircuit: true };
  // lib/*.ts files import the OpenAI client relatively ("./openai"); fake it too.
  if (specifier === "./openai" && context.parentURL?.includes("/lib/")) {
    return { url: FAKES["@/lib/openai"], shortCircuit: true };
  }
  // Extensionless relative imports between .ts files ("./reviewQuestions").
  if (specifier.startsWith(".") && !/\.[a-z]+$/i.test(specifier) && context.parentURL) {
    const candidate = new URL(specifier + ".ts", context.parentURL);
    if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
  }
  if (specifier.startsWith("@/")) {
    const base = fileURLToPath(new URL(specifier.slice(2), root));
    for (const ext of [".ts", ".tsx", ".mjs", ".js"]) {
      if (existsSync(base + ext)) return nextResolve(pathToFileURL(base + ext).href, context);
    }
  }
  return nextResolve(specifier, context);
}
