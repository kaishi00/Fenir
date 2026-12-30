#!/bin/bash
# usage: runall.sh <node> <dir> <space> <claude> <model> <outdir>
set -u; here=$(cd "$(dirname "$0")" && pwd); mkdir -p "$6"
for r in 0 1 2; do for w in flat native; do "$1" "$here/compare.mjs" --dir "$2" --space "$3" --claude "$4" --model "$5" --way $w --first $r --rounds 1 --max 30 --out "$6/$w-$r.jsonl" > "$6/$w-$r.txt" 2>&1 & done; done; wait; cat "$6"/*.txt
