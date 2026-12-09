# BunkSafe Android v11: new package name + signing public key (only files changed since v10)

Unzip over the ANDROID repo root, then DELETE the old folder (otherwise the build has two copies of each class):

    android/app/src/main/java/id/        (the whole "id/myhosting/safebunk" folder)

Changed:
- capacitor.config.ts, android/app/build.gradle (namespace + applicationId), res/values/strings.xml: now io.github.civilintechfields.bunksafe
- android/app/src/main/java/io/github/civilintechfields/bunksafe/*.java (moved from id/myhosting/safebunk, package line + widget action updated)
- .github/workflows/android.yml: new "Show signing public key" step (SHA-256, SHA-1, public key PEM, certificate PEM in the run Summary)
- ANDROID.md

Heads-up: a new package name is a NEW app to Android. Install it, sign in, then uninstall the old one. Anything the old app had
not synced yet is not carried over. The web app is unaffected.
