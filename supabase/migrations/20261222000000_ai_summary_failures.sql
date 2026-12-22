-- AI summary failure tracking (Admin Reports "AI Summary Error" + Retry).
--
-- NOT APPLIED ANYWHERE. Apply to a disposable database first, then Production
-- only when approved. Safe to re-run (IF NOT EXISTS); additive; no data is
-- changed or backfilled; no existing column, trigger, function or policy is
-- touched.
--
-- Why it is needed: the AI summaries run after the approval response. If one
-- fails, nothing persisted that fact (it was only a log line), so the admin
-- could not see it after a page refresh or server restart. A NULL column means
-- "no failure recorded"; a text value is the short, admin-readable reason the
-- latest attempt failed. Both are cleared when a retry succeeds.
--
-- Deploy order: apply this BEFORE deploying the code that writes the columns.
-- (The code degrades safely if the columns are missing: failures are only
-- logged and the button cannot appear.)

alter table public.reports
  add column if not exists ai_summary_school_error text,
  add column if not exists ai_summary_teacher_error text,
  add column if not exists ai_summary_failed_at timestamptz;

comment on column public.reports.ai_summary_school_error is
  'Readable reason the latest school AI summary attempt for this report failed; NULL = no failure.';
comment on column public.reports.ai_summary_teacher_error is
  'Readable reason the latest teacher AI summary attempt for this report failed; NULL = no failure.';
comment on column public.reports.ai_summary_failed_at is
  'When a summary failure was last recorded; NULL when none is outstanding.';
