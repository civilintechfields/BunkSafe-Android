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

## Choosing the release version

The version is `<base>.<build number>`, for example `2.1.57`. You choose the base:

- **One-off:** Actions > Build Android APK > Run workflow, then type a version such as `2.0` or `2.1` (and optional release notes).
- **For every push:** edit the `VERSION` file in the repo root (it contains `1.0` by default). Pushes to `main` use it.

The build number is added automatically and always increases, even when you change the base (say from `1.0` to `2.0`),
so installed apps still see the new release as an update. Settings shows the installed version at the bottom of the Account card.
Valid bases are one to three numbers separated by dots (`2`, `2.1`, `2.1.3`). Anything else stops the build with a clear error.

## Installing and updating
- Open the latest release on your phone, download `BunkSafe-<version>.apk`, tap it, and allow "Install unknown apps" for your browser once.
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

## Home-screen widget

Long-press the home screen, choose **Widgets**, then **BunkSafe: today**. It lists today's classes (up to 5)
with **P** (present) and **A** (absent) buttons and your overall percentage.

- The app gives the widget a small snapshot of today every time your data changes, so it works with the app closed.
- A tap updates the widget immediately and is queued. The app saves the mark the next time you open it or bring it
  back to the screen (only the app can write to the database and the offline store).
- Only classes in a timetable slot appear, because those are the ones a tap can identify. Extra classes and events are
  marked inside the app. On a holiday the widget says so and shows nothing to mark.
- After midnight the widget asks you to open the app until it has today's classes.

The native code is `android/app/src/main/java/io/github/civilintechfields/bunksafe/`: `BunkWidgetProvider.java` (drawing and taps),
`BunkWidgetPlugin.java` (the bridge to the web app) and the `widget_*` files under `res/`.

## Database migrations

Run these once in the Supabase SQL editor, in order. The app keeps working before you do, and tells you which
feature is waiting for which file.

1. `supabase/migrations/003_replace_and_events.sql`: replacing a class inside its slot, and custom events.
2. `supabase/migrations/004_versions_holidays_od.sql`: timetable versions (change it from a date), holiday ranges,
   events that take several classes, and events that count as OD.
3. `supabase/migrations/005_delete_account.sql`: lets **Settings > Danger zone > Delete my account** remove your login and all of
   your data (every semester, including archived ones). Until you run it, the button explains what is missing.

## Package name and signing public key

The app's package name (application ID) is `io.github.civilintechfields.bunksafe`. It replaced `id.myhosting.safebunk`, so Android treats
this as a **new app**: install it, sign in with the same account (your data lives in Supabase), then uninstall the old one.

Every run prints the public half of your release signing key (SHA-256 fingerprint, public key and certificate) in the run's
**Summary** page and in the "Show signing public key" step. It is public information; use it to register the package name with Google.
It needs the `KEYSTORE_BASE64`, `KEYSTORE_PASSWORD` and `KEY_ALIAS` secrets; without them the step is skipped.

## Confirm-email link opens the app

With "Confirm email" on in Supabase, signing up in the Android app sends a link that redirects to
`io.github.civilintechfields.bunksafe://auth-callback`, which opens BunkSafe and signs the person in.
In Supabase: **Authentication > URL Configuration**
- **Site URL:** your website address (used for sign-ups made on the website).
- **Redirect URLs:** add `io.github.civilintechfields.bunksafe://auth-callback` (or `io.github.civilintechfields.bunksafe://**`).
Open the email on the same phone that has the app installed. If the address is missing from Redirect URLs, Supabase ignores it and sends people to the Site URL instead.

## Database migrations added after 005
- `supabase/migrations/006_exclude_from_total.sql`: lets a subject (mentoring, self learning) be left out of the total attendance.
- `supabase/migrations/007_subject_adjustments.sql`: lets you fix a subject's totals to match the university table (Analytics > University table > pencil).
