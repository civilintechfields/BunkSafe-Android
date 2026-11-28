-- =====================================================================
-- BunkSafe migration 002: "this day follows another weekday's timetable"
--
-- Run once in the Supabase SQL editor (safe to re-run).
--   weekday_rules  : recurring, e.g. "every Saturday follows Monday"
--   date_overrides : one-off,    e.g. "2026-11-28 follows Friday"
-- A date override beats a weekday rule. Both are removed with their semester.
-- =====================================================================

create table if not exists public.weekday_rules (
  id           uuid primary key default gen_random_uuid(),
  semester_id  uuid not null references public.semesters (id) on delete cascade,
  day_of_week  smallint not null check (day_of_week between 0 and 6),  -- 0 = Sunday ... 6 = Saturday
  follows_dow  smallint not null check (follows_dow between 0 and 6),
  constraint weekday_rules_unique   unique (semester_id, day_of_week),
  constraint weekday_rules_not_self check (day_of_week <> follows_dow)
);

create table if not exists public.date_overrides (
  id           uuid primary key default gen_random_uuid(),
  semester_id  uuid not null references public.semesters (id) on delete cascade,
  on_date      date not null,
  -- May equal the date's own weekday: that means "regular timetable today" (cancels a weekday rule).
  follows_dow  smallint not null check (follows_dow between 0 and 6),
  constraint date_overrides_unique unique (semester_id, on_date)
);

alter table public.weekday_rules  enable row level security;
alter table public.date_overrides enable row level security;

drop policy if exists "weekday_rules_all_own" on public.weekday_rules;
create policy "weekday_rules_all_own" on public.weekday_rules
  for all to authenticated
  using (exists (select 1 from public.semesters s
                 where s.id = weekday_rules.semester_id and s.user_id = (select auth.uid())))
  with check (exists (select 1 from public.semesters s
                      where s.id = weekday_rules.semester_id and s.user_id = (select auth.uid())));

drop policy if exists "date_overrides_all_own" on public.date_overrides;
create policy "date_overrides_all_own" on public.date_overrides
  for all to authenticated
  using (exists (select 1 from public.semesters s
                 where s.id = date_overrides.semester_id and s.user_id = (select auth.uid())))
  with check (exists (select 1 from public.semesters s
                      where s.id = date_overrides.semester_id and s.user_id = (select auth.uid())));
