# Feature 2.2 --- Admin Teacher Search, Add, Edit and Delete

## Objective

Create a new **Teachers** page in the admin area so an administrator can
find and manage teachers across all schools without opening each
school's record first.

The page must support searching, filtering, pagination, adding, editing,
and deleting teachers. It must follow the existing GTR admin UI,
authorization, validation, and data-access patterns.

## 1. Requirements

### 1.1 Navigation

-   Add a **Teachers** item to the admin navigation, directly under
    **Schools**.
-   The item must be visible only within the appropriate admin
    navigation and must use the existing route/layout conventions.
-   Do not break or reorder unrelated navigation items unnecessarily.

### 1.2 Global teacher list

-   Create a new admin Teachers page listing teachers from all schools
    (approximately 23,000 records; treat this as an estimate, not a
    fixed limit).
-   Each row must show the teacher's school.
-   Use server-side pagination. Do not fetch all teachers into the
    browser.
-   Use the same easy-navigation behavior implemented for Feature 2.1:
    -   First and Last controls.
    -   Previous and Next controls.
    -   A compact page-number range with ellipses for large page counts.
    -   Page state persisted in URL query parameters.
    -   Sensible behavior for invalid, missing, zero, negative, or
        out-of-range page values.
    -   Preserve active search and filters when changing pages.
-   Use a deterministic sort order with a unique tie-breaker so records
    do not move unpredictably between pages. Prefer the existing
    teacher-list ordering convention if one exists; otherwise document
    the chosen ordering and include a unique ID tie-breaker.
-   Show loading, empty, and error states consistent with the existing
    admin pages.

### 1.3 Search

Provide a search input that can search by:

-   Teacher name.
-   School name.
-   Both teacher name and school name in the same search term, where
    supported by the existing search UX.

Requirements: - Search must be performed server-side. - Search must not
require the administrator to know the school first. - Follow existing
search behavior and debounce conventions in the project. - Preserve the
search term in the URL so the page can be refreshed or shared. - Handle
special characters safely. Avoid building unsafe raw PostgREST filter
strings from user input. - If searching both teacher and school fields
requires a join, RPC, or separate lookup, inspect the current schema and
choose the safest performant approach. Explain the trade-offs before
implementing any schema change. - Do not silently change the semantics
of existing school-specific teacher search.

### 1.4 Filters

Provide filters for:

-   **State** --- use the school's state, unless the existing data model
    defines a teacher-level state field and the current product
    conventions clearly use that instead. Confirm the source field in
    the schema and document it.
-   **Status** --- Active or Inactive. Confirm how active/inactive is
    represented in the database and reuse existing semantics.
-   **Risk level** --- use the existing risk-level field or established
    risk calculation/enum. Do not invent new risk categories or
    thresholds.

Requirements: - Filters must be applied server-side. - Multiple filters
must work together with the search term. - Filter values must persist in
URL query parameters. - Changing a filter should reset pagination to
page 1. - Provide a clear/reset filters action if consistent with
existing UI patterns. - Define how "All" is represented and ensure
missing/null values are handled consistently.

### 1.5 Add teacher

-   Provide an **Add New** action.
-   Open the project's established create form pattern (page, modal, or
    drawer---inspect existing admin forms and follow the closest
    consistent pattern).
-   Allow the administrator to enter all required teacher details.
-   Allow the administrator to select a school.
-   School selection must support searching by school name; do not load
    all schools into a client-side dropdown.
-   Validate required fields and field formats on the server as well as
    in the UI.
-   Confirm whether teacher names or other fields have uniqueness
    constraints before adding any duplicate-prevention behavior.
-   On successful creation, show the existing success feedback pattern
    and refresh or navigate to a sensible list state.
-   On failure, show a useful safe error message without exposing
    database details.

### 1.6 Edit teacher

-   Provide an edit action/icon on each row.
-   Allow editing the teacher's existing editable details,
    active/inactive status, and assigned school.
-   Prepopulate the form with current values.
-   School selection must support searching by school name.
-   Validate on the server and enforce admin authorization.
-   Do not allow editing immutable/system-managed fields unless existing
    project conventions explicitly permit it.
-   After saving, refresh the relevant list data and keep the
    administrator's search/filter context where practical.

### 1.7 Delete teacher

-   Provide a delete action/icon on each row.
-   Require an explicit confirmation before deletion. The confirmation
    should identify the teacher clearly.
-   Enforce authorization on the server; hiding the UI action is not
    sufficient.
-   Inspect foreign keys, dependent records, and existing delete
    behavior before implementing deletion.
-   Determine whether deletion should be a hard delete or soft delete
    based on the existing schema and product behavior. Do not assume
    cascade deletion is safe.
-   If dependent records could be affected, explain the impact and use
    the established safe behavior. Do not delete reports, reviews, or
    other related records unintentionally.
-   Show success/error feedback and refresh the list after deletion.

## 2. Data, API, and security requirements

-   Inspect the actual Supabase schema, existing teacher APIs,
    school-teacher relationships, existing school-specific teacher
    management pages, and existing authorization helpers before coding.
-   Reuse existing data models, validation schemas, UI components,
    pagination utilities, and API conventions where appropriate.
-   All list, search, filter, create, update, and delete operations must
    be protected by the existing admin authorization mechanism (for
    example, `requireAdmin()`).
-   Never expose the Supabase service-role key or privileged database
    operations to the browser.
-   Validate and normalize all user input on the server.
-   Use parameterized Supabase query-builder operations or safe RPC
    parameters. Do not concatenate untrusted input into SQL.
-   Return only the fields needed by the UI.
-   Use stable pagination with a deterministic order and appropriate
    count handling.
-   Avoid N+1 queries. The list should include each teacher's school
    name efficiently, using the existing relationship or an appropriate
    server-side query.
-   Do not add indexes, migrations, RPCs, or schema changes
    automatically. First inspect whether the current schema and query
    plans support the feature. If a database change appears necessary,
    report the proposed change and its reason separately before applying
    it.
-   Do not weaken Row Level Security or authorization policies.

## 3. Performance and scale

The expected list size is approximately 23,000 teachers, with potential
growth.

-   Use server-side filtering and pagination.
-   Do not retrieve the full teacher table to filter or paginate in the
    browser.
-   Avoid loading all schools for the school selector; use a server-side
    searchable school lookup with a reasonable result limit.
-   Ensure search and filter combinations remain bounded and
    predictable.
-   Use the project's existing pagination strategy from Feature 2.1
    where compatible.
-   Inspect whether exact counts are needed on every request; follow
    existing project conventions and avoid expensive unnecessary counts.
-   Use deterministic ordering and handle page numbers beyond the last
    page without returning a server error.
-   Do not claim performance is optimized without measuring or
    inspecting the relevant query plan.

## 4. UI and accessibility

-   Match the existing GTR admin design system and responsive behavior.
-   Keep the list readable at desktop and smaller screen sizes.
-   Include clear column labels, accessible form labels,
    keyboard-operable controls, and descriptive accessible names for
    icon-only edit/delete buttons.
-   Disable submit buttons while mutations are in progress to prevent
    duplicate submissions.
-   Clearly distinguish loading, empty, validation, success, and failure
    states.
-   Use the existing toast, dialog, modal, table, and form components
    where possible.

## 5. Suggested table columns

Use the existing data model and current admin conventions. At minimum,
show:

-   Teacher name.
-   School name.
-   State (if available from the school relationship).
-   Status (Active/Inactive).
-   Risk level (using the existing risk field or established
    calculation).
-   Actions (Edit and Delete).

If the existing model does not contain one of these fields, do not
invent it. Report the gap and propose the least disruptive option.

## 6. Implementation workflow for Claude Code

### Phase A --- Read-only discovery (before editing)

1.  Inspect the admin navigation and route structure.
2.  Inspect Feature 2.1 pagination implementation and identify reusable
    components/utilities.
3.  Inspect existing school-specific teacher list, add, edit, and delete
    flows.
4.  Inspect relevant API routes, Supabase queries, validation schemas,
    and `requireAdmin()` usage.
5.  Inspect the teacher and school schema, relationships, status field,
    risk-level source, and delete constraints.
6.  Identify how the school name and state can be returned efficiently
    with each teacher.
7.  Identify existing tests and the project's lint/type-check commands.
8.  Produce a concise implementation plan, listing files likely to
    change, data assumptions, and any schema/index/RPC changes that may
    be needed.

Do not stop after discovery if the implementation can safely proceed
without a database change. Continue with implementation after
documenting the plan. If a migration, index, RPC, RLS policy, or other
production database change is required, stop before applying it and
report the exact proposed change for approval.

### Phase B --- Implement

Implement the complete feature described above, following existing
project patterns. Keep changes focused on this feature and avoid
unrelated refactors.

### Phase C --- Verify

Run the relevant checks available in the repository, such as:

-   TypeScript (`tsc --noEmit` or the project's equivalent).
-   ESLint on changed files or the project lint command.
-   Existing unit/integration tests relevant to teacher APIs and
    pagination.
-   Build check if practical and safe.

Add or update tests for: - Admin authorization on list and mutation
endpoints. - Search by teacher name. - Search by school name. - Combined
search behavior, if supported. - State, status, and risk filters. -
Filter combinations. - Pagination boundaries and URL persistence. -
School lookup search and result limits. - Create and edit validation. -
School reassignment. - Delete confirmation at UI level and server-side
delete safeguards. - Errors and empty results.

Do not run tests that write to the production database. Do not create a
local database setup unless explicitly approved. If tests require a
database, identify that limitation and use safe mocks or existing test
infrastructure where possible.

### Phase D --- Report

At completion, provide:

1.  Summary of what was implemented.
2.  Exact list of files changed.
3.  API routes and query behavior added/modified.
4.  Search and filter semantics.
5.  How pagination and URL state work.
6.  How add/edit/delete are protected and validated.
7.  Any schema assumptions or gaps.
8.  Tests/checks run and their results.
9.  Any remaining manual QA steps.
10. Any proposed database changes that were not applied.

## 7. Safety and scope boundaries

These instructions are mandatory:

-   Do not deploy, commit, push, or merge.
-   Do not run SQL against the live production database.
-   Do not apply migrations, create indexes, alter tables, modify RPCs,
    or change RLS policies without explicit approval.
-   Do not modify production data while testing.
-   Do not use the production Supabase credentials for mutation tests.
-   Do not change unrelated features or files.
-   Preserve existing uncommitted Git changes. Never use a broad
    `git checkout`, reset, clean, or revert command that could discard
    unrelated work.
-   Do not set up a local database unless explicitly approved.
-   If a requirement cannot be implemented safely with the current
    schema, stop that part and explain the blocker rather than guessing.

## 8. Acceptance criteria

The feature is ready for review when:

-   [ ] Admin navigation contains Teachers under Schools.
-   [ ] Admin can view teachers across all schools on one page.
-   [ ] Each teacher row shows the associated school.
-   [ ] Search works by teacher name and school name.
-   [ ] State, active/inactive status, and risk filters work together.
-   [ ] Pagination includes First/Last, Previous/Next, ellipses, and URL
    persistence.
-   [ ] Add New creates a teacher and requires selecting a school
    through searchable school lookup.
-   [ ] Edit updates teacher details, status, and school assignment.
-   [ ] Delete requires confirmation and does not unintentionally remove
    related records.
-   [ ] All server operations enforce admin authorization and validate
    inputs.
-   [ ] The list and school lookup use bounded server-side queries.
-   [ ] TypeScript, lint, and relevant safe tests pass.
-   [ ] No production database changes, deployment, commit, or push
    occurred without approval.
