# BunkSafe Android app (built by GitHub)

The same React app, wrapped with Capacitor. GitHub Actions builds a signed APK on every push to `main`
and publishes it under **Releases**. Reminders are scheduled with Android itself, so they fire with the app closed.

## One-time setup (about 10 minutes)

1. **Push this folder to GitHub** as the repo root (the `.github` folder must be at the top level).
   The repo must be **public**: the app checks the Releases API for updates and downloads the APK without logging in.
   (Your Supabase anon key is already public inside any web app, so this is no extra exposure. Never commit `.env` or a `.jks` file.)
2. **Create the signing key** (needs Java's `keytool`; installed with any JDK):
   `./scripts/make-keystore.sh`
   It prints four values. Back up `release.jks` privately. If you lose it, nobody can update the app and everyone must reinstall.
3. **Add repository secrets** (Settings > Secrets and variables > Actions):

   | Secret | Value |
   |---|---|
   | `KEYSTORE_BASE64`, `KEYSTORE_PASSWORD`, `KEY_PASSWORD`, `KEY_ALIAS` | printed by the script |
   | `VITE_SUPABASE_URL` | your Supabase project URL |
   | `VITE_SUPABASE_ANON_KEY` | your Supabase anon/publishable key |

4. **Push to `main`** (or Actions > Build Android APK > Run workflow). After ~5 minutes the APK appears in **Releases**.

## Installing and updating
- Open the latest release on your phone, download `BunkSafe-1.0.N.apk`, tap it, and allow "Install unknown apps" for your browser once.
- Every later push builds `N+1`. Open the installed app: a banner says "A new version of SafeBunk is available!". **Update Now** opens the download; tapping the APK updates in place and keeps your login.
- Android never allows silent self-updates for apps outside the Play Store, so that one tap on the downloaded file is unavoidable.

## Offline mode
- All data is cached on the device (IndexedDB), so the app opens and works fully with no network.
- Changes made offline (attendance, subjects, timetable, day rules, import, new semester) are queued and
  uploaded in order as soon as the network returns, then the app refreshes from the server.
- The header shows an **Offline** / **Syncing** / **N waiting** badge; Settings has a **Sync now** button.
- You must open the app online once after logging in so the first copy of your data can be downloaded.
- Photo timetable import (OCR) still needs internet the first time because it downloads language data.
- Last write wins: if you edit the same thing on two devices while offline, the later upload overwrites.

## Export, backup and class reminders
- **Settings > Export & backup**: PDF report, CSV of every record, timetable as an `.ics` calendar file, and a JSON backup you can restore.
  On the phone these open the system share sheet (save to Drive/Files, or send). Restore replaces the current semester's contents.
- **Register > Plan leave**: shows what each subject's percentage becomes if you miss chosen days, and how long you can stay away safely.
- **Settings > Notifications > Class reminders**: a notification before each class with Present / Absent / Cancelled buttons.
  Android opens BunkSafe briefly when you tap a button to save the answer. Planned 7 days ahead; re-planned whenever the app opens or data changes.
- New native plugins (`@capacitor/filesystem`, `@capacitor/share`): run `npm install`; CI already runs `npx cap sync android`.

## Notes
- **Notifications:** daily reminder at 8:00 PM (editable) only on days with classes and unmarked attendance; low-attendance alerts at 8:00 AM.
  They are planned 14 days ahead and re-planned every time the app opens or attendance changes, so open the app at least every couple of weeks.
- The app declares `USE_EXACT_ALARM` so reminders are on time in battery-saver mode. This is fine for sideloading but Google Play would reject it.
- Some phones (Xiaomi, Oppo, Vivo, Realme, OnePlus) kill background apps. If reminders are late, set BunkSafe to "No restrictions" under Battery.
- Build locally: `npm run android:sync && npm run android:open` (Android Studio).
- The website (`safebunk.myhosting.id`) and its PWA update banner keep working as before; the Android build skips the service worker.
