# Milestone 1 --- Task 2.1: Easier List Navigation

## Purpose

Implement faster, more usable navigation for the following existing
areas of the Guest Teacher Review (GTR) website:

1.  **School Roster**
2.  **Reports list**
3.  **Teachers tab on each School Detail page**

The current lists use fixed page sizes (10 rows per page, or 5 rows on a
school's Teachers tab) and limited pagination controls. Users must be
able to move quickly through large result sets, jump directly to a page,
choose how many rows to display, understand their current position, and
retain their place and filters when returning from a school detail page.

The implementation must also address database/query performance so that
searching and navigating to distant pages remain responsive with
production-scale data (the School Roster has approximately **131,329
schools**).

------------------------------------------------------------------------

## 1. Mandatory first step: inspect before changing code

Before making any changes:

1.  Inspect the repository structure, framework, routing, data-fetching
    patterns, pagination components, API endpoints, database schema,
    indexes, and existing tests.
2.  Locate the exact implementations for:
    -   School Roster
    -   Reports list
    -   School Detail page's Teachers tab
3.  Trace how each list currently:
    -   Retrieves records and total counts
    -   Applies search, filters, and sorting
    -   Calculates page count and offsets
    -   Navigates to a school detail page and returns to the list
4.  Identify whether pagination is client-side or server-side for each
    list.
5.  Identify any shared components or utilities that can be safely
    reused.
6.  Check the current database indexes and query plans for the relevant
    list queries.
7.  Record a concise summary of findings and the intended implementation
    approach before editing files.

**Do not assume that all three lists use the same implementation.**
Follow the existing application architecture and avoid unnecessary
refactoring.

------------------------------------------------------------------------

## 2. Functional requirements

Apply the requirements below to all three list areas unless a
requirement is specifically limited to the Teachers tab.

### 2.1 First and Last navigation

Add **First** and **Last** controls to the pagination interface.

-   **First** takes the user to page 1.
-   **Last** takes the user to the final available page.
-   First is disabled when already on page 1.
-   Last is disabled when already on the final page or when there are no
    results.
-   Keep the existing Previous and Next controls.
-   Disable Previous on page 1 and Next on the final page.
-   Controls must not trigger invalid or out-of-range requests.

### 2.2 Dynamic page numbers and ellipses

Replace the current limited/fixed page-number display with a page-number
window around the current page.

Example for a large list:

`1 … 48 49 50 51 52 … 13,133`

Expected behavior:

-   Always show page 1 and the final page when there is more than one
    page.
-   Show a compact group of page numbers around the current page.
-   Display `…` where page-number ranges have been omitted.
-   Do not show an ellipsis when the omitted range is only one page;
    show that page number instead.
-   Avoid duplicate page numbers.
-   Handle the first few pages, last few pages, and lists with only a
    small number of pages cleanly.
-   The current page must be visually identifiable and accessible.
-   Page-number controls must navigate to the selected page.

The exact window size may follow an existing design-system convention,
but it must produce the example behavior above and remain compact on
smaller screens.

### 2.3 Go to page

Add a **Go to page** input.

-   The user can enter a page number and submit it to navigate directly
    to that page.
-   Accept positive whole numbers only.
-   Reject blank, decimal, negative, non-numeric, and otherwise invalid
    values.
-   If the entered page is greater than the final page, handle it
    safely. Prefer showing a clear validation message or clamping to the
    final page, consistent with existing UI conventions.
-   Do not issue a request for invalid input.
-   Support keyboard submission (Enter).
-   Keep the input accessible with a clear label.
-   For an empty result set, the input/navigation must not allow a page
    jump.

### 2.4 Rows per page

Add a page-size selector with these exact options:

-   10
-   25
-   50
-   100

Behavior:

-   The selected value controls the number of rows requested/displayed
    per page.
-   Preserve the current page when changing page size only if that page
    remains valid and the UX remains logical; otherwise reset to page 1.
    Use one consistent behavior across the three lists.
-   Recalculate the total page count after a page-size change.
-   Keep the selected page size while navigating within the same list.
-   The current page-size selection should be visible to the user.
-   Do not fetch all records and paginate them in the browser for large
    datasets. Use the existing server-side/data-layer pattern.

The initial/default page size should preserve current behavior unless
the existing application has an established user preference or default
that should be retained: - School Roster: 10 - Reports: 10 - Teachers
tab: 5 is the current behavior, but the new selector options are 10, 25,
50, and 100. Use **10 as the new default** for the Teachers tab unless
the existing product behavior or client-approved design specifies
otherwise. Document this choice in the implementation summary.

### 2.5 Current position indicator

Show a position summary near the pagination controls, using this format:

`Showing 491–500 of 131,329`

Requirements:

-   Calculate the first and last displayed row correctly for the current
    page and page size.
-   Format large numbers with thousands separators, following the
    application's locale/formatting conventions.
-   For an empty result set, show an appropriate message such as
    `Showing 0 of 0` rather than invalid ranges.
-   The total must reflect the active search and filters, not the
    unfiltered database total.
-   The position summary must update when the page, page size, search
    term, or filters change.

### 2.6 Preserve list page and filters when returning from a school

When a user opens a school from the School Roster and then returns to
the roster, restore the previous list state.

Preserve at least:

-   Current page
-   Rows per page
-   Active search term, if present
-   Active filters
-   Sort order, if the roster currently supports sorting

Implementation guidance:

-   Prefer a durable approach consistent with the existing router, such
    as URL query parameters or the application's established
    navigation-state mechanism.
-   Browser Back should restore the previous roster state.
-   If a user opens a school and uses the application's own Back to
    School Roster link/button, it should also restore the state.
-   Refreshing the roster while its state is represented in the URL
    should retain that state.
-   Directly opening a school detail URL without prior roster navigation
    must continue to work normally.
-   Do not rely only on transient component state if it is lost during
    route navigation or refresh.
-   Avoid creating broken or unsafe return URLs. Validate/normalize any
    state restored from query parameters.

### 2.7 Teacher search on each School Detail page

Add a search input to the **Teachers tab** on every School Detail page.

-   Users can type a teacher's name to find matching teachers for the
    currently selected school.
-   Search must be scoped to the current school; it must not return
    teachers from other schools.
-   Support partial-name matching, subject to the application's existing
    search conventions.
-   Search should be case-insensitive where supported by the current
    database/search implementation.
-   Search must work together with pagination and page-size selection.
-   When the search term changes, reset to page 1.
-   The position summary and total page count must reflect the matching
    teachers only.
-   Provide a clear way to remove the search term and return to the full
    teacher list.
-   Show a suitable empty state when no teachers match.
-   Preserve the search term and other Teachers-tab list state when
    navigating within the school detail page, where practical and
    consistent with existing routing.
-   Avoid sending a database request on every keystroke if the current
    application uses debouncing or another established pattern. If
    adding debounce, cancel/ignore stale requests so older responses
    cannot overwrite newer search results.

------------------------------------------------------------------------

## 3. Backend and database performance requirements

The School Roster may contain approximately **131,329 schools**, so the
implementation must not depend on loading the entire dataset into
application memory or the browser.

1.  Keep pagination server-side/database-side for large lists.
2.  Use database queries that retrieve only the requested page of
    records.
3.  Ensure total counts are calculated using the active search and
    filters.
4.  Inspect the query plans for the relevant list queries before and
    after changes, where the database supports it.
5.  Review existing indexes for columns used by:
    -   Search
    -   Filters
    -   Sorting
    -   School-to-teacher relationships
    -   Report list filtering/sorting
6.  Add or adjust indexes only where justified by the actual query
    patterns and schema.
7.  Avoid adding redundant indexes or changing unrelated schema.
8.  Avoid N+1 queries when loading list rows and related display data.
9.  Use stable ordering for pagination. Include a unique tie-breaker
    (such as the record ID) when sorting by a non-unique field so
    records do not unpredictably move between pages.
10. Keep count queries and page queries consistent with the same
    filters.
11. Handle large offsets safely. If offset-based pagination is retained,
    measure/inspect its performance for distant pages. If a different
    strategy is necessary, ensure it still supports direct page-number
    jumps and the required First/Last behavior.
12. Do not introduce caching unless the existing architecture already
    uses it or there is a clear, safe invalidation strategy.

**Important:** The requirement explicitly includes jumping to distant
page numbers. Do not replace page-number navigation with
cursor-only/infinite-scroll navigation that cannot jump to a requested
page.

------------------------------------------------------------------------

## 4. UI and accessibility expectations

-   Follow the existing GTR design system, styling, spacing, typography,
    and responsive behavior.
-   Reuse existing pagination, form, input, and select components where
    appropriate.
-   Keep the controls compact and understandable on desktop and mobile.
-   Provide visible focus states and keyboard accessibility.
-   Use semantic buttons/inputs and accessible labels.
-   Clearly distinguish the active page.
-   Disabled controls must look and behave disabled.
-   Do not introduce a new visual design system or redesign the
    surrounding pages.

------------------------------------------------------------------------

## 5. Validation and edge cases

Test all three list areas with the following cases:

1.  Empty result set.
2.  Exactly one page of results.
3.  Two pages of results.
4.  A small number of pages where ellipses are unnecessary.
5.  A large number of pages.
6.  Current page at the beginning of the list.
7.  Current page in the middle of the list.
8.  Current page at the end of the list.
9.  First and Last controls.
10. Direct page jump to page 1, a middle page, and the final page.
11. Invalid page input and a page number beyond the final page.
12. Each page-size option: 10, 25, 50, and 100.
13. Search/filter changes while on a later page.
14. No matching teacher search results.
15. Teacher search with partial names and different letter casing.
16. Opening a school from a later School Roster page and returning using
    both browser Back and the in-app return link.
17. Refreshing a roster URL with page, page size, and filters in its
    query parameters, if URL state is used.
18. Stable pagination when multiple records have the same sort value.
19. Responsive layout and keyboard-only operation.

### Performance validation

-   Test with the available development/test dataset.
-   Where possible, use a representative dataset or a safe local test
    fixture large enough to assess the School Roster at approximately
    131,329 records.
-   Do not create or modify production data for performance testing.
-   Record query timings or other available performance evidence for:
    -   First page
    -   A middle/distant page
    -   Last page
    -   Teacher search within a school
    -   Reports list with its common filters
-   Do not claim production-scale performance has been verified unless
    it has actually been tested with representative data.

------------------------------------------------------------------------

## 6. Scope boundaries and safety rules

-   Work only on **Milestone 1 --- Task 2.1: Easier List Navigation**.
-   Do not implement unrelated features or redesign other pages.
-   Do not change business rules for schools, teachers, reports,
    ratings, approvals, or user permissions.
-   Do not delete, merge, migrate, or bulk-update existing business
    data.
-   Do not modify production data or make production
    deployment/configuration changes.
-   Do not run destructive database commands or reset databases.
-   Do not use production credentials or make live
    Shopify/hosting/service changes.
-   Do not commit, push, or deploy changes unless explicitly requested
    by the user.
-   Preserve existing functionality and styling outside the required
    changes.
-   If a database migration or index change is necessary, explain why
    and ensure it is safe and reversible before applying it in the local
    development environment.
-   If the implementation requires a decision not specified here,
    inspect existing conventions first. If the decision could affect
    user-visible behavior or data integrity, stop and report the
    question rather than guessing.

------------------------------------------------------------------------

## 7. Suggested implementation sequence

1.  **Audit:** map the three list implementations and their existing
    behavior.
2.  **Plan:** identify shared components/utilities and required backend
    changes.
3.  **Pagination logic:** implement/test page-window generation,
    ellipses, boundaries, and validation.
4.  **Backend queries:** implement efficient server-side page retrieval,
    filtered counts, stable sorting, and justified indexes.
5.  **School Roster:** add the navigation controls, page-size selector,
    position summary, and state persistence.
6.  **Reports list:** apply the same behavior while preserving its
    existing filters and workflows.
7.  **School Teachers tab:** add the controls and school-scoped
    teacher-name search.
8.  **Return navigation:** verify that roster state is restored after
    opening a school and returning.
9.  **Regression checks:** run relevant automated tests, lint/type
    checks, and manual validation.
10. **Report:** summarize files changed, behavior implemented, tests
    run, performance findings, migrations/indexes, and any remaining
    limitations.

Do not force all three pages into a shared abstraction if their existing
architectures differ substantially. Reuse components where it reduces
duplication without making the implementation harder to maintain.

------------------------------------------------------------------------

## 8. Acceptance criteria

This task is complete only when:

-   [ ] School Roster has First, Previous, dynamic page numbers with
    ellipses, Next, and Last.
-   [ ] Reports list has the same navigation controls.
-   [ ] Each school's Teachers tab has the same navigation controls.
-   [ ] All three lists provide a Go to page input.
-   [ ] All three lists provide page sizes 10, 25, 50, and 100.
-   [ ] All three lists show an accurate `Showing X–Y of Z` position
    summary.
-   [ ] The page-number window works correctly at the start, middle, and
    end of large result sets.
-   [ ] School Roster page, page size, search, filters, and sort state
    are restored when returning from a school.
-   [ ] Teachers tab includes a teacher-name search scoped to the
    current school.
-   [ ] Search and filters work correctly with pagination and page-size
    changes.
-   [ ] Backend queries retrieve only the required page and use
    appropriate filtering/counting.
-   [ ] Query performance has been inspected for distant pages and
    relevant searches.
-   [ ] Existing report, school, and teacher workflows continue to work.
-   [ ] Relevant tests and regression checks pass, or failures are
    documented.
-   [ ] No production data, production configuration, or live deployment
    was changed.

------------------------------------------------------------------------

## 9. Required completion report from Claude Code

At the end, provide:

1.  **Audit findings:** how each of the three lists worked before the
    change.
2.  **Implementation summary:** what changed in the frontend, backend,
    and database.
3.  **Files changed:** list each file and its purpose.
4.  **Pagination behavior:** explain the page-window/ellipsis logic and
    invalid page handling.
5.  **State preservation:** explain how roster page, filters, search,
    page size, and sorting are restored.
6.  **Teacher search:** explain how the search is scoped to the selected
    school.
7.  **Performance:** report query plans/timings or other evidence
    available, including the dataset size used.
8.  **Database changes:** list any migrations or indexes and why they
    were needed. State clearly if none were required.
9.  **Tests:** list commands run and their results, plus manual
    scenarios checked.
10. **Outstanding items:** identify any decisions, limitations, or
    follow-up work.

Do not state that a requirement is complete unless it has been
implemented and verified.
