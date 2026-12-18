#!/usr/bin/env bash
# Tiles the e2e output frames (test/output/<effect>_<n>_<label>.png) into one image per run:
# one row per effect, 6 frames: before, vanish, vanish, hidden, appear, after.
set -euo pipefail
cd "$(dirname "$0")/.."
FF="$(node -p "require('ffmpeg-static')")"
OUT="${1:-test/output/contact-sheet.jpg}"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
n=0
for fx in crows storm glitch; do
  for f in test/output/${fx}_[1-6]_*.png; do
    [[ -e "$f" ]] || continue
    label="$(basename "$f" .png)"
    "$FF" -hide_banner -loglevel error -y -i "$f" -vf "scale=426:240,drawbox=x=0:y=0:w=iw:h=22:color=black@0.55:t=fill" "$TMP/$(printf %03d $n).png"
    n=$((n+1))
  done
done
(( n )) || { echo "no frames in test/output (run npm run test:e2e first)"; exit 1; }
"$FF" -hide_banner -loglevel error -y -framerate 1 -i "$TMP/%03d.png" -vf "tile=6x$(( (n + 5) / 6 )):padding=4:color=0x0c0d12" -frames:v 1 -q:v 3 "$OUT"
echo "wrote $OUT ($n frames)"
