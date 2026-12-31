#!/usr/bin/env bash
set -euo pipefail

export PATH="$HOME/.local/blood:$PATH"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/dist/web"

rm -rf "$OUT"
mkdir -p "$OUT"

# Keep Blood core compiled & verified as part of every web build
blood build --emit cdylib --target wasm32-unknown-unknown -o "$OUT/surface.wasm"

# Copy iPhone-first PWA shell with clean readable permissions (L5)
cp "$ROOT/platform/web/index.html" \
   "$ROOT/platform/web/styles.css" \
   "$ROOT/platform/web/app.js" \
   "$ROOT/platform/web/manifest.webmanifest" \
   "$ROOT/platform/web/sw.js" \
   "$OUT/"
chmod 644 "$OUT/"*.{html,css,js,webmanifest}

echo "ok: CallBack PWA staged in $OUT"
ls -lh "$OUT"
