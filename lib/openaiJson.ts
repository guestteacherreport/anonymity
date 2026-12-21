// Reads the JSON object an OpenAI response is asked to return. Some models wrap
// it in a ```json code fence or add a sentence around it; this accepts those and
// throws when there is no valid JSON object, so callers can treat that as a
// failed call. No imports, so it can be unit tested directly.

export function parseJsonOutput(text: unknown): Record<string, unknown> {
  if (typeof text !== "string" || text.trim() === "") {
    throw new Error("The AI response was empty");
  }

  const candidates: string[] = [text.trim()];
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) candidates.push(fenced[1].trim());
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start !== -1 && end > start) candidates.push(text.slice(start, end + 1));

  for (const candidate of candidates) {
    try {
      const value = JSON.parse(candidate);
      if (typeof value === "object" && value !== null && !Array.isArray(value)) {
        return value as Record<string, unknown>;
      }
    } catch {
      // try the next candidate
    }
  }
  throw new Error("The AI response was not valid JSON");
}
