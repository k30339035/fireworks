#!/usr/bin/env bash
set -euo pipefail

if [[ $# -lt 1 ]]; then
  echo "Usage: $0 <input.webm> [output.mp4]"
  exit 1
fi

INPUT="$1"
if [[ ! -f "$INPUT" ]]; then
  echo "Input file not found: $INPUT"
  exit 1
fi

if [[ $# -ge 2 ]]; then
  OUTPUT="$2"
else
  BASE="${INPUT%.*}"
  OUTPUT="${BASE}_hq.mp4"
fi

ffmpeg -y -i "$INPUT" \
  -vf "hqdn3d=1.2:1.2:6:6,unsharp=5:5:0.8:3:3:0.2" \
  -c:v libx264 -preset slow -crf 16 -pix_fmt yuv420p \
  -c:a aac -b:a 192k \
  -movflags +faststart \
  "$OUTPUT"

echo "Done: $OUTPUT"
