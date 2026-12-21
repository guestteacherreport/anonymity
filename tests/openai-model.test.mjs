// Run with: node --experimental-strip-types --test tests/openai-model.test.mjs
//
// OpenAI model configuration: one shared setting, no hard-coded model names, and
// every call site (three report-analysis calls, school and teacher summaries)
// uses it. Calls go to a FAKE OpenAI client (tests/helpers/); nothing here
// reads a secret, opens a network connection or touches a database.
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { register } from "node:module";

register("./helpers/alias-loader.mjs", import.meta.url);

const { DEFAULT_OPENAI_MODEL, getOpenAIModel } = await import("../lib/openaiModel.ts");
const { parseJsonOutput } = await import("../lib/openaiJson.ts");
const { analyzeReport, AnalysisError } = await import("../lib/analyze-report.ts");
const { generateRatingSummaries } = await import("../lib/ratingSummaries.ts");

const root = fileURLToPath(new URL("..", import.meta.url));
const setup = (answer = () => ({ data: null, error: null })) => {
  globalThis.__t = { log: [], answer, openaiCalls: [], publishCalls: [], aggregateCalls: [] };
};
afterEach(() => {
  delete process.env.OPENAI_MODEL;
});

// ── Shared configuration ────────────────────────────────────────────────────

test("model: defaults to gpt-6.1-terra", () => {
  assert.equal(DEFAULT_OPENAI_MODEL, "gpt-6.1-terra");
  assert.equal(getOpenAIModel({}), "gpt-6.1-terra");
});

test("model: OPENAI_MODEL overrides the default, trimmed; blank falls back", () => {
  assert.equal(getOpenAIModel({ OPENAI_MODEL: "my-model" }), "my-model");
  assert.equal(getOpenAIModel({ OPENAI_MODEL: "  my-model \n" }), "my-model");
  assert.equal(getOpenAIModel({ OPENAI_MODEL: "" }), "gpt-6.1-terra");
  assert.equal(getOpenAIModel({ OPENAI_MODEL: "   " }), "gpt-6.1-terra");
});

test("model: read from the real environment at call time", () => {
  delete process.env.OPENAI_MODEL;
  assert.equal(getOpenAIModel(), "gpt-6.1-terra");
  process.env.OPENAI_MODEL = "env-model";
  assert.equal(getOpenAIModel(), "env-model");
});

// ── No hard-coded model in any application OpenAI call ──────────────────────

function sourceFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (["node_modules", ".next", ".git"].includes(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) sourceFiles(full, out);
    else if (/\.(ts|tsx|mjs|js)$/.test(name)) out.push(full);
  }
  return out;
}
const appFiles = [...sourceFiles(join(root, "app")), ...sourceFiles(join(root, "lib"))];
const rel = (f) => f.slice(root.length).replace(/\\/g, "/");

test("no application file hard-codes an OpenAI model name", () => {
  const offenders = appFiles
    .filter((f) => !rel(f).endsWith("lib/openaiModel.ts"))
    .filter((f) => /["'`]gpt-[\w.\-]*["'`]|["'`]o[1-9][\w.\-]*-(mini|preview)["'`]/.test(readFileSync(f, "utf8")))
    .map(rel);
  assert.deepEqual(offenders, []);
});

test("every OpenAI create() call takes its model from getOpenAIModel()", () => {
  const callSites = [];
  for (const f of appFiles) {
    const src = readFileSync(f, "utf8");
    for (const m of src.matchAll(/\.(?:responses|chat\.completions)\.create\(\s*\{([\s\S]{0,200})/g)) {
      callSites.push({ file: rel(f), model: /model:\s*getOpenAIModel\(\)/.test(m[1]) });
    }
  }
  // analyze-report (1 shared askJson), ratingSummaries (2), the two legacy
  // publishers (2) and the admin test route (1).
  assert.equal(callSites.length, 6, JSON.stringify(callSites));
  assert.deepEqual(callSites.filter((c) => !c.model), []);
});

test("legacy publishers only changed their model line (still paused, same behaviour)", () => {
  for (const f of ["lib/incrementSchoolAnalytics.ts", "lib/updateTeacherAnalytics.ts"]) {
    const src = readFileSync(join(root, f), "utf8");
    assert.match(src, /model:\s*getOpenAIModel\(\)/);
    assert.doesNotMatch(src, /gpt-/);
  }
});

// ── JSON reading ────────────────────────────────────────────────────────────

test("parseJsonOutput: plain, fenced and wrapped JSON are accepted; garbage throws", () => {
  assert.deepEqual(parseJsonOutput('{"a":1}'), { a: 1 });
  assert.deepEqual(parseJsonOutput('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(parseJsonOutput('Here you go: {"a":1} Thanks'), { a: 1 });
  for (const bad of ["", "   ", "no json here", "[1,2]", "{broken", null, undefined]) {
    assert.throws(() => parseJsonOutput(bad), /AI response/);
  }
});

// ── The three report-analysis calls ─────────────────────────────────────────

const ratings = {
  classroomBehavior: 5, lessonPreparedness: 4, classroomManagement: 3, classroomTidiness: 4, studentEngagement: 4,
  staffFriendliness: 5, schoolCleanliness: 4, supportLevel: 3, schoolLeadership: 4, welcomingSchoolEnvironment: 5,
};
const REPORT = {
  ratings,
  feedback: "PRIVATE_FEEDBACK_TEXT",
  selectedTags: ["tag"],
  returnToSchool: "Yes",
  returnToTeacher: "Yes",
  schoolComment: "PRIVATE_SCHOOL_COMMENT",
  teacherComment: "PRIVATE_TEACHER_COMMENT",
};

test("analysis: makes exactly ONE call (overall) on the shared model and returns sentiment and risk level only", async () => {
  setup();
  const result = await analyzeReport(REPORT);
  const calls = globalThis.__t.openaiCalls;
  assert.equal(calls.length, 1);
  assert.equal(calls[0].model, "gpt-6.1-terra");
  assert.ok(calls[0].input.includes('"sentiment"'));
  for (const q of ["Classroom Behavior", "Staff Friendliness", "Welcoming School Environment"]) assert.ok(calls[0].input.includes(q), q);
  assert.deepEqual(result, { sentiment: "Positive", risk_level: "Low" });
});

test("analysis: OPENAI_MODEL changes the model of the call", async () => {
  setup();
  process.env.OPENAI_MODEL = "other-model";
  await analyzeReport(REPORT);
  assert.deepEqual(globalThis.__t.openaiCalls.map((c) => c.model), ["other-model"]);
});

test("analysis: no unsupported parameters are sent (only model and input)", async () => {
  setup();
  await analyzeReport(REPORT);
  for (const c of globalThis.__t.openaiCalls) assert.deepEqual(Object.keys(c).sort(), ["input", "model"]);
});

test("analysis: JSON in a code fence is accepted", async () => {
  setup();
  globalThis.__t.openaiReply = () => "```json\n" + JSON.stringify({ sentiment: "Neutral", risk_level: "Medium" }) + "\n```";
  const r = await analyzeReport(REPORT);
  assert.deepEqual(r, { sentiment: "Neutral", risk_level: "Medium" });
});

test("analysis failure: an OpenAI error throws AnalysisError and exposes no report text", async () => {
  setup();
  globalThis.__t.openaiReply = () => Object.assign(new Error("404 The model has been deprecated"), { status: 404 });
  await assert.rejects(analyzeReport(REPORT), (e) => {
    assert.ok(e instanceof AnalysisError);
    assert.doesNotMatch(e.message, /PRIVATE_/);
    return true;
  });
});

test("analysis failure: unreadable, invalid or incomplete replies are rejected, never saved as partial", async () => {
  const replies = [
    "not json at all",
    "{}",
    JSON.stringify({ sentiment: "Great", risk_level: "Low" }),
    JSON.stringify({ sentiment: "Positive", risk_level: "Severe" }),
    JSON.stringify({ risk_level: "Low" }),
    JSON.stringify({ sentiment: "Positive" }),
  ];
  for (const reply of replies) {
    setup();
    globalThis.__t.openaiReply = () => reply;
    await assert.rejects(analyzeReport(REPORT), AnalysisError);
  }
});

test("submit route no longer writes the strengths / issues columns at all (they are nullable and stay NULL), but still saves sentiment and risk level", () => {
  const src = readFileSync(join(root, "app/api/submit-report/route.ts"), "utf8");
  assert.doesNotMatch(src, /aiReportAnalysis\.(teacher|school)_(strengths|issues)/);
  for (const col of ["AI_teacherStrength", "AI_teacherIssues", "AI_schoolStrength", "AI_schoolIssues"]) {
    assert.ok(!src.includes(col + ":"), col);
  }
  assert.match(src, /AI_sentiment: aiReportAnalysis\.sentiment/);
  assert.match(src, /AI_riskLevel: aiReportAnalysis\.risk_level/);
});

// ── The submit route: failure saves nothing and says nothing private ────────

test("submit route: analysis runs before any teacher or report is written and a failure returns 503", () => {
  const src = readFileSync(join(root, "app/api/submit-report/route.ts"), "utf8").replace(/\r\n/g, "\n");
  const analysis = src.indexOf("await analyzeReport(");
  assert.ok(analysis > 0);
  assert.ok(analysis < src.indexOf('.from("teachers")\n          .insert('), "no new teacher before analysis");
  assert.ok(analysis < src.indexOf('.from("reports")\n      .insert(['), "no report insert before analysis");
  const catchBlock = src.slice(src.indexOf("} catch (analysisError)"), src.indexOf("} catch (analysisError)") + 600);
  assert.match(catchBlock, /status: 503/);
  assert.match(catchBlock, /return NextResponse\.json/);
  assert.doesNotMatch(catchBlock, /feedback|schoolComment|teacherComment/);
});

// ── The two summary calls ───────────────────────────────────────────────────

function summaryDb() {
  const published = { school_id: 1, teacher_id: 1, status: 2, feedback_only: false, published_at: "2026-12-01T00:00:00Z",
    feedback: "PUBLISHED_TEXT", school_comment: null, teacher_comment: null };
  return (q) => {
    const has = (n) => q.steps.some((s) => s[0] === n);
    if (q.table === "reports") return { data: [published], error: null };
    if (has("update")) return { data: null, error: null };
    if (q.table === "schools") return { data: { ai_summary: null }, error: null };
    return { data: { ai_summary: null, high_risk_reports: 0 }, error: null };
  };
}
const SUMMARY_INPUT = { schoolId: 1, teacherId: 1, schoolTotalReports: 1, teacherTotalReports: 1 };

test("summaries: the school and the teacher summary both use the shared model", async () => {
  setup(summaryDb());
  await generateRatingSummaries(SUMMARY_INPUT);
  assert.equal(globalThis.__t.openaiCalls.length, 2);
  assert.ok(globalThis.__t.openaiCalls.every((c) => c.model === "gpt-6.1-terra"));
  const updates = globalThis.__t.log.filter((q) => q.steps.some((s) => s[0] === "update"));
  assert.deepEqual(updates.map((q) => q.table).sort(), ["schools", "teachers"]);
});

test("summaries: OPENAI_MODEL applies to both summary calls", async () => {
  setup(summaryDb());
  process.env.OPENAI_MODEL = "other-model";
  await generateRatingSummaries(SUMMARY_INPUT);
  assert.deepEqual(globalThis.__t.openaiCalls.map((c) => c.model), ["other-model", "other-model"]);
});

test("summaries: a fenced teacher summary is saved; an OpenAI failure leaves the summary untouched", async () => {
  setup(summaryDb());
  globalThis.__t.openaiReply = () => '```json\n{"summary":"Steady and prepared."}\n```';
  await generateRatingSummaries(SUMMARY_INPUT);
  assert.equal(globalThis.__t.log.filter((q) => q.steps.some((s) => s[0] === "update")).length, 2);

  setup(summaryDb());
  globalThis.__t.openaiReply = () => new Error("boom");
  await generateRatingSummaries(SUMMARY_INPUT); // best-effort: must not throw
  assert.equal(globalThis.__t.log.filter((q) => q.steps.some((s) => s[0] === "update")).length, 0);
});

// ── Summaries are written from feedback + comment + the respective ratings ──

function ratedSummaryDb() {
  const answers = { rating_version: 2,
    rating_classroom_behavior: 5, rating_lesson_preparedness: 4, rating_classroom_management: 3, rating_classroom_tidiness: 2, rating_student_engagement: 1,
    rating_staff_friendliness: 1, rating_school_cleanliness: 2, rating_support_level: 3, rating_school_leadership: 4, rating_welcoming_school_environment: 5 };
  const row = { school_id: 1, teacher_id: 1, status: 2, feedback_only: false, published_at: "2026-12-01T00:00:00Z",
    feedback: "GENERAL_FEEDBACK", school_comment: "THE_SCHOOL_COMMENT", teacher_comment: "THE_TEACHER_COMMENT", ...answers };
  return (q) => {
    const has = (n) => q.steps.some((s) => s[0] === n);
    if (q.table === "reports") {
      globalThis.__t.reportSelects = [...(globalThis.__t.reportSelects ?? []), q.steps.find((s) => s[0] === "select")[1]];
      return { data: [row], error: null };
    }
    if (has("update")) return { data: null, error: null };
    if (q.table === "schools") return { data: { ai_summary: null }, error: null };
    return { data: { ai_summary: null, high_risk_reports: 0 }, error: null };
  };
}

test("summaries: school prompt = feedback + school comment + the FIVE school answers; teacher prompt = feedback + teacher comment + the FIVE teacher answers", async () => {
  setup(ratedSummaryDb());
  await generateRatingSummaries(SUMMARY_INPUT);
  const [schoolCall, teacherCall] = globalThis.__t.openaiCalls;
  assert.match(schoolCall.input, /GENERAL_FEEDBACK/);
  assert.match(schoolCall.input, /THE_SCHOOL_COMMENT/);
  assert.match(schoolCall.input, /Staff Friendliness 1, School Cleanliness 2, Support Level 3, School Leadership 4, Welcoming School Environment 5/);
  assert.doesNotMatch(schoolCall.input, /THE_TEACHER_COMMENT|Classroom Behavior|Student Engagement/);
  assert.match(teacherCall.input, /GENERAL_FEEDBACK/);
  assert.match(teacherCall.input, /THE_TEACHER_COMMENT/);
  assert.match(teacherCall.input, /Classroom Behavior 5, Lesson Preparedness 4, Classroom Management 3, Classroom Tidiness 2, Student Engagement 1/);
  assert.doesNotMatch(teacherCall.input, /THE_SCHOOL_COMMENT|Staff Friendliness|Welcoming School Environment/);
  // Told to use the stars only as a tone guide, never to state them.
  for (const c of [schoolCall, teacherCall]) assert.match(c.input, /never state star values/);
});

test("summaries: the strengths / issues columns are no longer read", async () => {
  setup(ratedSummaryDb());
  await generateRatingSummaries(SUMMARY_INPUT);
  for (const sel of globalThis.__t.reportSelects) assert.doesNotMatch(sel, /AI_(teacher|school)(Strength|Issues)/);
});

// ── Bad summary replies never overwrite an existing summary ─────────────────

const BAD_REPLIES = {
  "invalid JSON": '{"summary": "cut off',
  "plain prose": "This school is friendly and well run.",
  "refusal text": "I'm sorry, but I can't help with that request.",
  "missing summary": JSON.stringify({ other: "value" }),
  "empty summary": JSON.stringify({ summary: "" }),
  "blank summary": JSON.stringify({ summary: "   " }),
  "null summary": JSON.stringify({ summary: null }),
  "number summary": JSON.stringify({ summary: 42 }),
  "object summary": JSON.stringify({ summary: { text: "x" } }),
  "array summary": JSON.stringify({ summary: ["x"] }),
  "JSON array instead of object": JSON.stringify(["x"]),
  "empty reply": "",
};

for (const [name, reply] of Object.entries(BAD_REPLIES)) {
  test(`summaries: ${name} -> nothing saved for the school or the teacher, existing summaries kept, no throw`, async () => {
    setup(ratedSummaryDb());
    globalThis.__t.openaiReply = () => reply;
    await generateRatingSummaries(SUMMARY_INPUT);
    assert.equal(globalThis.__t.openaiCalls.length, 2);
    assert.equal(globalThis.__t.log.filter((q) => q.steps.some((s) => s[0] === "update")).length, 0);
  });
}

test("summaries: a school bad reply does not stop the teacher summary, and vice versa", async () => {
  for (const badFor of ["school", "teacher"]) {
    setup(ratedSummaryDb());
    globalThis.__t.openaiReply = (args) => {
      const isSchool = args.input.includes("school feedback");
      return (badFor === "school") === isSchool ? "I cannot do that." : JSON.stringify({ summary: "Good summary." });
    };
    await generateRatingSummaries(SUMMARY_INPUT);
    const updates = globalThis.__t.log.filter((q) => q.steps.some((s) => s[0] === "update"));
    assert.deepEqual(updates.map((q) => q.table), [badFor === "school" ? "teachers" : "schools"]);
  }
});

test("summaries: valid replies (plain and fenced JSON) save exactly the summary string for both school and teacher", async () => {
  for (const wrap of [(j) => j, (j) => "```json\n" + j + "\n```"]) {
    setup(ratedSummaryDb());
    globalThis.__t.openaiReply = () => wrap(JSON.stringify({ summary: "A steady, friendly place." }));
    await generateRatingSummaries(SUMMARY_INPUT);
    const updates = globalThis.__t.log.filter((q) => q.steps.some((s) => s[0] === "update"));
    assert.deepEqual(updates.map((q) => q.table).sort(), ["schools", "teachers"]);
    for (const q of updates) assert.deepEqual(q.steps.find((s) => s[0] === "update")[1], { ai_summary: "A steady, friendly place." });
  }
});

test("summaries: source never writes raw model output as ai_summary", () => {
  const src = readFileSync(join(root, "lib/ratingSummaries.ts"), "utf8");
  assert.doesNotMatch(src, /output_text\??\.replace/);
  assert.doesNotMatch(src, /JSON\.parse\(/);
  assert.equal((src.match(/parseJsonOutput\(response\.output_text\)/g) ?? []).length, 2);
});
