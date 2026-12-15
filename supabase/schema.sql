-- BunkSafe: college attendance tracker (Supabase schema)

-- =====================================================================
-- College Attendance Manager: Supabase schema
-- Run the whole script once in: Supabase Dashboard > SQL Editor
-- Safe to re-run (idempotent): uses IF NOT EXISTS / DROP POLICY IF EXISTS.
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. ENUM TYPES
-- ---------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_type where typname = 'subject_category') then
    create type public.subject_category as enum ('theory', 'practical');
  end if;

  if not exists (select 1 from pg_type where typname = 'attendance_status') then
    create type public.attendance_status as enum ('present', 'absent', 'cancelled', 'od_pending');
  end if;
end
$$;


-- ---------------------------------------------------------------------
-- 2. SHARED HELPER: auto-maintain updated_at
-- ---------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;


-- ---------------------------------------------------------------------
-- 3. TABLES
-- ---------------------------------------------------------------------

-- 3.1 profiles (1:1 with auth.users)
-- active_semester_id FK is added AFTER `semesters` exists (circular reference).
create table if not exists public.profiles (
  id                  uuid primary key references auth.users (id) on delete cascade,
  active_semester_id  uuid,
  push_token          text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

-- 3.2 semesters
create table if not exists public.semesters (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  name         text not null check (char_length(trim(name)) > 0),
  is_archived  boolean not null default false,
  created_at   timestamptz not null default now()
);

-- Now close the loop: profiles.active_semester_id -> semesters.id
-- ON DELETE SET NULL so deleting a semester never blocks / breaks the profile.
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'profiles_active_semester_id_fkey'
  ) then
    alter table public.profiles
      add constraint profiles_active_semester_id_fkey
      foreign key (active_semester_id) references public.semesters (id) on delete set null;
  end if;
end
$$;

-- 3.3 subjects
create table if not exists public.subjects (
  id                   uuid primary key default gen_random_uuid(),
  semester_id          uuid not null references public.semesters (id) on delete cascade,
  name                 text not null check (char_length(trim(name)) > 0),
  category             public.subject_category not null default 'theory',
  min_attendance_pct   numeric(5,2) not null default 75 check (min_attendance_pct between 0 and 100),
  fos_buffer_pct       numeric(5,2) not null default 5  check (fos_buffer_pct between 0 and 100),
  slot_weight          smallint     not null default 1  check (slot_weight > 0),
  -- Lets child tables enforce "subject belongs to the same semester" via a composite FK.
  constraint subjects_id_semester_uniq unique (id, semester_id)
);

-- 3.4 timetable_slots
create table if not exists public.timetable_slots (
  id           uuid primary key default gen_random_uuid(),
  semester_id  uuid not null references public.semesters (id) on delete cascade,
  day_of_week  smallint not null check (day_of_week between 0 and 6),  -- 0 = Sunday ... 6 = Saturday
  start_time   time not null,
  subject_id   uuid not null,
  -- Composite FK: the subject MUST belong to the same semester as the slot.
  constraint timetable_slots_subject_fkey
    foreign key (subject_id, semester_id)
    references public.subjects (id, semester_id) on delete cascade,
  -- One subject per start time per day within a semester.
  constraint timetable_slots_unique_slot unique (semester_id, day_of_week, start_time)
);

-- 3.5 attendance_logs
-- No unique (subject_id, date) on purpose: a subject can have multiple
-- lectures/labs on the same day. Add one if your app logs once per day.
create table if not exists public.attendance_logs (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  subject_id   uuid not null references public.subjects (id) on delete cascade,
  date         date not null,
  status       public.attendance_status not null,
  is_override  boolean not null default false,
  notes        text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);


-- ---------------------------------------------------------------------
-- 4. INDEXES (FKs are not auto-indexed in Postgres; these also speed up RLS checks)
-- ---------------------------------------------------------------------
create index if not exists idx_semesters_user_id        on public.semesters (user_id);
create index if not exists idx_profiles_active_semester on public.profiles (active_semester_id);
create index if not exists idx_subjects_semester_id     on public.subjects (semester_id);
create index if not exists idx_slots_semester_day       on public.timetable_slots (semester_id, day_of_week);
create index if not exists idx_slots_subject_id         on public.timetable_slots (subject_id);
create index if not exists idx_logs_user_date           on public.attendance_logs (user_id, date desc);
create index if not exists idx_logs_subject_date        on public.attendance_logs (subject_id, date desc);


-- ---------------------------------------------------------------------
-- 5. updated_at TRIGGERS
-- ---------------------------------------------------------------------
drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

drop trigger if exists trg_attendance_logs_updated_at on public.attendance_logs;
create trigger trg_attendance_logs_updated_at
  before update on public.attendance_logs
  for each row execute function public.set_updated_at();


-- ---------------------------------------------------------------------
-- 6. AUTO-CREATE PROFILE ON SIGN-UP
-- SECURITY DEFINER so it can write to public.profiles regardless of RLS.
-- search_path is locked to '' to prevent search_path hijacking; all
-- objects are schema-qualified.
-- ---------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id)
  values (new.id)
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Backfill: create profiles for any users that signed up before this script ran.
insert into public.profiles (id)
select u.id from auth.users u
on conflict (id) do nothing;


-- ---------------------------------------------------------------------
-- 7. ROW LEVEL SECURITY
-- `(select auth.uid())` is wrapped in a subselect so Postgres evaluates it
-- once per query instead of once per row (recommended by Supabase).
-- ---------------------------------------------------------------------
alter table public.profiles         enable row level security;
alter table public.semesters        enable row level security;
alter table public.subjects         enable row level security;
alter table public.timetable_slots  enable row level security;
alter table public.attendance_logs  enable row level security;

-- Defense in depth: the anonymous (logged-out) role gets no table access at all.
revoke all on public.profiles, public.semesters, public.subjects,
              public.timetable_slots, public.attendance_logs
  from anon;

grant select, insert, update, delete
  on public.profiles, public.semesters, public.subjects,
     public.timetable_slots, public.attendance_logs
  to authenticated;

-- 7.1 profiles ---------------------------------------------------------
drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own" on public.profiles
  for select to authenticated
  using (id = (select auth.uid()));

drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own" on public.profiles
  for insert to authenticated
  with check (id = (select auth.uid()));

-- Users may only point active_semester_id at a semester they own.
drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own" on public.profiles
  for update to authenticated
  using (id = (select auth.uid()))
  with check (
    id = (select auth.uid())
    and (
      active_semester_id is null
      or exists (
        select 1 from public.semesters s
        where s.id = active_semester_id
          and s.user_id = (select auth.uid())
      )
    )
  );

drop policy if exists "profiles_delete_own" on public.profiles;
create policy "profiles_delete_own" on public.profiles
  for delete to authenticated
  using (id = (select auth.uid()));

-- 7.2 semesters --------------------------------------------------------
drop policy if exists "semesters_select_own" on public.semesters;
create policy "semesters_select_own" on public.semesters
  for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "semesters_insert_own" on public.semesters;
create policy "semesters_insert_own" on public.semesters
  for insert to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists "semesters_update_own" on public.semesters;
create policy "semesters_update_own" on public.semesters
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists "semesters_delete_own" on public.semesters;
create policy "semesters_delete_own" on public.semesters
  for delete to authenticated
  using (user_id = (select auth.uid()));

-- 7.3 subjects (ownership inherited through the parent semester) --------
drop policy if exists "subjects_all_own" on public.subjects;
create policy "subjects_all_own" on public.subjects
  for all to authenticated
  using (
    exists (
      select 1 from public.semesters s
      where s.id = subjects.semester_id
        and s.user_id = (select auth.uid())
    )
  )
  with check (
    exists (
      select 1 from public.semesters s
      where s.id = subjects.semester_id
        and s.user_id = (select auth.uid())
    )
  );

-- 7.4 timetable_slots (ownership inherited through the parent semester) -
drop policy if exists "timetable_slots_all_own" on public.timetable_slots;
create policy "timetable_slots_all_own" on public.timetable_slots
  for all to authenticated
  using (
    exists (
      select 1 from public.semesters s
      where s.id = timetable_slots.semester_id
        and s.user_id = (select auth.uid())
    )
  )
  with check (
    exists (
      select 1 from public.semesters s
      where s.id = timetable_slots.semester_id
        and s.user_id = (select auth.uid())
    )
  );

-- 7.5 attendance_logs ---------------------------------------------------
-- Row must belong to the caller AND reference a subject the caller owns
-- (prevents logging attendance against someone else's subject).
drop policy if exists "attendance_logs_all_own" on public.attendance_logs;
create policy "attendance_logs_all_own" on public.attendance_logs
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1
      from public.subjects sub
      join public.semesters s on s.id = sub.semester_id
      where sub.id = attendance_logs.subject_id
        and s.user_id = (select auth.uid())
    )
  );

-- ---------------------------------------------------------------------
-- 8. DAY RULES (same SQL as supabase/migrations/002_day_rules.sql)
-- ---------------------------------------------------------------------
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

-- ---------------------------------------------------------------------
-- 9. REPLACE-A-CLASS + CUSTOM EVENTS (same SQL as supabase/migrations/003_replace_and_events.sql)
-- ---------------------------------------------------------------------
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

-- ---------------------------------------------------------------------
-- 10. TIMETABLE VERSIONS + HOLIDAY RANGES + OD EVENTS (same SQL as migrations/004_versions_holidays_od.sql)
-- ---------------------------------------------------------------------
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

-- ---------------------------------------------------------------------
-- Delete my account (migration 005)
-- ---------------------------------------------------------------------
create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Not signed in' using errcode = '28000';
  end if;
  delete from auth.users where id = uid;
end;
$$;

revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- ---------------------------------------------------------------------
-- Exclude a subject from the total (migration 006)
-- ---------------------------------------------------------------------
alter table public.subjects
  add column if not exists exclude_from_total boolean not null default false;

-- ---------------------------------------------------------------------
-- Fix totals to match the university (migration 007)
-- ---------------------------------------------------------------------
alter table public.subjects
  add column if not exists adj_conducted numeric(8,2) not null default 0,
  add column if not exists adj_attended  numeric(8,2) not null default 0;

-- =====================================================================
-- Done. Verify in: Table Editor (RLS badge on each table) and
-- Authentication > Policies.
-- =====================================================================
