#!/usr/bin/env bash
# Tüm arenalardan (oyuncu kamerası, yakın çekim, genel bakış) ekran görüntüleri alır.
# Kullanım: tools/render-check/arenas.sh <base-url> <out-dir> [kalite]
set -u
BASE=${1:-http://localhost:4173}; OUT=${2:-renders/tmp}; Q=${3:-high}
mkdir -p "$OUT"
for A in ${ARENAS:-neon_tokyo sky_temple volcanic_core frozen_kingdom overdrive_stadium parkour_lab}; do
  SIZE=2; [ "$A" = parkour_lab ] && SIZE=1
  timeout 400 node tools/render-check/capture.mjs "$BASE/?dev=render&arena=$A&size=$SIZE&q=$Q" "$OUT/$A" --wait 3 --shots 3 --interval 1.2 \
    --each "const r=__yt.client.renderer; const L=r.layout||{halfX:12,depth:13}; const m=['player','inspect','free'][\$i]; r.cam.mode=m; r.inspectIdx=1; const s=r.arena?.def?.theme?.sunDir||{x:-0.4,z:0.3}; Object.assign(r.cam.inspect,{yaw:Math.atan2(s.x,s.z)+0.5,dist:3.4,height:1.0}); Object.assign(r.cam.free.pos,{x:L.halfX*0.55,y:Math.max(9,L.depth*0.75),z:L.depth*1.05}); r.cam.free.pitch=-0.62; r.cam.free.yaw=0.32;" 2>&1 | grep -v "GPU stall" | sed "s/^/[$A] /"
done
