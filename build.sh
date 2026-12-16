#!/bin/bash
# Builds dist/ (already built by esbuild) into a signed APK.
# Requires: JAVA_HOME (JDK 17), ANDROID_HOME (build-tools 34 + platform 34),
# RACER_KEYSTORE + RACER_KS_PASS (never commit the keystore).
set -e
set -e
export JAVA_HOME="${JAVA_HOME:?set JAVA_HOME to a JDK 17}"
export PATH=$JAVA_HOME/bin:$PATH
BT="$ANDROID_HOME/build-tools/34.0.0"
PLAT="$ANDROID_HOME/platforms/android-34/android.jar"
cd "$(dirname "$0")/android"
rm -rf assets build && cp -r ../dist assets && mkdir -p build/classes build/dex build/gen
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
