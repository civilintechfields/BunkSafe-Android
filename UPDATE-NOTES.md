# BunkSafe v8: delete account (only files changed since v7)

Unzip over your repo root, keeping the folders.

- supabase/migrations/005_delete_account.sql (new): run it in the Supabase SQL editor, after 004.
  It adds delete_my_account(), which deletes the signed-in user and, by cascade, all their data.
- supabase/schema.sql: same function added for fresh installs.
- src/components/Settings.tsx: Danger zone > Delete my account (type DELETE to confirm).
- src/hooks/useAttendance.ts: new deleteAccount (also clears this device's offline copy and queued changes).
- ANDROID.md: lists migration 005.
