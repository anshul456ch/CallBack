#!/usr/bin/env bash
set -euo pipefail

export PATH="$HOME/.local/blood:$PATH"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/dist/web"

mkdir -p "$OUT"
blood build --emit cdylib --target wasm32-unknown-unknown -o "$OUT/surface.wasm"

UI_WEB_JS="$(find "$HOME/.cache/blood/v1/pkgs" -path "*/js/host.js" -printf "%h\n" | head -n 1)"
SHADER="$(find "$HOME/.cache/blood/v1/pkgs" -name "shaders.wgsl.inc" | head -n 1)"

if [[ -z "$UI_WEB_JS" || -z "$SHADER" ]]; then
  echo "error: could not locate cached ui.web JS assets or shaders.wgsl.inc" >&2
  exit 1
fi

cp "$UI_WEB_JS/"{abi.js,trap.js,host.js,window.js,render.js,editor.js} "$OUT/"
chmod u+w "$OUT/"{abi.js,trap.js,host.js,window.js,render.js,editor.js}
cp "$SHADER" "$OUT/ui.wgsl"
chmod u+w "$OUT/ui.wgsl"
cp "$ROOT/platform/web/index.html" "$ROOT/platform/web/storage_bridge.js" "$OUT/"

echo "ok: web spike staged in $OUT"
ls -lh "$OUT"
