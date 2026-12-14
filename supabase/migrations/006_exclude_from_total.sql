-- =====================================================================
-- BunkSafe migration 006: exclude a subject from the total attendance
--
-- Run once in the Supabase SQL editor, AFTER 005 (safe to re-run).
--
-- A subject with exclude_from_total = true (mentoring, self learning, library...) is still tracked on its own
-- (its own percentage and card), but it is left out of the Combined / Theory / Practical totals and the overall figure.
-- =====================================================================
alter table public.subjects
  add column if not exists exclude_from_total boolean not null default false;
