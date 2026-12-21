#!/bin/bash
# Renders the exercise catalogue's videos with the 3D person. See README.md.
#
#   scripts/exercise-catalog/3d/render.sh                 every exercise
#   scripts/exercise-catalog/3d/render.sh bridge plank    just these
#   scripts/exercise-catalog/3d/render.sh --sheet bridge  key poses, small, into $WORK/sheets
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../../.." && pwd)"
OUT="$REPO/public/exercise-catalog"
WORK="${WORK:-${TMPDIR:-/tmp}/exercise-catalog-3d}"
BLENDER="${BLENDER:-$(command -v blender || echo /Applications/Blender.app/Contents/MacOS/Blender)}"

SHEET=0
if [ "${1:-}" = "--sheet" ]; then SHEET=1; shift; fi

[ -x "$BLENDER" ] || { echo "Blender not found: set BLENDER=/path/to/blender" >&2; exit 1; }
mkdir -p "$WORK/logs" "$WORK/sheets"

if [ ! -f "$WORK/human.blend" ]; then
  echo "building the person"
  "$BLENDER" -b --python "$HERE/build_human.py" -- "$WORK/human.blend" > "$WORK/logs/build.log" 2>&1 \
    || { echo "build failed: $WORK/logs/build.log" >&2; exit 1; }
fi

python3 "$HERE/export.py" "$HERE/.." "$WORK/jobs" "$@" > "$WORK/logs/export.log"
slugs=("$@")
[ ${#slugs[@]} -gt 0 ] || slugs=($(ls "$WORK/jobs" | sed 's/\.json$//'))

for s in "${slugs[@]}"; do
  start=$(date +%s)
  if [ $SHEET = 1 ]; then
    rm -rf "$WORK/out/$s/sheet"
    "$BLENDER" -b "$WORK/human.blend" --python "$HERE/pose3d.py" -- "$WORK/jobs/$s.json" "$WORK/out/$s" --sheet > "$WORK/logs/$s.sheet.log" 2>&1
    python3 - "$WORK" "$s" <<'PY'
import glob, sys
from PIL import Image
work, s = sys.argv[1:]
ims = [Image.open(f).convert('RGB') for f in sorted(glob.glob(f'{work}/out/{s}/sheet/*.png'))]
sheet = Image.new('RGB', (480 * len(ims), 270), 'white')
for i, im in enumerate(ims):
    sheet.paste(im, (480 * i, 0))
sheet.save(f'{work}/sheets/{s}.png')
PY
    echo "$s: $WORK/sheets/$s.png"
    continue
  fi
  "$BLENDER" -b "$WORK/human.blend" --python "$HERE/pose3d.py" -- "$WORK/jobs/$s.json" "$WORK/out/$s" > "$WORK/logs/$s.log" 2>&1
  grep -q '^DONE' "$WORK/logs/$s.log" || { echo "$s failed: $WORK/logs/$s.log" >&2; exit 1; }
  python3 "$HERE/assemble.py" "$WORK/jobs/$s.json" "$WORK/out/$s" "$OUT"
  echo "  $(( $(date +%s) - start ))s"
done
