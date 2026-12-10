#!/usr/bin/env bash
# Downloads the CC0 Poly Haven assets used by the game into public/assets/polyhaven.
# Textures: 1k JPG (diffuse, OpenGL normal, AO/rough/metal packed "arm"). Models: 1k glTF with their textures.
# Usage: bash scripts/fetch-polyhaven.sh   (re-running skips files that already exist)
set -euo pipefail
cd "$(dirname "$0")/.."
BASE=https://dl.polyhaven.org/file/ph-assets
OUT=public/assets/polyhaven
SRC=assets-src/polyhaven # raw scanned models (high poly); scripts/prepare-rocks.mjs writes the game LODs

TEXTURES=(
  snow_02 dry_riverbed_rock cliff_side
  weathered_planks wood_planks plastered_wall stone_wall roof_slates_02 concrete_wall_004
  denim_fabric jersey_melange fabric_leather_02
)
MODELS=(namaqualand_boulder_02 rock_07 rock_09)

get() { # url dest
  [ -s "$2" ] && return 0
  mkdir -p "$(dirname "$2")"
  curl -fsSL --retry 3 -o "$2.part" "$1" && mv "$2.part" "$2"
}

for s in "${TEXTURES[@]}"; do
  for m in diff nor_gl arm; do
    get "$BASE/Textures/jpg/1k/$s/${s}_${m}_1k.jpg" "$OUT/textures/$s/${s}_${m}_1k.jpg" &
  done
done
wait

for m in "${MODELS[@]}"; do
  dir="$SRC/models/$m"
  get "$BASE/Models/gltf/1k/$m/${m}_1k.gltf" "$dir/${m}_1k.gltf"
  # fetch every buffer / image the glTF references (relative URIs)
  node -e 'const g=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));for(const x of [...(g.buffers||[]),...(g.images||[])]) if(x.uri&&!x.uri.startsWith("data:")) console.log(x.uri)' "$PWD/$dir/${m}_1k.gltf" |
    { while read -r uri; do
      case "$uri" in
        textures/*) get "$BASE/Models/jpg/1k/$m/${uri#textures/}" "$dir/$uri" & ;; # model textures live under Models/jpg
        *) get "$BASE/Models/gltf/1k/$m/$uri" "$dir/$uri" & ;;
      esac
    done; wait; } # jobs started inside the pipeline must be awaited there
done
node scripts/prepare-rocks.mjs
echo "Poly Haven assets in $OUT:"
du -sh "$OUT"
