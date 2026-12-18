#!/bin/bash
# Builds dist/ (already built by esbuild) into a signed APK.
# Requires: JAVA_HOME (JDK 17), ANDROID_HOME (build-tools 34 + platform 34),
# RACER_KEYSTORE + RACER_KS_PASS (never commit the keystore).
set -e
export JAVA_HOME="${JAVA_HOME:?set JAVA_HOME to a JDK 17}"
export PATH=$JAVA_HOME/bin:$PATH
BT="$ANDROID_HOME/build-tools/34.0.0"
PLAT="$ANDROID_HOME/platforms/android-34/android.jar"
cd "$(dirname "$0")/android"
rm -rf assets build && cp -r ../dist assets && mkdir -p build/classes build/dex build/gen

# ---- stamp the build into the HTML -------------------------------------------
# Two things get typed by hand and then lie: the version shown on screen, and
# the asset URLs a WebView has already cached. Both are derived here instead.
#   * the version comes from the manifest, the same number the APK is installed
#     with, so a screen can never claim a version the package does not have;
#   * the cache token is a hash of the bundled files, so a new bundle is a new
#     URL and a cached one can never be served in its place.
VER="$(sed -n 's/.*android:versionName="\([^"]*\)".*/\1/p' AndroidManifest.xml | head -1)"
VC="$(sed -n 's/.*android:versionCode="\([^"]*\)".*/\1/p' AndroidManifest.xml | head -1)"
TOKEN="$(cat assets/bundle.js assets/fallback.js | md5sum | cut -c1-10)"
if [ -z "$VER" ]; then echo "build.sh: no versionName in AndroidManifest.xml" >&2; exit 1; fi
python3 - "$VER" "$VC" "$TOKEN" <<'PY'
import sys, pathlib
ver, vc, token = sys.argv[1], sys.argv[2], sys.argv[3]
p = pathlib.Path('assets/index.html')
s = p.read_text(encoding='utf-8')
if '__APP_VERSION__' not in s or '__CACHE_TOKEN__' not in s:
    sys.exit('build.sh: index.html has no __APP_VERSION__ / __CACHE_TOKEN__ placeholder')
s = s.replace('__APP_VERSION__', ver).replace('__CACHE_TOKEN__', token)
p.write_text(s, encoding='utf-8')
print('build.sh: stamped version %s (code %s), cache token %s' % (ver, vc, token))
PY
# ------------------------------------------------------------------------------

$BT/aapt2 compile --dir res -o build/res.zip
$BT/aapt2 link -o build/base.apk -I $PLAT --manifest AndroidManifest.xml -A assets --java build/gen build/res.zip
$JAVA_HOME/bin/javac -source 8 -target 8 -bootclasspath $PLAT -cp $PLAT -d build/classes java/com/moffr77/racer3d/MainActivity.java build/gen/com/moffr77/racer3d/R.java
$BT/d8 --lib $PLAT --min-api 23 --output build/dex $(find build/classes -name '*.class')
cp build/base.apk build/unsigned.apk
(cd build/dex && zip -q ../unsigned.apk classes.dex)
$BT/zipalign -f 4 build/unsigned.apk build/aligned.apk
$BT/apksigner sign --ks "${RACER_KEYSTORE:?set RACER_KEYSTORE}" --ks-pass "pass:${RACER_KS_PASS:?set RACER_KS_PASS}" --key-pass "pass:${RACER_KS_PASS}" --out ../racer3d.apk build/aligned.apk
$BT/apksigner verify --print-certs ../racer3d.apk | head -3
ls -la ../racer3d.apk
