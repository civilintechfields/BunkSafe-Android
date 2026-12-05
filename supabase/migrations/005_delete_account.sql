-- =====================================================================
-- BunkSafe migration 005: let a signed-in user delete their own account and ALL of its data
--
-- Run once in the Supabase SQL editor, AFTER 004 (safe to re-run).
--
-- Every table (profiles, semesters, subjects, timetable_slots, attendance_logs, weekday_rules,
-- date_overrides, custom_events, holidays) hangs off auth.users with "on delete cascade", so removing
-- the auth user removes everything, including archived semesters. The function only ever deletes
-- the CALLER (auth.uid()); it takes no arguments, so nobody can delete someone else.
-- =====================================================================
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
