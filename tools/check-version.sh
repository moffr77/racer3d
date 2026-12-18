#!/bin/bash
# Guard: one version, written in VERSION and nowhere else.
# Fails when VERSION is missing or malformed, when the built APK does not carry
# that version (in its name and, when aapt2 is present, in its manifest), or
# when a tag is passed and it disagrees with VERSION.
set -uo pipefail
cd "$(dirname "$0")/.."
fail(){ echo "VERSION MISMATCH: $*"; exit 1; }
[ -f VERSION ] || fail "no VERSION file at the repo root"
V=$(tr -d ' \n\r\t' < VERSION)
case "$V" in [0-9]*.[0-9]*) ;; *) fail "VERSION is not x.y or x.y.z: '$V'" ;; esac
APK=$(ls dist/*.apk 2>/dev/null | head -1)
[ -n "$APK" ] || fail "no APK in dist/ — run build.sh first"
case "$(basename "$APK")" in *"$V"*) ;; *) fail "the APK name does not carry $V: $(basename "$APK")" ;; esac
if command -v aapt2 >/dev/null 2>&1; then
  N=$(aapt2 dump badging "$APK" 2>/dev/null | sed -n "s/.*versionName='\([^']*\)'.*/\1/p" | head -1)
  [ "$N" = "$V" ] || fail "the APK says versionName '$N', VERSION says '$V'"
fi
if [ "${1:-}" != "" ]; then
  T="${1#v}"
  [ "$T" = "$V" ] || fail "tag '$1' is not VERSION '$V'"
fi
echo "VERSION OK ($V)"
