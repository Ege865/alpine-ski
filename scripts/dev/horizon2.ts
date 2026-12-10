import { generateWorld, FAR_N, FAR_SIZE } from '../../src/world/worldgen'
import { STATIONS } from '../../src/world/layout'
const d = generateWorld()
const H = d.far
const step = FAR_SIZE / (FAR_N - 1)
function h(x: number, z: number) { const fi = (x + FAR_SIZE / 2) / step, fj = (z + FAR_SIZE / 2) / step; const i = Math.floor(fi), j = Math.floor(fj); if (i < 0 || j < 0 || i >= FAR_N - 1 || j >= FAR_N - 1) return -1e9; const a = fi - i, b = fj - j; return (H[j * FAR_N + i] * (1 - a) + H[j * FAR_N + i + 1] * a) * (1 - b) + (H[(j + 1) * FAR_N + i] * (1 - a) + H[(j + 1) * FAR_N + i + 1] * a) * b }
let mx = -1e9; for (const v of H) mx = Math.max(mx, v)
console.log('far max', mx.toFixed(0))
const pts: [string, number, number][] = [['summit', ...STATIONS.summit], ['panorama', ...STATIONS.panorama], ['eastTop', ...STATIONS.eastTop], ['mid', ...STATIONS.midStation], ['village', ...STATIONS.villageGondola]]
for (const [name, cx, cz] of pts) {
  const ch = h(cx, cz) + 32
  const row: string[] = []
  let vis = 0
  for (let a = 0; a < 360; a += 10) {
    const r = a * Math.PI / 180; let best = -90
    for (let dd = 200; dd < 18000; dd += 40) { const y = h(cx + Math.sin(r) * dd, cz + Math.cos(r) * dd); if (y < -1e8) break; best = Math.max(best, Math.atan2(y - ch, dd) * 180 / Math.PI) }
    // band top seen from here: peaks ~ E0+0.92*14*0.8 at 30 km from Y_REF
    const band = -3.5 + 10 - Math.atan2(ch - 2100, 30000) * 180 / Math.PI
    if (band > best + 0.5) vis++
    row.push(`${a}:${best.toFixed(0)}`)
  }
  console.log(name, Math.round(ch), 'visible dirs', vis, '/36 |', row.join(' '))
}
