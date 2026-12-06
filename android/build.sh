#!/usr/bin/env bash
# Builds AI UltraCam APK with the Android SDK tools available on GitHub Actions runners.
set -euo pipefail
cd "$(dirname "$0")/.."

SDK="${ANDROID_HOME:-/usr/local/lib/android/sdk}"
BT="$(ls -d "$SDK"/build-tools/* | sort -V | tail -n1)"
PLAT="$(ls -d "$SDK"/platforms/android-* | sort -V | tail -n1)"
AJAR="$PLAT/android.jar"
echo "build-tools: $BT"
echo "platform:    $PLAT"
echo "java:        $(java -version 2>&1 | head -n1)"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$WORK/assets" "$WORK/classes" "$WORK/dex" dist

# 1) web app -> assets
cp -r public/. "$WORK/assets/"
cp android/AndroidManifest.xml "$WORK/"

# 2) java -> class -> dex
javac -encoding UTF-8 -source 1.8 -target 1.8 -bootclasspath "$AJAR" \
  -d "$WORK/classes" $(find android/java -name '*.java')
"$BT/d8" --release --min-api 24 --output "$WORK/dex" \
  $(find "$WORK/classes" -name '*.class')

# 3) resources + manifest + assets -> base apk
"$BT/aapt2" compile --dir android/res -o "$WORK/res.zip"
"$BT/aapt2" link -o "$WORK/base.apk" -I "$AJAR" \
  --manifest "$WORK/AndroidManifest.xml" \
  -A "$WORK/assets" \
  --min-sdk-version 24 --target-sdk-version 34 \
  --version-code 2 --version-name "1.1" \
  --auto-add-overlay \
  "$WORK/res.zip"

# 4) inject classes.dex, align
(cd "$WORK/dex" && zip -q -j "$WORK/base.apk" classes.dex)
"$BT/zipalign" -f -p 4 "$WORK/base.apk" "$WORK/aligned.apk"

# 5) sign (v1 + v2)
keytool -genkeypair -keystore "$WORK/ultracam.keystore" -alias ultracam \
  -keyalg RSA -keysize 2048 -validity 10000 \
  -storepass ultracam123 -keypass ultracam123 \
  -dname "CN=AI UltraCam, OU=Arena, O=Arena, C=IQ"
"$BT/apksigner" sign --ks "$WORK/ultracam.keystore" \
  --ks-pass pass:ultracam123 --ks-key-alias ultracam \
  --out dist/AI-UltraCam.apk "$WORK/aligned.apk"

"$BT/apksigner" verify --print-certs dist/AI-UltraCam.apk
ls -la dist/
echo "APK built: dist/AI-UltraCam.apk"
