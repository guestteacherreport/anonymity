// Feature 2.3 - the ten review questions, their two rating groups, and the pure
// calculations built on them. No imports, so it can be unit tested directly
// (tests/review-ratings.test.mjs) and shared by the form, the submit API, the
// aggregation helpers, the CSV export and every page that shows ratings.
//
// Teacher Rating = mean of the five Teacher questions.
// School Rating  = mean of the five School questions.
// The two are never combined.

export const RATING_VERSION_LEGACY = 1;
export const RATING_VERSION_CURRENT = 2;

export type RatingSection = "teacher" | "school";

export type ReviewQuestion = {
  // Payload key (camelCase) sent by the form.
  key: string;
  // reports column.
  column: string;
  label: string;
  section: RatingSection;
};

export const REVIEW_QUESTIONS = [
  // Teacher Rating
  { key: "classroomBehavior", column: "rating_classroom_behavior", label: "Classroom Behavior", section: "teacher" },
  { key: "lessonPreparedness", column: "rating_lesson_preparedness", label: "Lesson Preparedness", section: "teacher" },
  { key: "classroomManagement", column: "rating_classroom_management", label: "Classroom Management", section: "teacher" },
  { key: "classroomTidiness", column: "rating_classroom_tidiness", label: "Classroom Tidiness", section: "teacher" },
  { key: "studentEngagement", column: "rating_student_engagement", label: "Student Engagement", section: "teacher" },
  // School Rating
  { key: "staffFriendliness", column: "rating_staff_friendliness", label: "Staff Friendliness", section: "school" },
  { key: "schoolCleanliness", column: "rating_school_cleanliness", label: "School Cleanliness", section: "school" },
  { key: "supportLevel", column: "rating_support_level", label: "Support Level", section: "school" },
  { key: "schoolLeadership", column: "rating_school_leadership", label: "School Leadership", section: "school" },
  { key: "welcomingSchoolEnvironment", column: "rating_welcoming_school_environment", label: "Welcoming School Environment", section: "school" },
] as const satisfies readonly ReviewQuestion[];

export type RatingKey = (typeof REVIEW_QUESTIONS)[number]["key"];

export const SECTION_TITLES: Record<RatingSection, string> = {
  teacher: "Teacher Rating",
  school: "School Rating",
};

export const MIN_STAR = 1;
export const MAX_STAR = 5;

export function questionsFor(section: RatingSection): (typeof REVIEW_QUESTIONS)[number][] {
  return REVIEW_QUESTIONS.filter((q) => q.section === section);
}

export const RATING_KEYS: RatingKey[] = REVIEW_QUESTIONS.map((q) => q.key);

// ── Validation ──────────────────────────────────────────────────────────────

export const STALE_FORM_MESSAGE = "This form is out of date. Please refresh the page and submit again.";
export const TEACHER_NOT_FOUND_MESSAGE =
  "The selected teacher could not be found. Please refresh the page and select the teacher again.";
export const SCHOOL_NOT_FOUND_MESSAGE =
  "The selected school could not be found. Please refresh the page and select the school again.";

// A payload from the old (five question) form has no ratingVersion. Anything
// that is not exactly the current version is treated as out of date.
export function isStaleRatingPayload(body: { ratingVersion?: unknown } | null | undefined): boolean {
  return body?.ratingVersion !== RATING_VERSION_CURRENT;
}

export type RatingValidation =
  | { ok: true; ratings: Record<RatingKey, number> }
  | { ok: false; message: string; field: string };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// All ten answers are mandatory whole numbers from 1 to 5, and nothing else is
// accepted. Used by the server; the form uses the same function so the two
// can't drift.
export function validateRatings(input: unknown): RatingValidation {
  if (!isPlainObject(input)) {
    return { ok: false, message: "All ten ratings are required.", field: "ratings" };
  }

  const allowed = new Set<string>(RATING_KEYS);
  for (const key of Object.keys(input)) {
    if (!allowed.has(key)) {
      return { ok: false, message: `Unexpected rating "${key}".`, field: "ratings" };
    }
  }

  const ratings = {} as Record<RatingKey, number>;
  for (const q of REVIEW_QUESTIONS) {
    const value = input[q.key];
    if (typeof value !== "number" || !Number.isInteger(value) || value < MIN_STAR || value > MAX_STAR) {
      return {
        ok: false,
        message: `Please rate "${q.label}" from ${MIN_STAR} to ${MAX_STAR} stars.`,
        field: q.key,
      };
    }
    ratings[q.key] = value;
  }

  return { ok: true, ratings };
}

// A schoolId / teacherId must be a positive whole number (the form sends 0
// when nothing was selected). Returns the number, or null.
export function parsePositiveId(value: unknown): number | null {
  const n = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return typeof n === "number" && Number.isInteger(n) && n > 0 ? n : null;
}

// ── Averages ────────────────────────────────────────────────────────────────

// Sum of the five answers in a section (an integer from 5 to 25).
export function sectionSum(ratings: Record<RatingKey, number>, section: RatingSection): number {
  return questionsFor(section).reduce((sum, q) => sum + ratings[q.key as RatingKey], 0);
}

// Teacher or School Rating for one review. Five whole stars always give a
// multiple of 0.2, so this is exact to one decimal.
export function sectionAverage(ratings: Record<RatingKey, number>, section: RatingSection): number {
  return sectionSum(ratings, section) / questionsFor(section).length;
}

// ── Risk ────────────────────────────────────────────────────────────────────

export type Risk = "Low" | "Medium" | "High";

// Low >= 4, Medium >= 3 and < 4, High < 3, decided on the EXACT average - never
// on the truncated number shown to users. 3.999 is Medium even though it is
// displayed as 3.99, and 4.000 is Low. Display truncation (truncatedAverage /
// formatAggregateRating) and risk are separate calculations.
export function classifyRisk(average: number): Risk {
  if (average >= 4) return "Low";
  if (average >= 3) return "Medium";
  return "High";
}

// The two-decimal figure the database stores in rating_avg:
// trunc(div(sum * 100, count) / 100, 2). It is for DISPLAY ONLY (never rounded up)
// and is computed with integer arithmetic. Every per-review Teacher/School Rating
// is a multiple of 0.2, so the running total in fifths is an exact integer and
// nothing here depends on floating point division.
export function truncatedAverage(total: number, count: number): number | null {
  if (!(count > 0)) return null;
  const fifths = Math.round(total * 5);
  const hundredths = Math.floor((20 * fifths) / count);
  return hundredths / 100;
}

// Risk for a running total and count (the rule apply_report_aggregates uses).
// Cross-multiplied (total >= 4 * count) in exact integer fifths, so there is no
// division and no rounding of any kind.
export function classifyRiskFromTotals(total: number, count: number): Risk {
  if (!(count > 0)) return "High";
  const fifths = Math.round(total * 5);
  if (fifths >= 20 * count) return "Low";
  if (fifths >= 15 * count) return "Medium";
  return "High";
}

// ── Display ─────────────────────────────────────────────────────────────────

// Aggregate (teacher / school) ratings are DISPLAYED truncated (never rounded) to
// one decimal: 3.60 -> "3.6", 4.00 -> "4.0", 3.89 -> "3.8", 3.99 -> "3.9",
// 4.56 -> "4.5". This is the one formatter for every aggregate rating shown on
// screen. It changes only the text: stored values, sums, counts and risk are not
// touched (risk is decided on the exact totals, see classifyRiskFromTotals).
export function formatAggregateRating(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === "") return "";
  const n = typeof value === "string" ? Number(value) : value;
  if (!Number.isFinite(n)) return "";
  // toFixed(6) first absorbs binary floating point noise (3.6 * 10 =
  // 36.00000000000001, 2.9 * 10 = 28.999999999999996) without ever rounding a
  // real second decimal up: that would need six matching digits.
  const tenths = Math.floor(Number((n * 10).toFixed(6)));
  return (tenths / 10).toFixed(1);
}

// The two-decimal truncation the AI summary prompt has always used. It is NOT
// for display: it exists so the prompt text is unchanged by the one-decimal
// display rule above.
export function formatAggregateRatingForPrompt(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === "") return "";
  const n = typeof value === "string" ? Number(value) : value;
  if (!Number.isFinite(n)) return "";
  const hundredths = Math.floor(Number((n * 100).toFixed(6)));
  return (hundredths / 100).toFixed(2);
}

// One review's Teacher or School Rating is an exact multiple of 0.2, so one
// decimal shows the value exactly.
export function formatReviewRating(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === "") return "";
  const n = typeof value === "string" ? Number(value) : value;
  if (!Number.isFinite(n)) return "";
  return n.toFixed(1);
}

// ── Row helpers ─────────────────────────────────────────────────────────────

type RatingRow = Record<string, unknown> & { rating_version?: unknown };

export function isCurrentRatingVersion(row: RatingRow | null | undefined): boolean {
  return Number(row?.rating_version) === RATING_VERSION_CURRENT;
}

// The ten answers of a new-format report row, grouped for display. Returns
// null for legacy reports (which keep their original five-question display).
export function getRatingGroups(row: RatingRow | null | undefined): {
  teacher: { label: string; value: number }[];
  school: { label: string; value: number }[];
  teacherAverage: number | null;
  schoolAverage: number | null;
} | null {
  if (!row || !isCurrentRatingVersion(row)) return null;
  const pick = (section: RatingSection) =>
    questionsFor(section).map((q) => ({ label: q.label, value: Number(row[q.column]) }));
  const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));
  return {
    teacher: pick("teacher"),
    school: pick("school"),
    teacherAverage: num(row.rating_teacher_average),
    schoolAverage: num(row.rating_school_average),
  };
}

// reports columns for a validated set of answers.
export function ratingsToColumns(ratings: Record<RatingKey, number>): Record<string, number> {
  const columns: Record<string, number> = {};
  for (const q of REVIEW_QUESTIONS) columns[q.column] = ratings[q.key as RatingKey];
  return columns;
}

// ── Display helpers shared by the review lists ──────────────────────────────

export type DetailItem = { label: string; score: number; heading?: boolean };

// Rows for a review's "rating details" panel. New-format reports show the two
// sections (each headed with its own average) and all ten answers; legacy
// reports show their original five answers exactly as before.
export function reviewDetailItems(row: Record<string, unknown>): DetailItem[] {
  const groups = getRatingGroups(row);
  if (!groups) {
    return [
      { label: "Classroom Behavior", score: Number(row.classroom_behavior) },
      { label: "Lesson Preparedness", score: Number(row.lesson_preparedness) },
      { label: "Staff Friendliness", score: Number(row.staff_friendliness) },
      { label: "School Cleanliness", score: Number(row.school_cleanliness) },
      { label: "Support Level", score: Number(row.support_level) },
    ];
  }
  const heading = (title: string, avg: number | null): DetailItem => ({
    label: avg === null ? title : `${title}: ${formatReviewRating(avg)}`,
    score: 0,
    heading: true,
  });
  return [
    heading(SECTION_TITLES.teacher, groups.teacherAverage),
    ...groups.teacher.map((g) => ({ label: g.label, score: g.value })),
    heading(SECTION_TITLES.school, groups.schoolAverage),
    ...groups.school.map((g) => ({ label: g.label, score: g.value })),
  ];
}

// The single star value shown at the top of a review card. Null for legacy
// reports (the caller keeps its existing five-question average).
export function reviewHeadlineAverage(
  row: Record<string, unknown>,
  focus: RatingSection
): number | null {
  const groups = getRatingGroups(row);
  if (!groups) return null;
  return focus === "teacher" ? groups.teacherAverage : groups.schoolAverage;
}

// ── Aggregate (teacher / school) display ────────────────────────────────────
// New-format ("version 2") reviews and legacy reviews are kept apart:
//  - rating_avg / rating_review_count  the new Teacher / School Rating and the
//    number of new-format reviews behind it (null / 0 until the first one);
//  - avg_rating / (total_reports - rating_review_count)  the legacy rating and
//    the number of legacy reviews. The legacy publishers never mix the two.
// The headline is the new rating as soon as one new-format review is counted,
// otherwise the legacy rating exactly as before.

// Any row (or interface) that carries some of these columns; no index signature
// is required, so typed teacher / school objects can be passed without a cast.
type AggregateRow =
  | {
      avg_rating?: unknown;
      total_reports?: unknown;
      rating_review_count?: unknown;
      rating_avg?: unknown;
    }
  | null
  | undefined;

function num(v: unknown): number | null {
  return v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v);
}

export function newReviewCount(row: AggregateRow): number {
  return Math.max(0, num(row?.rating_review_count) ?? 0);
}

export function hasNewRatings(row: AggregateRow): boolean {
  return newReviewCount(row) > 0;
}

// Number of legacy (version 1) reviews counted for this teacher / school.
export function legacyReviewCount(row: AggregateRow): number {
  if (!row) return 0;
  return Math.max(0, (num(row.total_reports) ?? 0) - newReviewCount(row));
}

export function legacyRatingValue(row: AggregateRow): number | null {
  if (!row || legacyReviewCount(row) <= 0) return null;
  return num(row.avg_rating);
}

// The headline number: the new rating when there is one, else the legacy rating.
export function aggregateRatingValue(row: AggregateRow): number | null {
  if (!row) return null;
  return hasNewRatings(row) ? num(row.rating_avg) : num(row.avg_rating);
}

// The review count that belongs to the headline number.
export function aggregateReviewCount(row: AggregateRow): number {
  if (!row) return 0;
  return hasNewRatings(row) ? newReviewCount(row) : Math.max(0, num(row.total_reports) ?? 0);
}

// Text for the big rating number: one decimal, truncated, for new and legacy
// ratings alike (see formatAggregateRating).
export function aggregateRatingText(row: AggregateRow, fallback = ""): string {
  const v = aggregateRatingValue(row);
  if (v === null) return fallback;
  return formatAggregateRating(v);
}

// "Earlier reviews" line shown beside a new-format headline, or null when there
// is nothing legacy to show (or no new headline for it to sit beside).
// A school's legacy rating is a star-rating average. A TEACHER's legacy figure
// is NOT: it was built from the "Would you return?" answers (Yes = 5,
// Maybe = 3, No = 0), so it is labelled as such and never as a star rating.
export function earlierReviewsText(row: AggregateRow, kind: "school" | "teacher" = "school"): string | null {
  if (!hasNewRatings(row)) return null;
  const value = legacyRatingValue(row);
  if (value === null) return null;
  const count = legacyReviewCount(row);
  const reviews = `${count} ${count === 1 ? "review" : "reviews"}`;
  return kind === "teacher"
    ? `Earlier reviews: ${formatAggregateRating(value)} from "Would you return?" answers, not star ratings (${reviews})`
    : `Earlier reviews: ${formatAggregateRating(value)} (${reviews})`;
}

// "12 reviews" for a legacy-only headline, and the count of reviews behind the
// new rating once it is the headline (earlier reviews are listed separately).
export function aggregateReviewCountText(row: AggregateRow): string {
  const count = aggregateReviewCount(row);
  const noun = count === 1 ? "review" : "reviews";
  return `${count} ${noun}`;
}

// ── AI analysis prompts (Feature 2.3) ───────────────────────────────────────
// Pure (no OpenAI import) so tests can check them directly. One call at submit
// time:
//   Overall  - the ORIGINAL prompt wording; only its Ratings block now lists the
//              two groups separately (no combined average)      -> sentiment, risk level
// The public school / teacher summaries are written later from each report's
// feedback, its school or teacher comment and its own group of answers (see
// summaryRatingsText and lib/ratingSummaries.ts). No ten-answer average exists
// anywhere. They live in this file (not a separate module) so it stays free of
// relative imports and Node can load it directly.

export type AnalysisInput = {
  ratings: Record<RatingKey, number>;
  feedback?: string;
  selectedTags?: string[];
  returnToSchool?: string | null;
  returnToTeacher?: string | null;
  schoolComment?: string;
  teacherComment?: string;
};

// One group's labelled answers and its own average.
export function ratingGroupBlock(ratings: Record<RatingKey, number>, section: RatingSection): string {
  const lines = questionsFor(section).map((q) => `- ${q.label}: ${ratings[q.key as RatingKey]}`);
  const average = formatReviewRating(sectionAverage(ratings, section));
  return [`${SECTION_TITLES[section]} (1-5 stars each):`, ...lines, `${SECTION_TITLES[section]} average: ${average}`].join("\n");
}

// The Overall call's Ratings block: both groups, kept separate.
export function overallRatingsBlock(ratings: Record<RatingKey, number>): string {
  return `${ratingGroupBlock(ratings, "teacher")}\n\n${ratingGroupBlock(ratings, "school")}`;
}

// The original analyzeReport prompt, word for word, with only the Ratings block
// swapped. tests/review-ratings.test.mjs compares everything outside that
// block against a copy of the original template.
export function buildOverallPrompt(report: AnalysisInput): string {
  return `
Analyze this school feedback report.

Ratings:
${overallRatingsBlock(report.ratings)}

Feedback:
${report.feedback}

Tags:
${report.selectedTags?.join(", ")}

Final Thoughts:

Return to teacher: ${report.returnToTeacher}

Teacher/Class Feedback: ${report.teacherComment}

Return to school: ${report.returnToSchool}

School Feedback: ${report.schoolComment}

Return JSON only:

{
  "sentiment":"Positive|Neutral|Negative",
  "risk_level":"Low|Medium|High",

  "teacher_strengths":[],
  "teacher_issues":[],

  "school_strengths":[],
  "school_issues":[]
}
`;
}

// One group's answers as a single line for the public school / teacher summary
// prompts, e.g. "Teacher ratings (1-5): Classroom Behavior 5, ...". Empty for
// legacy reports (they have no answers in the new columns) and for rows that are
// missing any answer, so a summary never sees a partial or invented rating.
export function summaryRatingsText(row: RatingRow | null | undefined, section: RatingSection): string {
  if (!row || !isCurrentRatingVersion(row)) return "";
  const parts: string[] = [];
  for (const q of questionsFor(section)) {
    const value = Number(row[q.column]);
    if (!Number.isInteger(value) || value < MIN_STAR || value > MAX_STAR) return "";
    parts.push(`${q.label} ${value}`);
  }
  return `${SECTION_TITLES[section]} answers (1-5 stars each): ${parts.join(", ")}`;
}

// ── Rating update state (admin) ─────────────────────────────────────────────
// A published new-format report is counted into the teacher/school totals by
// the database. If that fails the report stays published, is retried
// automatically up to this many failed events, and then needs a manual retry.

export const AUTO_RETRY_LIMIT = 5;

export type RatingUpdateState = "none" | "pending" | "needs_manual";

export function ratingUpdateState(report: Record<string, unknown> | null | undefined): RatingUpdateState {
  if (!report) return "none";
  const eligible =
    Number(report.rating_version) === RATING_VERSION_CURRENT &&
    Number(report.status) === 2 &&
    Boolean(report.published_at) &&
    report.feedback_only !== true &&
    !report.rating_aggregated_at;
  if (!eligible) return "none";
  return Number(report.rating_aggregation_attempts || 0) >= AUTO_RETRY_LIMIT ? "needs_manual" : "pending";
}
