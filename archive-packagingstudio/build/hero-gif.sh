#!/bin/sh
# Makes the home page's hero animation (src/assets/hero.gif) from a screen recording.
# Usage: sh build/hero-gif.sh Hero-PackagingStudio.mov
# Needs ffmpeg and gifsicle. The recording plays at twice its speed, 10 frames a second, 600 px
# wide, in 80 colours (a palette made for screen content, no dithering, only the changed area of
# each frame stored), then gifsicle's lossy compression. 50 s of 2410 × 1604 at 120 fps (105 MB)
# comes out at about 1.6 MB, a 25 s loop.
set -e
IN="${1:?the recording}"
OUT="$(dirname "$0")/../src/assets/hero.gif"
TMP="$(mktemp -d)"
ffmpeg -v error -i "$IN" -vf "setpts=PTS/2,fps=10,scale=600:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=80:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle" -y "$TMP/raw.gif"
gifsicle -O3 --lossy=50 "$TMP/raw.gif" -o "$OUT"
rm -rf "$TMP"
ls -l "$OUT"
