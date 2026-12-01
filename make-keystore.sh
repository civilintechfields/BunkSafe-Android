#!/usr/bin/env bash
# One-time: creates the key that signs every BunkSafe APK. Android only installs an update over an
# existing app if both are signed with the SAME key, so keep release.jks safe and never lose it.
set -euo pipefail
OUT="${1:-release.jks}"
ALIAS="bunksafe"
read -rsp "Choose a keystore password (min 6 chars): " PASS; echo
keytool -genkeypair -v -keystore "$OUT" -alias "$ALIAS" -keyalg RSA -keysize 2048 -validity 36500 \
  -storepass "$PASS" -keypass "$PASS" -dname "CN=BunkSafe, O=BunkSafe, C=IN"
echo
echo "Add these 4 secrets in GitHub: Settings > Secrets and variables > Actions > New repository secret"
echo "  KEYSTORE_PASSWORD = (the password you just typed)"
echo "  KEY_PASSWORD      = (same password)"
echo "  KEY_ALIAS         = $ALIAS"
echo "  KEYSTORE_BASE64   = (the long text below)"
echo
base64 -w0 "$OUT" 2>/dev/null || base64 "$OUT" | tr -d '\n'
echo; echo
echo "Back up $OUT somewhere private (NOT in the repo), then you can delete the base64 text from your terminal."
