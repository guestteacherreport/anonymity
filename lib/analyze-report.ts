import { openai } from "./openai";
import { getOpenAIModel } from "./openaiModel";
import { parseJsonOutput } from "./openaiJson";
import { buildOverallPrompt, type AnalysisInput } from "./reviewQuestions";

// Thrown when the AI analysis cannot produce a complete, valid result. The
// message never contains the report text. The submit route turns it into a
// "try again later" response and saves nothing.
export class AnalysisError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AnalysisError";
  }
}

const SENTIMENTS = ["Positive", "Neutral", "Negative"];
const RISK_LEVELS = ["Low", "Medium", "High"];

async function askJson(input: string) {
  const response = await openai.responses.create({
    model: getOpenAIModel(),
    input,
  });

  return parseJsonOutput(response.output_text);
}

// AI analysis of a new-format (ten question) review: ONE call that returns the
// review's sentiment and risk level (the original prompt, with its Ratings block
// listing the Teacher and School groups separately). The database counts these
// two values per school, so they are required. Nothing here is best-effort: a
// failed call, an unreadable reply or an invalid sentiment / risk level throws,
// so a report is never saved with a missing or made-up analysis.
//
// The strengths / issues lists are no longer requested: the public school and
// teacher summaries are written from the feedback, the comments and the ratings
// themselves (lib/ratingSummaries.ts). The prompt lives in lib/reviewQuestions.ts.
export async function analyzeReport(report: AnalysisInput) {
  let overall: Record<string, unknown>;

  try {
    overall = await askJson(buildOverallPrompt(report));
  } catch (error) {
    // Log only the reason (status / code / message). The SDK error object is not
    // passed on, and no prompt or report text is ever included.
    const reason = error instanceof Error ? error.message : "unknown error";
    throw new AnalysisError(`The AI analysis failed: ${reason}`);
  }

  if (typeof overall.sentiment !== "string" || !SENTIMENTS.includes(overall.sentiment)) {
    throw new AnalysisError('The AI analysis returned an invalid "sentiment"');
  }
  if (typeof overall.risk_level !== "string" || !RISK_LEVELS.includes(overall.risk_level)) {
    throw new AnalysisError('The AI analysis returned an invalid "risk_level"');
  }

  return {
    sentiment: overall.sentiment,
    risk_level: overall.risk_level,
  };
}
