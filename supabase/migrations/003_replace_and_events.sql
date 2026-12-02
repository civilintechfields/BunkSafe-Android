-- =====================================================================
-- BunkSafe migration 003: "replace a class" + "custom events"
--
-- Run once in the Supabase SQL editor (safe to re-run).
--
--  1. attendance_logs.slot_id
--       Remembers WHICH timetable slot a log belongs to. This is what lets a substitute subject
--       take the place of the original in its slot, instead of cancelling the original and adding
--       the substitute as an "extra" class.
--  2. custom_events
--       Industrial visit, sports, free session, break, seminar... things that are not a subject.
--       You record whether you were present, but they never touch any subject's percentage.
-- =====================================================================

-- 1. slot link on attendance logs ---------------------------------------
alter table public.attendance_logs
  add column if not exists slot_id uuid references public.timetable_slots (id) on delete set null;

create index if not exists idx_logs_slot_id
  on public.attendance_logs (slot_id) where slot_id is not null;

-- 2. custom events -------------------------------------------------------
create table if not exists public.custom_events (
  id           uuid primary key default gen_random_uuid(),
  semester_id  uuid not null references public.semesters (id) on delete cascade,
  date         date not null,
  title        text not null check (char_length(trim(title)) > 0 and char_length(title) <= 120),
  kind         text not null default 'other'
                 check (kind in ('visit', 'sports', 'free', 'break', 'seminar', 'other')),
  status       text not null default 'present' check (status in ('present', 'absent')),
  -- The timetable slot this event took over (null = an extra item on the day).
  slot_id      uuid references public.timetable_slots (id) on delete set null,
  start_time   time,
  notes        text,
  created_at   timestamptz not null default now()
);

create index if not exists idx_events_semester_date on public.custom_events (semester_id, date);
create index if not exists idx_events_slot_id       on public.custom_events (slot_id) where slot_id is not null;

alter table public.custom_events enable row level security;

revoke all on public.custom_events from anon;
grant select, insert, update, delete on public.custom_events to authenticated;

drop policy if exists "custom_events_all_own" on public.custom_events;
create policy "custom_events_all_own" on public.custom_events
  for all to authenticated
  using (exists (select 1 from public.semesters s
                 where s.id = custom_events.semester_id and s.user_id = (select auth.uid())))
  with check (exists (select 1 from public.semesters s
                      where s.id = custom_events.semester_id and s.user_id = (select auth.uid())));
