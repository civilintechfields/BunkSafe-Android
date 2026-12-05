-- =====================================================================
-- BunkSafe migration 004: timetable versions, holiday ranges, events that count as OD
--
-- Run once in the Supabase SQL editor, AFTER 003 (safe to re-run).
--
--  1. timetable_slots.effective_from / effective_to
--       A timetable can change mid-semester without rewriting the past. A slot only applies on
--       dates inside its range; editing "from 1 Dec" ends the old slot on 30 Nov and adds a new one.
--  2. custom_events.slot_ids / counts_as_od
--       An event can take over SEVERAL slots (a whole-day industrial visit), and can count as OD
--       for the subjects of those slots.
--  3. holidays
--       Date-range holidays (exam week, vacation). No attendance rows are created.
-- =====================================================================

-- 1. timetable versions -------------------------------------------------
alter table public.timetable_slots
  add column if not exists effective_from date,
  add column if not exists effective_to   date;

-- The old rule "one subject per day and start time" must now allow one per timetable VERSION.
alter table public.timetable_slots drop constraint if exists timetable_slots_unique_slot;
create unique index if not exists timetable_slots_unique_version
  on public.timetable_slots (semester_id, day_of_week, start_time, coalesce(effective_from, date '0001-01-01'));

alter table public.timetable_slots drop constraint if exists timetable_slots_effective_range;
alter table public.timetable_slots add constraint timetable_slots_effective_range
  check (effective_from is null or effective_to is null or effective_to >= effective_from);

-- 2. events: several slots + OD ----------------------------------------
alter table public.custom_events
  add column if not exists slot_ids     uuid[]  not null default '{}',
  add column if not exists counts_as_od boolean not null default false;

-- events made before this migration only have the single slot_id
update public.custom_events set slot_ids = array[slot_id]
  where slot_id is not null and slot_ids = '{}';

-- 3. holidays -----------------------------------------------------------
create table if not exists public.holidays (
  id          uuid primary key default gen_random_uuid(),
  semester_id uuid not null references public.semesters (id) on delete cascade,
  start_date  date not null,
  end_date    date not null,
  label       text not null default '' check (char_length(label) <= 80),
  created_at  timestamptz not null default now(),
  constraint holidays_range check (end_date >= start_date)
);
create index if not exists idx_holidays_semester on public.holidays (semester_id, start_date);

alter table public.holidays enable row level security;

revoke all on public.holidays from anon;
grant select, insert, update, delete on public.holidays to authenticated;

drop policy if exists "holidays_all_own" on public.holidays;
create policy "holidays_all_own" on public.holidays
  for all to authenticated
  using (exists (select 1 from public.semesters s
                 where s.id = holidays.semester_id and s.user_id = (select auth.uid())))
  with check (exists (select 1 from public.semesters s
                      where s.id = holidays.semester_id and s.user_id = (select auth.uid())));
