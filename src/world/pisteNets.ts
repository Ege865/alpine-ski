/**
 * Where safety nets (B-nets) go: race runs are netted along both edges for their full length;
 * other runs along edges that border a hazard – ground falling away steeply beside the run, or a
 * forest edge close by. Open junctions with other runs,
 * terrain features, lift stations and the village are left free.
 */
import { PISTES, LIFTS, VILLAGE } from './layout'
import { resample } from './worldgen'
import type { World } from './World'
import { RACE_PISTES } from '../race/courses'

export interface NetRun {
  pisteId: number
  side: 1 | -1
  /** polyline along the net (x, z), ~4 m apart */
  pts: [number, number][]
}

const STEP = 4
const TAN_DROP = Math.tan((30 * Math.PI) / 180)

export function planNets(world: World): NetRun[] {
  const runs: NetRun[] = []
  const stations: [number, number][] = LIFTS.flatMap((l) => l.stations)
  for (const p of PISTES) {
    const pts = resample(p.points, STEP)
    const n = pts.length
    const half = p.width / 2
    const off = half + 1.8
    const race = RACE_PISTES.includes(p.id)
    for (const side of [1, -1] as const) {
      const haz: boolean[] = new Array(n).fill(false)
      const pos: [number, number][] = new Array(n)
      for (let k = 0; k < n; k++) {
        const a = pts[Math.max(0, k - 1)], b = pts[Math.min(n - 1, k + 1)]
        const tx = b[0] - a[0], tz = b[1] - a[1]
        const l = Math.hypot(tx, tz) || 1
        const ax = (-tz / l) * side, az = (tx / l) * side
        const ex = pts[k][0] + ax * off, ez = pts[k][1] + az * off
        pos[k] = [ex, ez]
        if (k < 6 || k > n - 7) continue // run start / merge into another run
        if (world.groomed(pts[k][0] + ax * (half + 9), pts[k][1] + az * (half + 9)) > 0.35) continue // junction
        if (world.features.occupied(ex, ez, 5)) continue
        if (stations.some(([sx, sz]) => Math.hypot(sx - ex, sz - ez) < 34)) continue
        if (Math.hypot(VILLAGE.center[0] - ex, VILLAGE.center[1] - ez) < VILLAGE.radius + 40) continue
        const he = world.heightRaw(ex, ez)
        let steep = false
        for (let d = 3; d <= 15; d += 3) {
          const drop = he - world.heightRaw(ex + ax * d, ez + az * d)
          if (drop > 2.5 && drop / d > TAN_DROP) { steep = true; break }
        }
        // a forest edge within ~24 m of the run (tree trunks are hard circle colliders)
        let trees = 0
        const cx = ex + ax * 14, cz = ez + az * 14
        for (const c of world.query(cx, cz, 10)) if (c.kind === 'circle' && c.hard && Math.hypot(c.x - cx, c.z - cz) < 10) trees++
        haz[k] = race || steep || trees >= 3
      }
      // close short gaps, drop short runs, extend each run by one post at both ends
      for (let k = 1; k < n - 2; k++) if (!haz[k] && haz[k - 1] && (haz[k + 1] || haz[k + 2])) haz[k] = true
      let k = 0
      while (k < n) {
        if (!haz[k]) { k++; continue }
        let e = k
        while (e + 1 < n && haz[e + 1]) e++
        if (e - k + 1 >= 5) {
          const a = Math.max(0, k - 1), b = Math.min(n - 1, e + 1)
          runs.push({ pisteId: p.id, side, pts: pos.slice(a, b + 1) })
        }
        k = e + 1
      }
    }
  }
  return runs
}
