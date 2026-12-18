#!/bin/bash
# Build RACER 3D from a clean clone, with no arguments.
#
#   npm ci + npm run build   the Three.js bundle into dist/
#   aapt2 + javac + d8       the APK around it
#
# The version comes from VERSION and is stamped into the page and the manifest.
# Signing is optional: SIGNING_B64 (CI secret, JSON bundle) or KEYSTORE + KS_PASS
# + KEY_ALIAS signs it; without either the same APK comes out unsigned.
set -euo pipefail
cd "$(dirname "$0")"

V=$(tr -d ' \n\r\t' < VERSION)
IFS=. read -r MA MI PA <<< "$V"
CODE=$(( MA * 10000 + MI * 100 + PA ))

SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-/usr/local/lib/android/sdk}}"
BT=$(ls -d "$SDK"/build-tools/*/ 2>/dev/null | sort -V | tail -1); BT=${BT%/}
PLAT=$(ls "$SDK"/platforms/android-*/android.jar 2>/dev/null | sort -V | tail -1)
if [ -z "${BT:-}" ] || [ -z "${PLAT:-}" ]; then
  echo "no Android SDK found: set ANDROID_HOME to an SDK with build-tools and a platform" >&2
  exit 1
fi
command -v npm >/dev/null 2>&1 || { echo "no npm on PATH" >&2; exit 1; }

echo "[1/6] the game bundle"
if [ ! -d node_modules ]; then npm ci --no-audit --no-fund >/dev/null; fi
npm run build >/dev/null
test -f dist/bundle.js

echo "[2/6] stage the bundle, the manifest and the version"
rm -rf android/assets android/build build dist-apk
mkdir -p android/assets build/gen build/classes build/dex
cp -r dist/. android/assets/
TOKEN=$(cat android/assets/bundle.js android/assets/fallback.js | sha256sum | cut -c1-10)
python3 - "$V" "$CODE" "$TOKEN" <<'PY'
import re, sys
v, code, token = sys.argv[1], sys.argv[2], sys.argv[3]
p = 'android/assets/index.html'
s = open(p, encoding='utf-8').read()
if '__APP_VERSION__' not in s or '__CACHE_TOKEN__' not in s:
    sys.exit('android/assets/index.html has no __APP_VERSION__ / __CACHE_TOKEN__ placeholder')
s = s.replace('__APP_VERSION__', v).replace('__CACHE_TOKEN__', token)
open(p, 'w', encoding='utf-8').write(s)
src = open('android/AndroidManifest.xml', encoding='utf-8').read()
out, n1 = re.subn(r'android:versionName="[^"]*"', 'android:versionName="%s"' % v, src)
out, n2 = re.subn(r'android:versionCode="[0-9]+"', 'android:versionCode="%s"' % code, out)
if n1 != 1 or n2 != 1:
    sys.exit('android/AndroidManifest.xml: expected exactly one versionName and one versionCode')
open('build/AndroidManifest.xml', 'w', encoding='utf-8').write(out)
print('stamped version %s (code %s), cache token %s' % (v, code, token))
PY

echo "[3/6] aapt2 + javac + d8"
"$BT/aapt2" compile --dir android/res -o build/res.zip
"$BT/aapt2" link -o build/base.apk -I "$PLAT" --manifest build/AndroidManifest.xml \
  build/res.zip -A android/assets --java build/gen
javac -nowarn -encoding UTF-8 -source 8 -target 8 -classpath "$PLAT" -d build/classes \
  android/java/com/moffr77/racer3d/MainActivity.java build/gen/com/moffr77/racer3d/R.java
"$BT/d8" --lib "$PLAT" --min-api 23 --release --output build/dex $(find build/classes -name '*.class')

echo "[4/6] package and align"
cp build/base.apk build/unsigned.apk
touch -t 198001010000 build/dex/classes.dex
( cd build/dex && zip -q -X ../unsigned.apk classes.dex )
"$BT/zipalign" -f -p 4 build/unsigned.apk build/aligned.apk

echo "[5/6] sign"
mkdir -p dist
APK="dist/racer3d-$V.apk"
if [ -n "${SIGNING_B64:-}" ]; then
  case "$SIGNING_B64" in
    \{*) printf '%s' "$SIGNING_B64" > build/signing.bin ;;
    *) printf '%s' "$SIGNING_B64" | base64 -d > build/signing.bin ;;
  esac
  if python3 tools/read-signing.py build/signing.bin; then
    KS=build/ks.jks; KSPASS=file:build/kspass; KPASS=file:build/keypass; ALIAS=$(cat build/alias)
  elif [ -n "${KS_PASS:-}" ] && [ -n "${KEY_ALIAS:-}" ]; then
    mv build/signing.bin build/ks.jks
    KS=build/ks.jks; KSPASS="pass:${KS_PASS}"; KPASS="pass:${KEY_PASS:-$KS_PASS}"; ALIAS=${KEY_ALIAS}
  else
    echo "SIGNING_B64 holds a keystore but no password came with it: building unsigned" >&2
    KS=""
  fi
elif [ -n "${KEYSTORE:-}" ]; then
  KS=$KEYSTORE; KSPASS="pass:${KS_PASS:?set KS_PASS}"; KPASS="pass:${KEY_PASS:-$KS_PASS}"; ALIAS=${KEY_ALIAS:?set KEY_ALIAS}
else
  KS=""
fi
if [ -n "$KS" ]; then
  "$BT/apksigner" sign --ks "$KS" --ks-pass "$KSPASS" --key-pass "$KPASS" --ks-key-alias "$ALIAS" \
    --min-sdk-version 23 --v1-signing-enabled=true --v2-signing-enabled=true --v3-signing-enabled=true \
    --out "$APK" build/aligned.apk
  "$BT/apksigner" verify --print-certs "$APK" | head -3
else
  echo "no keystore in the environment: the same APK, unsigned"
  cp build/aligned.apk "$APK"
fi

echo "[6/6] done"
ls -l "$APK"
sha256sum "$APK" | tee dist/SHA256SUMS
