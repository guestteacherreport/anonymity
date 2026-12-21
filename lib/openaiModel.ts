// The one place that decides which OpenAI model the application calls.
// Every OpenAI request in the app (report analysis, school/teacher summaries,
// the admin test route) reads it from here, so a retired model is fixed by
// changing OPENAI_MODEL (or this default), never by editing call sites.
//
// No imports, so it can be unit tested directly (tests/openai-model.test.mjs).

export const DEFAULT_OPENAI_MODEL = "gpt-6.1-terra";

// Read at call time (not module load) so a changed environment variable is
// honoured and tests can set it. A missing or blank value uses the default.
export function getOpenAIModel(env: Record<string, string | undefined> = process.env): string {
  const configured = env.OPENAI_MODEL?.trim();
  return configured ? configured : DEFAULT_OPENAI_MODEL;
}
