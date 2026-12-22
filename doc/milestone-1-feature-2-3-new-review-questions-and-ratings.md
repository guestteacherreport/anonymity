# Milestone 1 -- Feature 2.3: New Review Questions and Ratings

**Status:** Requirements for codebase review and implementation\
**Feature:** 2.3 -- New Review Questions and Ratings\
**Project:** GTR\
**Prepared:** 14 December 2026

## 1. Objective

Update the guest-teacher review/report workflow so that new reviews
collect two independent ratings:

-   **Teacher Rating:** average of five teacher-related star questions.
-   **School Rating:** average of five school-related star questions.

The existing "Would you return to this teacher?" question must remain,
but it must no longer be the source of the Teacher Rating.

This change applies to reviews submitted after implementation. Existing
reviews must continue to display and behave as they do today, using
their original rating data.

## 2. Scope

### 2.1 Guest-teacher review form

For guest teachers:

1.  Display two distinct sections:
    -   Teacher Rating
    -   School Rating
2.  Each section contains five star-rating questions.
3.  Each question is mandatory.
4.  Do not allow submission unless all ten star questions have been
    answered.
5.  Keep existing tags, written feedback, and "Would you return to this
    teacher?" questions.
6.  Update the pre-submit report preview to show both rating sections
    and all ten answers.
7.  Preserve the existing approval and publishing workflow.

Use the application's existing star-rating scale if one exists. Confirm
the scale in the codebase before changing it; the intended aggregate
rating is out of 5.

### 2.2 Question wording supplied in the requirement

The requirement names these ten criteria:

-   Classroom Behavior
-   Staff Friendliness
-   Lesson Preparedness
-   School Cleanliness
-   Classroom Management
-   Support Level
-   Classroom Tidiness
-   School Leadership
-   Student Engagement
-   Welcoming School Environment

**Note: the original requirement did not clearly specify which of the
ten criteria belong to which section.** The client subsequently confirmed
the grouping. The confirmed grouping is recorded in the table immediately
below and must be used as written; do not change the grouping or the
question wording.

The grouping confirmed by the client is:

  Teacher Rating -- confirmed       School Rating -- confirmed
  --------------------------------- --------------------------------
  Classroom Behavior                Staff Friendliness
  Lesson Preparedness               School Cleanliness
  Classroom Management              Support Level
  Classroom Tidiness                School Leadership
  Student Engagement                Welcoming School Environment

This replaces the earlier proposed grouping, which placed Support Level under
Teacher Rating and Classroom Tidiness under School Rating.

### 2.3 Rating calculations

For new reviews:

-   Teacher Rating = arithmetic average of the five Teacher Rating
    answers.
-   School Rating = arithmetic average of the five School Rating
    answers.
-   Keep sufficient precision in stored/calculated values. Teacher and
    school running totals are stored exactly (sum and count of votes).
-   **Approved decision (display):** an aggregate Teacher or School
    Rating is shown **truncated to one decimal place**, never rounded:
    the first decimal is kept and everything after it is dropped. 3.84
    displays as 3.8, 3.86 as 3.8, 3.96 as 3.9, 3.99 as 3.9, 4.00 as 4.0,
    2.99 as 2.9. A value below 4 therefore never shows as 4.0. The stored
    `rating_avg` column holds the exact average truncated to two decimals
    (`trunc(div(sum * 100, count) / 100, 2)`); the one-decimal truncation
    is applied only when the value is displayed (`formatAggregateRating`).
-   **Approved decision (risk):** risk is decided on the **exact,
    unrounded** average, never on the truncated display value. Low:
    exact average >= 4. Medium: >= 3 and < 4. High: < 3. So 3.996 is
    displayed as 3.9 and is Medium, and 3.999 is Medium even though no
    higher figure is shown. The database compares `sum >= 4 * count` and
    `sum >= 3 * count` (cross-multiplication, no division).
-   Display truncation and risk classification are two separate
    calculations that share no intermediate value. The Browse "4+"
    rating filter also uses the exact stored average (>= 4), so a
    teacher or school displayed as 3.9 (exact 3.96-3.99) is not
    included in "4+".
-   Do not calculate Teacher Rating from "Would you return to this
    teacher?".
-   Do not calculate School Rating from teacher answers.
-   Ensure missing answers cannot produce a submitted review or a
    misleading average.

Before implementation, inspect how existing ratings are stored,
calculated, rounded, queried, and displayed. Prefer a
backward-compatible approach that preserves existing data and existing
integrations.

### 2.4 Admin experience

After implementation:

1.  Reports list/details show the new Teacher Rating and School Rating.
2.  Admin Dashboard shows the new ratings wherever review ratings are
    presented or aggregated.
3.  Each school's admin page shows the new ratings.
4.  A teacher's rating is based on the average of the five teacher
    questions.
5.  A school's rating is based on the average of the five school
    questions.
6.  Risk levels use the new relevant rating, decided on the exact
    (unrounded) average:
    -   **Low:** exact average of 4 or above
    -   **Medium:** exact average of 3 or above and below 4
        (3.999 is Medium)
    -   **High:** exact average below 3 (2.999 is High)

Inspect the existing risk-level logic and identify whether risk is
calculated for teachers, schools, or both. Apply the new rating to the
correct existing risk context. Do not guess if the current product logic
does not make this clear; document the ambiguity for confirmation.

### 2.5 CSV export

CSV export must include:

-   All ten individual question answers.
-   Teacher Rating aggregate.
-   School Rating aggregate.

Keep existing export columns and behavior unless a change is necessary.
Prefer adding columns without renaming or removing existing columns, to
avoid breaking downstream workflows.

### 2.6 AI analysis

Update the AI review-analysis input so that it uses the ten new question
answers and both aggregate ratings.

-   Include the individual answers with clear question labels.
-   Keep existing written feedback, tags, and "Would you return?"
    information available to the analysis if they are currently
    included.
-   Do not use "Would you return?" as a substitute for Teacher Rating.
-   Inspect prompt construction, stored analysis, regeneration flows,
    and any analysis displayed to admins.
-   Preserve compatibility with existing reviews and their previously
    generated AI analysis. Do not bulk-regenerate or overwrite old
    analyses unless explicitly approved.

### 2.7 Public pages and My Reports

After an admin approves a new review:

-   The new Teacher Rating appears on the public teacher page.
-   The new School Rating appears on the public school page.
-   Both ratings appear in My Reports.
-   Continue to respect the existing approval/publication rules. Pending
    or rejected reviews must not become public through this change.

## 3. Existing-review compatibility --- critical

Existing reviews must not be changed or recalculated.

-   Existing reviews retain their original five questions and original
    rating behavior.
-   New questions and separate Teacher/School Ratings apply only to
    reviews submitted after this feature is implemented.
-   Existing reviews must continue to render correctly in admin pages,
    public pages, My Reports, exports, dashboards, and AI-analysis
    views.
-   Do not backfill old reviews with fabricated answers.
-   Do not reinterpret the old "Would you return?" answer as a new
    Teacher Rating.
-   Do not overwrite historical rating values or historical AI analysis.

Before selecting a database design, inspect the current schema and
existing review records. Determine how to distinguish legacy reviews
from new-format reviews reliably (for example, an explicit review/rating
schema version or a reliable nullable-field/version convention).
Recommend the least disruptive backward-compatible design.

If a database migration is required, prepare it for review. Do not apply
it to production, run `supabase db push`, or modify production data as
part of implementation without explicit approval.

## 4. Approval and publishing

The current approval and publishing workflow must remain unchanged:

-   New reviews are submitted as pending according to current behavior.
-   Admin approval continues to control publication.
-   Approved new reviews publish the correct separate teacher and school
    ratings.
-   Rejected or pending reviews remain subject to current visibility
    rules.
-   Existing reviews keep their current approval and publication
    behavior.

## 5. Required codebase investigation before implementation

First inspect the current implementation and identify all affected
areas. At minimum, trace:

1.  Guest report/review form and validation.
2.  Review preview component.
3.  Submit API/server action and persistence.
4.  Database schema, migrations, and generated types.
5.  Admin Reports list and report details.
6.  Admin Dashboard rating summaries.
7.  Admin school details page.
8.  Public school page.
9.  Public teacher page.
10. My Reports.
11. CSV export.
12. AI analysis prompt/input and analysis display.
13. Teacher and school rating aggregation.
14. Risk-level calculation and filtering.
15. Existing tests and fixtures for legacy reviews.

Search for every use of the existing Teacher Rating and "Would you
return?" value. Identify whether any public/admin/dashboard/report
calculations currently derive a rating from that answer.

## 6. Implementation rules and safety constraints

The project owner requires cautious, incremental work.

-   Start with a read-only audit and implementation plan.
-   Do not assume the question grouping where the requirement is
    ambiguous.
-   Do not change unrelated features or clean up unrelated code.
-   Preserve existing uncommitted work and files outside this feature.
-   Do not read, print, copy, or expose secrets from `.env.local`.
-   Do not use production credentials for local tests.
-   Do not run production SQL, migrations, imports, or write operations.
-   Do not deploy, push, or merge to `main`.
-   Do not commit changes unless explicitly instructed.
-   If schema changes are needed, create migration files and explain
    their impact; leave them unapplied pending approval.
-   Keep legacy review rendering and behavior covered by regression
    tests.
-   Use the project's existing coding, validation, API, and UI
    conventions.

The production Supabase database is used by both Vercel Preview and
Production environments. Therefore, Preview testing must remain
read-only: do not submit reviews or perform any other write action
against Preview unless a safe isolated test environment is explicitly
arranged.

## 7. Acceptance criteria

The feature is complete only when all applicable criteria pass:

### Guest review form

-   [ ] Two separate sections are visible: Teacher Rating and School
    Rating.
-   [ ] Each section contains exactly five approved questions.
-   [ ] All ten questions are mandatory.
-   [ ] Submission is blocked if any answer is missing.
-   [ ] Existing tags, written feedback, and "Would you return?"
    questions remain.
-   [ ] Preview displays both sections and all ten answers.
-   [ ] Teacher and school averages are calculated independently and
    correctly.

### Admin

-   [ ] Reports show both ratings.
-   [ ] Dashboard shows the appropriate new ratings.
-   [ ] Each school's page shows the appropriate ratings.
-   [ ] Teacher rating aggregation uses the five teacher questions.
-   [ ] School rating aggregation uses the five school questions.
-   [ ] Risk thresholds are applied correctly to the intended rating
    context.

### Public pages and My Reports

-   [ ] Approved new reviews show Teacher Rating on public teacher
    pages.
-   [ ] Approved new reviews show School Rating on public school pages.
-   [ ] My Reports displays both ratings.
-   [ ] Pending/rejected reviews retain existing visibility
    restrictions.

### Export and AI

-   [ ] CSV includes all ten answers and both aggregate ratings.
-   [ ] AI analysis receives all ten answers and both ratings.
-   [ ] Existing analysis is not overwritten or regenerated without
    approval.

### Legacy compatibility

-   [ ] Existing reviews are not modified or recalculated.
-   [ ] Existing reviews continue to display correctly in all affected
    views.
-   [ ] Old and new review formats can coexist.
-   [ ] Regression tests cover both legacy and new-format reviews.

### Engineering quality

-   [ ] Validation is enforced on the server, not only in the browser.
-   [ ] Tests cover required answers, average calculations, risk
    thresholds, approval visibility, CSV output, AI input, and legacy
    compatibility.
-   [ ] TypeScript/build/lint checks are run as appropriate and results
    are reported.
-   [ ] No production database changes or deployment occur without
    explicit approval.

## 8. Requested workflow for Claude Code

Please follow this sequence:

**Phase A -- Read-only audit** 1. Inspect the repository and trace the
current review/rating flow across all affected areas. 2. Identify the
existing five questions and how the current Teacher Rating is
calculated. 3. Identify the exact storage model and all consumers of
rating data. 4. Locate existing risk calculations, CSV export, AI
analysis, approval, and public display logic. 5. Check how legacy
reviews can be distinguished from new reviews. 6. The intended
question grouping is confirmed by the client and recorded in Section
2.2; use it as written.

**Phase B -- Implementation plan** Provide: - A concise summary of the
current architecture. - A list of files/components/APIs likely to
change. - Whether a database migration is required. - A
backward-compatible data model proposal. - Risks and edge cases. - A
test plan mapped to the acceptance criteria. - Any questions that
require product-owner clarification.

The question grouping is confirmed (Section 2.2). Do not begin
implementation until any other blocking ambiguities are confirmed.

**Phase C -- Implementation** After the plan and any remaining blocking
questions are approved: 1. Implement the new guest form and preview. 2. Add
server-side validation and persistence. 3. Implement separate aggregate
calculations. 4. Update admin, public, and My Reports displays. 5.
Update risk calculations, CSV export, and AI analysis. 6. Preserve all
legacy review behavior. 7. Add and run targeted regression tests.

**Phase D -- Handover** Report: - Files changed. - Database/schema
changes prepared (not applied). - Tests and results. - Any remaining
limitations. - Confirmation that no production data, database,
deployment, or `main` branch was changed.

------------------------------------------------------------------------

## 9. Product-owner clarification

The exact five questions belonging to each section have been confirmed
by the client and are recorded in Section 2.2. No further clarification
of this mapping is required. Any other open questions stay as stated in
the sections above.
