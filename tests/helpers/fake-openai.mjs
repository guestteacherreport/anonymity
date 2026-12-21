// Fake OpenAI client. Records every call in globalThis.__t.openaiCalls. A test can
// set globalThis.__t.openaiReply = (args) => string | Error to script the reply;
// by default it returns a valid summary / analysis JSON for whichever prompt it
// is given.
function defaultReply(input) {
  if (input.includes('"sentiment"')) {
    return JSON.stringify({ sentiment: "Positive", risk_level: "Low" });
  }
  if (input.includes('"teacher_strengths"')) {
    return JSON.stringify({ teacher_strengths: ["Prepared"], teacher_issues: [] });
  }
  if (input.includes('"school_strengths"')) {
    return JSON.stringify({ school_strengths: ["Friendly"], school_issues: [] });
  }
  return JSON.stringify({ summary: "A fake summary." });
}

export const openai = {
  responses: {
    async create(args) {
      globalThis.__t.openaiCalls.push(args);
      const scripted = globalThis.__t.openaiReply?.(args);
      if (scripted instanceof Error) throw scripted;
      return { output_text: scripted ?? defaultReply(args.input) };
    },
  },
};
