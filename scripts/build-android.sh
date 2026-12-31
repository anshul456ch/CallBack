#!/usr/bin/env bash
set -euo pipefail

export PATH="$HOME/.local/blood:$PATH"
export ANDROID_HOME="${ANDROID_HOME:-/opt/android-sdk}"
export ANDROID_NDK_HOME="${ANDROID_NDK_HOME:-/opt/android-sdk/ndk/28.2.13676358}"

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SDK_JAR="$ANDROID_HOME/platforms/android-35/android.jar"
BT="$ANDROID_HOME/build-tools/35.0.0"
KEY_PROPS="${KEY_PROPS:-$HOME/.android-keys/signing.properties}"

OUT="$ROOT/dist/android"
WORK="$ROOT/build/android"
APP="$ROOT/platform/android/blood_app"
APK_SRC="$ROOT/platform/android/apk"

if [[ ! -f "$KEY_PROPS" ]]; then
  echo "error: signing.properties not found at $KEY_PROPS" >&2
  exit 1
fi

# Read keystore properties without printing secrets
STORE_FILE="$(grep '^storeFile=' "$KEY_PROPS" | cut -d= -f2-)"
STORE_PASS="$(grep '^storePassword=' "$KEY_PROPS" | cut -d= -f2-)"
KEY_ALIAS="$(grep '^keyAlias=' "$KEY_PROPS" | cut -d= -f2-)"
KEY_PASS="$(grep '^keyPassword=' "$KEY_PROPS" | cut -d= -f2-)"

if [[ ! -f "$STORE_FILE" ]]; then
  echo "error: keystore not found at $STORE_FILE" >&2
  exit 1
fi

rm -rf "$WORK"
mkdir -p "$OUT" "$WORK/classes" "$WORK/dex" "$WORK/gen" "$WORK/stage/lib/arm64-v8a"

echo "1/6 Compiling Blood ui.android cdylib (android-arm64)..."
cp "$ROOT/ui/spike_view.blood" "$APP/spike_view.blood"
trap 'rm -f "$APP/spike_view.blood"' EXIT
(
  cd "$APP"
  blood build --emit cdylib --target android-arm64 -o "$OUT/libcallback.so"
)

echo "2/6 Compiling and linking Android resources (aapt2)..."
"$BT/aapt2" compile --dir "$APK_SRC/res" -o "$WORK/res.zip"
"$BT/aapt2" link \
  -o "$WORK/unsigned.apk" \
  -I "$SDK_JAR" \
  --manifest "$APK_SRC/AndroidManifest.xml" \
  --java "$WORK/gen" \
  --min-sdk-version 28 \
  --target-sdk-version 35 \
  "$WORK/res.zip"

echo "3/6 Compiling Java sources (javac)..."
mapfile -t JAVA_FILES < <(find "$APK_SRC/java" "$WORK/gen" -name '*.java' | sort)
javac -source 11 -target 11 -encoding UTF-8 -cp "$SDK_JAR" -d "$WORK/classes" "${JAVA_FILES[@]}"

echo "4/6 Converting bytecode to classes.dex (d8)..."
mapfile -t CLASS_FILES < <(find "$WORK/classes" -name '*.class' | sort)
"$BT/d8" --lib "$SDK_JAR" --min-api 28 --output "$WORK/dex" "${CLASS_FILES[@]}"

echo "5/6 Packaging classes.dex and lib/arm64-v8a/libcallback.so..."
cp "$WORK/dex/classes.dex" "$WORK/stage/classes.dex"
cp "$OUT/libcallback.so" "$WORK/stage/lib/arm64-v8a/libcallback.so"
(
  cd "$WORK/stage"
  zip -u -q "$WORK/unsigned.apk" classes.dex
  zip -u -q -0 "$WORK/unsigned.apk" lib/arm64-v8a/libcallback.so
)

echo "6/6 Aligning and signing APK..."
"$BT/zipalign" -f -p 4 "$WORK/unsigned.apk" "$WORK/aligned.apk"
"$BT/apksigner" sign \
  --ks "$STORE_FILE" \
  --ks-key-alias "$KEY_ALIAS" \
  --ks-pass "pass:$STORE_PASS" \
  --key-pass "pass:$KEY_PASS" \
  --out "$OUT/callback-m0-signed.apk" \
  "$WORK/aligned.apk"

"$BT/apksigner" verify --print-certs "$OUT/callback-m0-signed.apk"
sha256sum "$OUT/callback-m0-signed.apk"
ls -lh "$OUT/callback-m0-signed.apk"
echo "ok: signed APK ready at $OUT/callback-m0-signed.apk"
