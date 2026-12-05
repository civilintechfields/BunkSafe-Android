# BunkSafe Android v7: updated files (V5 + V6 + V7)

Unzip this over your Android repo root, keeping the folders. Every path is relative to the repo root.

## V7 (new): choose the release version
- `VERSION` (new): base version used by every push to main. Edit it, for example `2.0`.
- `.github/workflows/android.yml`: "Run workflow" now has a Version box and an optional Release notes box.
  Version = base + build number, so `2.1` becomes `2.1.57`. The APK, tag and release title use it.
- `android/app/build.gradle`: versionName comes from the chosen version (versionCode is still the build number).
- `src/lib/nativeUpdate.ts`, `src/components/Settings.tsx`: Settings shows "BunkSafe version X".
- `ANDROID.md`: documents the above.

## V6: leave planner, holidays, timetable versions, events as OD, widget
Everything under src/, supabase/, and the native widget files in android/app/src/main/.
Run `supabase/migrations/004_versions_holidays_od.sql` in Supabase after 003.

## V5: dialog fix
`src/components/ui.tsx` (Modal rendered on the page body).

After copying: `npm install`, `npm run build`, `npx cap sync android` (CI does this on push).

## Build fix (v7b)
- `android/app/src/main/res/values/widget_resources.xml`: the widget description had an unescaped apostrophe ("Today's"),
  which Android's resource compiler rejects. Reworded to remove it.
- `.github/workflows/android.yml`: Gradle is now retried only for network errors (HTTP 429, timeouts, download failures).
  Real build errors fail immediately instead of waiting through 3 retries.
