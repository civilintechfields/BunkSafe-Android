# BunkSafe Android v12: confirm-email link opens the app (only files changed since v11)

Unzip over the ANDROID repo root (this replaces package.json and package-lock.json, which now include @capacitor/app).

- src/lib/authLink.ts (+ test), src/hooks/useAuthLinks.ts (new): read the redirect link and sign the person in.
- src/App.tsx: sign-up sends emailRedirectTo (Android only); expired-link message shows on the sign-in screen.
- android/app/src/main/AndroidManifest.xml: intent-filter for io.github.civilintechfields.bunksafe://auth-callback
- package.json, package-lock.json, android/capacitor.settings.gradle, android/app/capacitor.build.gradle: new @capacitor/app plugin
- ANDROID.md

REQUIRED in Supabase (Authentication > URL Configuration):
  Site URL = your website address
  Redirect URLs += io.github.civilintechfields.bunksafe://auth-callback
The web repo needs no changes.
