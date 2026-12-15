-- =====================================================================
-- BunkSafe migration 007: fix a subject's totals to match the university table
--
-- Run once in the Supabase SQL editor, AFTER 006 (safe to re-run).
--
-- adj_conducted / adj_attended are corrections added ON TOP of the daily marks: a class the university
-- counted that you never logged (+1 / +1), an extra class you missed (+1 / 0), or a class to remove (-1).
-- Your daily marks are never changed, so later marks keep working; the correction just offsets them.
-- =====================================================================
alter table public.subjects
  add column if not exists adj_conducted numeric(8,2) not null default 0,
  add column if not exists adj_attended  numeric(8,2) not null default 0;
