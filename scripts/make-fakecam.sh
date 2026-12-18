#!/usr/bin/env bash
# Builds the fake-webcam test clip from the reference video (a phone filming a monitor).
#
#   scripts/make-fakecam.sh <reference.mp4>
#
# The monitor's webcam view is cropped out (640x360) and re-sequenced frame by frame:
#   A  0.0 -  4.5 s  empty room            (background plate is learned here)
#   B  4.5 - 10.1 s  person idle
#   C 10.1 - 13.5 s  hands joined at chest (gesture -> vanish)
#   D 13.5 - 19.1 s  person idle
#   E 19.1 - 22.5 s  hands joined again    (gesture -> appear)
#   F 22.5 - 26.7 s  person idle
# Outputs test/clips/reference_cam.mp4 (small, for review), test/.cache/fakecam.y4m (what Chrome plays)
# test/.cache/fakecam720.y4m (8 s upscaled to 1280x720, for the 720p performance test) and
# test/.cache/fakecam_noroom.y4m (black frames, then the person who never leaves: no clean plate).
set -euo pipefail
cd "$(dirname "$0")/.."
SRC="${1:?usage: make-fakecam.sh <reference.mp4>}"
FF="$(node -p "require('ffmpeg-static')")"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
mkdir -p test/clips test/.cache "$TMP/src" "$TMP/seq"

# source frames 0..299 (first 10 s at 30 fps), cropped to the monitor's webcam view
"$FF" -hide_banner -loglevel error -i "$SRC" -t 10 -vf "fps=30,crop=560:315:60:355,scale=640:360,setsar=1" -start_number 0 "$TMP/src/%04d.png"

n=0
add() { # from to (inclusive, either direction)
  local a=$1 b=$2 step=1; (( b < a )) && step=-1
  for ((i=a; i!=b+step; i+=step)); do ln -s "$TMP/src/$(printf %04d $i).png" "$TMP/seq/$(printf %05d $n).png"; n=$((n+1)); done
}
pp() { local a=$1 b=$2 k=$3; for ((j=0; j<k; j++)); do if (( j % 2 )); then add $b $a; else add $a $b; fi; done; }
gest() { add 42 67; pp 67 56 4; add 67 42; }   # raise hands 1.4->2.25 s, hold, lower

pp 209 235 5      # A  empty room (6.95-7.85 s)
pp 0 41 4         # B  idle (0-1.4 s)
gest              # C
pp 0 41 4         # D
gest              # E
pp 0 41 3         # F

"$FF" -hide_banner -loglevel error -y -framerate 30 -i "$TMP/seq/%05d.png" -c:v libx264 -crf 18 -pix_fmt yuv420p test/clips/reference_cam.mp4
"$FF" -hide_banner -loglevel error -y -i test/clips/reference_cam.mp4 -pix_fmt yuv420p test/.cache/fakecam.y4m
# 1280x720 perf clip: 1.5 s empty room, then the person (Chrome's synthetic camera only does 20 fps)
"$FF" -hide_banner -loglevel error -y -ss 3 -t 8 -i test/clips/reference_cam.mp4 -vf "scale=1280:720:flags=bicubic" -pix_fmt yuv420p test/.cache/fakecam720.y4m
# "never stepped out" clip: 0.5 s of black (a Mac camera warming up), then the person from frame one
"$FF" -hide_banner -loglevel error -y -f lavfi -i "color=black:s=640x360:r=30:d=0.5" -ss 4.6 -i test/clips/reference_cam.mp4 \
  -filter_complex "[0:v][1:v]concat=n=2:v=1:a=0,format=yuv420p" -r 30 test/.cache/fakecam_noroom.y4m
echo "wrote $n frames: test/clips/reference_cam.mp4, test/.cache/fakecam.y4m, test/.cache/fakecam720.y4m"
