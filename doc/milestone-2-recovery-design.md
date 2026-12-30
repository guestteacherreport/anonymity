# Milestone 2: undoing a wrong rollover (design only)

**Not built. Nothing here runs.** Until it is, a wrong rollover can only be undone by restoring
the backup taken just before it, which loses everything written since.

## What is already prevented
- Skipping a year: only the next year can be rolled into.
- A stale or repeated request: refused inside the same transaction.
- A year added by mistake and never used: it can be removed.

## Proposed `revert_school_year_rollover()`
One transaction, same lock as the rollover. Allowed only when all of these hold:
1. It is the latest rollover (never the initial set-up).
2. No review dated in the new year has been counted.
3. No teacher has been added, moved or corrected since `performed_at`. Every new-year
   teacher-school record is open and matches the previous year's.
4. The admin types the year, gives a reason and confirms a fresh backup.

It would:
1. Copy the new year's teacher-school records and the rollover record into an audit table.
2. Remove those teacher-school records.
3. Make the previous year current again.
4. Mark the rollover record reverted (the "one rollover per year" rule then has to ignore
   reverted records).

It would keep all reports, teachers, schools, statistics and the year itself.

If any condition fails: refuse, and fix forward or restore the backup.

## Before building
- Client decision on whether this is wanted, and for how long after a rollover.
- Tests that compare every table before rollover and after revert.
- A rehearsal on a copy of the database.

## Initial set-up
No revert is proposed. A wrong first year means restoring the backup.
